"""在临时目录里运行 linuxSwap.sh，用假的 swapon、swapoff 和 mkswap 模拟内核。"""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "builtin" / "linuxSwap.sh"
MARKER = "# Managed by tools/linuxSwap.sh"

# 在 main 之前覆盖与当前机器有关的部分。fail 文件里列出的命令会失败一次。
STUBS = r"""
require_root() { :; }
require_host() { :; }
require_filesystem() { :; }
FSTAB=@/fstab SYSCTL_CONF=@/sysctl.d/99-swappiness.conf PROC_SWAPS=@/swaps PROC_MEMINFO=@/meminfo
MEMORY_RESERVE_MB=10 DISK_RESERVE_MB=1
fails() {
    if [[ -f @/fail ]] && grep -qx "$1" @/fail; then
        sed -i "0,/^$1\$/{/^$1\$/d}" @/fail
        return 0
    fi
    return 1
}
mkswap() { ! fails mkswap; }
sysctl() { :; }
systemctl() { :; }
swapon() {
    if fails swapon; then return 1; fi
    printf '%s file %s 0 -2\n' "$(readlink -f "$1")" "$(($(stat -c %s "$1") / 1024))" >>@/swaps
}
swapoff() {
    if fails swapoff; then return 1; fi
    awk -v path="$(readlink -f "$1")" '$1 != path' @/swaps >@/swaps.new && command mv @/swaps.new @/swaps
}
"""


@unittest.skipUnless(sys.platform == "linux", "needs the GNU tools of Linux")
class LinuxSwapTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        self.swap = self.dir / "swap.img"
        self.fstab = self.dir / "fstab"
        (self.dir / "sysctl.d").mkdir()
        (self.dir / "swaps").write_text("Filename Type Size Used Priority\n")
        (self.dir / "meminfo").write_text("MemTotal: 2048000 kB\nMemAvailable: 1024000 kB\n")
        # 末尾没有换行，是手工编辑后常见的情况。
        self.fstab.write_text("# comment\nUUID=1 / ext4 defaults 0 1")
        body, main = SCRIPT.read_text().rsplit('main "$@"', 1)
        self.script = self.dir / "linuxSwap.sh"
        self.script.write_text(body + STUBS.replace("@", str(self.dir)) + 'main "$@"' + main)

    def run_script(self, *args, ok=True):
        result = subprocess.run(
            ["bash", self.script, *args, *(() if "--file" in args else ("--file", str(self.swap)))],
            capture_output=True,
            text=True,
            timeout=30,
        )
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode == 0, ok, output)
        return output

    def snapshot(self):
        size = self.swap.stat().st_size if self.swap.exists() else None
        return size, self.fstab.read_text(), (self.dir / "swaps").read_text()

    def use(self, mb):
        swaps = self.dir / "swaps"
        swaps.write_text(swaps.read_text().replace(" 0 -2", f" {mb * 1024} -2"))

    def size_mb(self):
        return self.swap.stat().st_size // 1048576

    def leftovers(self):
        return [p.name for p in self.dir.iterdir() if p.name.startswith(("swap.img.", "fstab.")) and ".bak." not in p.name]

    def test_old_usage_is_create(self):
        self.run_script("--size", "3")
        self.assertEqual(self.size_mb(), 3)
        self.assertEqual(self.swap.stat().st_mode & 0o777, 0o600)
        self.assertEqual(
            self.fstab.read_text(),
            f"# comment\nUUID=1 / ext4 defaults 0 1\n{MARKER}\n{self.swap} none swap sw 0 0\n",
        )
        self.assertEqual((self.dir / "sysctl.d/99-swappiness.conf").read_text(), "vm.swappiness = 10\n")
        before = self.snapshot()
        self.run_script("create", "--size", "5M")
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.leftovers(), [])

    def test_resize_and_remove(self):
        original = self.fstab.read_text()
        self.run_script("create", "--size", "3")
        fstab = self.fstab.read_text()
        for size in (6, 2):
            self.run_script("resize", "--size", str(size))
            self.assertEqual(self.size_mb(), size)
        self.assertEqual(self.fstab.read_text(), fstab)
        self.run_script("remove")
        self.assertFalse(self.swap.exists())
        self.assertEqual(self.fstab.read_text(), original + "\n")
        self.assertNotIn("swap.img", (self.dir / "swaps").read_text())
        self.assertEqual(self.leftovers(), [])

    def test_dry_run_changes_nothing(self):
        before = self.snapshot()
        self.assertIn("+ create a 3MiB swap file", self.run_script("create", "--size", "3", "--dry-run"))
        self.assertEqual(self.snapshot(), before)
        self.run_script("create", "--size", "3")
        before = self.snapshot()
        self.assertIn("with one of 4MiB", self.run_script("resize", "--size", "4", "-n"))
        self.assertIn("+ rm -f", self.run_script("remove", "--dry-run"))
        self.assertEqual(self.snapshot(), before)

    def test_unmanaged_swap_is_left_alone_until_adopted(self):
        self.run_script("create", "--size", "3")
        self.fstab.write_text(self.fstab.read_text().replace(MARKER + "\n", ""))
        before = self.snapshot()
        for args in (("resize", "--size", "4"), ("remove",), ("remove", "--dry-run")):
            self.assertIn("not managed", self.run_script(*args, ok=False))
        self.assertEqual(self.snapshot(), before)
        self.run_script("adopt", "--dry-run")
        self.assertEqual(self.snapshot(), before)
        self.run_script("adopt")
        self.assertIn(f"{MARKER}\n{self.swap} none swap", self.fstab.read_text())
        self.assertIn("already managed", self.run_script("adopt"))
        self.assertEqual(self.fstab.read_text().count(MARKER), 1)
        self.run_script("resize", "--size", "4")

    def test_adopt_needs_a_swap(self):
        self.swap.write_bytes(b"x")
        self.assertIn("neither enabled nor listed", self.run_script("adopt", ok=False))

    def test_memory_must_hold_what_is_in_use(self):
        self.run_script("create", "--size", "3")
        self.use(995)
        before = self.snapshot()
        for args in (("resize", "--size", "4"), ("resize", "--size", "4", "--dry-run"), ("remove",)):
            self.assertIn("Not enough memory", self.run_script(*args, ok=False))
        self.assertEqual(self.snapshot(), before)

    def test_disk_must_hold_the_new_size(self):
        self.assertIn("Not enough disk space", self.run_script("create", "--size", "900000G", ok=False))
        self.run_script("create", "--size", "3")
        before = self.snapshot()
        self.assertIn("Not enough disk space", self.run_script("resize", "--size", "900000G", ok=False))
        self.assertEqual(self.snapshot(), before)

    def test_folder_behind_a_link(self):
        # 内核记录真实路径，不能因此把正在使用的 swap 当作没有启用。
        (self.dir / "real").mkdir()
        (self.dir / "link").symlink_to("real")
        path = str(self.dir / "link" / "swap.img")
        self.run_script("create", "--size", "3", "--file", path)
        swaps = self.dir / "swaps"
        self.assertIn(f"{self.dir.resolve()}/real/swap.img file", swaps.read_text())
        self.assertIn("already enabled", self.run_script("create", "--file", path))
        active = swaps.read_text()
        swaps.write_text(active.replace(" 0 -2", " 999999999 -2"))
        self.assertIn("Not enough memory", self.run_script("remove", "--file", path, ok=False))
        swaps.write_text(active)
        self.run_script("remove", "--file", path)
        self.assertNotIn("swap.img", swaps.read_text())
        self.assertFalse((self.dir / "real" / "swap.img").exists())

    def test_fstab_with_nothing_else(self):
        self.fstab.write_text("")
        self.run_script("create", "--size", "3")
        self.run_script("remove")
        self.assertEqual(self.fstab.read_text(), "")
        self.assertFalse(self.swap.exists())

    def test_leftover_entry_of_a_new_file_becomes_managed(self):
        self.fstab.write_text(f"{self.swap} none swap sw 0 0\n")
        self.run_script("create", "--size", "3")
        self.assertEqual(self.fstab.read_text(), f"{MARKER}\n{self.swap} none swap sw 0 0\n")

    def test_linked_fstab_is_refused(self):
        self.fstab.rename(self.dir / "fstab.real")
        self.fstab.symlink_to("fstab.real")
        self.assertIn("symbolic link", self.run_script("create", ok=False))
        self.assertFalse(self.swap.exists())

    def test_failed_swapoff_changes_nothing(self):
        self.run_script("create", "--size", "3")
        before = self.snapshot()
        for args in (("resize", "--size", "4"), ("remove",)):
            (self.dir / "fail").write_text("swapoff\n")
            self.assertIn("It is unchanged", self.run_script(*args, ok=False))
        self.assertEqual(self.snapshot(), before)

    def test_failed_resize_restores_the_former_size(self):
        self.run_script("create", "--size", "3")
        before = self.snapshot()
        for command in ("mkswap", "swapon"):
            (self.dir / "fail").write_text(command + "\n")
            self.assertIn("restored with its former size", self.run_script("resize", "--size", "5", ok=False))
            self.assertEqual(self.snapshot(), before)
            self.assertEqual(self.leftovers(), [])

    def test_failed_create_leaves_nothing_behind(self):
        before = self.snapshot()
        (self.dir / "fail").write_text("mkswap\n")
        self.run_script("create", "--size", "3", ok=False)
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.leftovers(), [])

    def test_invalid_arguments(self):
        for args in (
            ("resize",),
            ("remove", "--size", "3"),
            ("create", "--size", "0"),
            ("create", "--size", "99999999999G"),
            ("grow",),
            ("create", "--file", "relative"),
            ("create", "--file", "/var/../etc/passwd"),
            ("create", "--file", "/var/a b"),
        ):
            with self.subTest(args):
                self.run_script(*args, ok=False)


if __name__ == "__main__":
    unittest.main()
