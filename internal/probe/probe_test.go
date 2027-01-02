package probe

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ops-studio/internal/paths"
	"ops-studio/internal/remote"
)

const password = "pa$$ 'word"

// A sudo that behaves like the real one where it matters: it reads the password from standard input, asks up to
// three times, and ignores the password when none is needed. SUDO_MODE chooses what it allows.
const fakeSudo = `#!/bin/sh
ask=yes stdin=no cached=yes
while :; do
  case $1 in
    -k) cached=no; shift ;;
    -n) ask=no; shift ;;
    -S) stdin=yes; shift ;;
    -p) shift 2 ;;
    *) break ;;
  esac
done
echo "call $ask $stdin $cached $*" >> "$SUDO_LOG"
if [ "$SUDO_MODE" = rust ] || [ "$SUDO_MODE" = rust-denied ]; then
  # The messages of sudo-rs, the default on newer Ubuntu.
  [ "$SUDO_MODE" = rust ] || { echo "sudo: I'm sorry me. I'm afraid I can't do that" >&2; exit 1; }
  [ $ask = yes ] || { echo "sudo: interactive authentication is required" >&2; exit 1; }
  echo "try" >> "$SUDO_LOG"
  printf 'sudo: Authentication failed, try again.\n\nsudo: Authentication required but not attempted\n' >&2
  exit 1
fi
if [ "$SUDO_MODE" != free ]; then
  [ $ask = yes ] || { echo "sudo: a password is required" >&2; exit 1; }
  tries=0
  while :; do
    IFS= read -r given || { echo "sudo: no password was provided" >&2; exit 1; }
    tries=$((tries + 1))
    echo "try" >> "$SUDO_LOG"
    [ "$given" = "$SUDO_PASSWORD" ] && break
    [ $tries = 3 ] && { echo "sudo: 3 incorrect password attempts" >&2; exit 1; }
    echo "Sorry, try again." >&2
  done
  [ "$SUDO_MODE" != denied ] || { echo "me is not in the sudoers file." >&2; exit 1; }
fi
unset SSH_CONNECTION
ELEVATED=1; export ELEVATED
exec "$@"
`

// box makes every SSH host reach this computer, with the given kind of sudo. It returns the log of sudo calls and
// the folder for temporary files on the "other side".
func box(t *testing.T, sudoMode string) (log, tmp string) {
	t.Helper()
	bin := t.TempDir()
	log, tmp = filepath.Join(bin, "log"), t.TempDir()
	write := func(name, content string) {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(content), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	write("ssh", "#!/bin/sh\nfor cmd in \"$@\"; do :; done\necho Welcome\nSSH_CONNECTION='203.0.113.7 50000 10.0.0.1 22' exec sh -c \"$cmd\"\n")
	write("sudo", fakeSudo)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("TMPDIR", tmp)
	t.Setenv("SUDO_MODE", sudoMode)
	t.Setenv("SUDO_PASSWORD", password)
	t.Setenv("SUDO_LOG", log)
	return log, tmp
}

func newService(t *testing.T) *Service {
	t.Helper()
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return NewService(p)
}

func TestPrivileges(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("needs a normal user")
	}
	probes := []Script{
		{ID: "plain", Content: `ok_set root "${ELEVATED:-no}"; ok_set ip "${SSH_CONNECTION%% *}"`, Timeout: 5 * time.Second},
		{ID: "one", Root: true, Content: `ok_set root "${ELEVATED:-no}"; ok_set stdin "$(cat)"`, Timeout: 5 * time.Second},
		{ID: "two", Root: true, Content: `ok_set root "${ELEVATED:-no}"`, Timeout: 5 * time.Second},
	}
	for name, tc := range map[string]struct {
		mode, password string
		privilege      remote.Privilege
		elevated       bool
		sudoError      string
		tries          int
	}{
		"free":                  {"free", "", remote.PrivilegeSudo, true, "", 0},
		"free, password unused": {"free", password, remote.PrivilegeSudo, true, "", 0},
		"no password given":     {"ask", "", remote.PrivilegePassword, false, "", 0},
		"right password":        {"ask", password, remote.PrivilegePassword, true, "", 1},
		"wrong password":        {"ask", "guess", remote.PrivilegePassword, false, "密码不正确", 1},
		"not allowed":           {"denied", password, remote.PrivilegeNone, false, "这个用户没有 sudo 权限", 1},
		"sudo-rs, wrong":        {"rust", "guess", remote.PrivilegePassword, false, "密码不正确", 1},
		"sudo-rs, not allowed":  {"rust-denied", "", remote.PrivilegeNone, false, "这个用户没有 sudo 权限", 0},
	} {
		t.Run(name, func(t *testing.T) {
			log, tmp := box(t, tc.mode)
			rep, err := runProbes(context.Background(), remote.Dial(context.Background(), "box", t.TempDir()), probes, tc.password)
			if err != nil {
				t.Fatal(err)
			}
			if rep.Privilege != tc.privilege || rep.Elevated != tc.elevated || rep.SudoError != tc.sudoError {
				t.Errorf("got %s %v %q", rep.Privilege, rep.Elevated, rep.SudoError)
			}
			root := "no"
			if tc.elevated {
				root = "1"
			}
			for id, want := range map[string]string{"plain": "no", "one": root, "two": root} {
				if r := rep.Results[id]; r == nil || r.Error != "" || r.Values["root"] != want {
					t.Errorf("%s: got %+v, want root=%s", id, r, want)
				}
			}
			if ip := rep.Results["plain"].Values["ip"]; ip != "203.0.113.7" {
				t.Errorf("client address: %q", ip)
			}
			if got := rep.Results["one"].Values["stdin"]; got != "" {
				t.Error("the password reached a probe")
			}
			raw, _ := os.ReadFile(log)
			if got := strings.Count(string(raw), "try\n"); got != tc.tries {
				t.Errorf("%d attempts, want %d", got, tc.tries)
			}
			if strings.Contains(string(raw), "pa$$") || strings.Contains(string(raw), "guess") {
				t.Error("the password is among the arguments")
			}
			if strings.Contains(string(raw), " yes sh ") {
				t.Errorf("sudo must ignore earlier logins:\n%s", raw)
			}
			if left, _ := os.ReadDir(tmp); len(left) != 0 {
				t.Errorf("left behind: %v", left)
			}
		})
	}
}

func TestProbesAreIndependent(t *testing.T) {
	_, tmp := box(t, "ask")
	rep, err := runProbes(context.Background(), remote.Dial(context.Background(), "box", t.TempDir()), []Script{
		{ID: "broken", Content: "ok_set before 1\nfail 'no such thing'\nok_set after 1", Timeout: 5 * time.Second},
		{ID: "syntax", Content: "if", Timeout: 5 * time.Second},
		{ID: "noisy", Content: "echo 'set fake\t1'\necho noise >&2\nok_set text \"a\tb\nc\"\nok_row bans sshd \"x\ty\" ''\nok_set empty ''", Timeout: 5 * time.Second},
		{ID: "needs", Content: "ok_set a 1", Commands: []string{"sh", "no-such-command", "no-other"}, Timeout: 5 * time.Second},
		{ID: "long", Content: fmt.Sprintf("i=0; while [ $i -lt %d ]; do ok_row t $i; i=$((i+1)); done", maxRows+5), Timeout: 20 * time.Second},
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if r := rep.Results["broken"]; r.Error != "no such thing" || r.Values["before"] != "1" || len(r.Values) != 1 {
		t.Errorf("broken: %+v", r)
	}
	if r := rep.Results["syntax"]; r.Error == "" {
		t.Errorf("syntax: %+v", r)
	}
	noisy := rep.Results["noisy"]
	if noisy.Error != "" || len(noisy.Values) != 2 || noisy.Values["text"] != "a b c" ||
		fmt.Sprintf("%q", noisy.Tables["bans"].Rows) != `[["sshd" "x y" ""]]` {
		t.Errorf("noisy: %+v %+v", noisy, noisy.Tables["bans"])
	}
	if r := rep.Results["needs"]; r.Error != "" || fmt.Sprint(r.Missing) != "[no-such-command no-other]" {
		t.Errorf("needs: %+v", r)
	}
	if long := rep.Results["long"].Tables["t"]; len(long.Rows) != maxRows || !long.Truncated {
		t.Errorf("long: %d rows, truncated %v", len(long.Rows), long.Truncated)
	}
	if left, _ := os.ReadDir(tmp); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
}

func TestReportingLeavesVariablesAlone(t *testing.T) {
	box(t, "ask")
	rep, err := runProbes(context.Background(), remote.Dial(context.Background(), "box", t.TempDir()), []Script{{
		ID: "x", Timeout: 5 * time.Second,
		Content: "line=a; row=b; value=c\nok_set k v\nok_row t 1 2\nok_set kept \"$line$row$value\"",
	}}, "")
	if err != nil || rep.Results["x"].Values["kept"] != "abc" {
		t.Errorf("got %+v %v", rep, err)
	}
}

// A job can end while the computer is being read. What was read before must not replace the state it left.
func TestProbeKeepsALaterState(t *testing.T) {
	s := newService(t)
	box(t, "ask")
	dir := t.TempDir()
	s.Tools = []Script{{
		ID: "demo", Timeout: 10 * time.Second,
		Content: "ok_set a before; : >'" + dir + "/begun'; while [ ! -e '" + dir + "/go' ]; do sleep 0.05; done",
	}}
	touch := func(name string) {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	probe := func() string {
		st, err := s.Probe(context.Background(), "box", "")
		if err != nil || st.Tools["demo"] == nil {
			t.Errorf("got %+v %v", st, err)
			return ""
		}
		return st.Tools["demo"].Values["a"]
	}
	touch("go")
	probe()
	_ = os.Remove(filepath.Join(dir, "go"))
	_ = os.Remove(filepath.Join(dir, "begun"))
	got := make(chan string)
	go func() { got <- probe() }()
	for _, err := os.Stat(filepath.Join(dir, "begun")); err != nil; _, err = os.Stat(filepath.Join(dir, "begun")) {
		time.Sleep(10 * time.Millisecond)
	}
	if err := s.UpdateTool("box", "demo", &Result{Values: map[string]string{"a": "after"}}); err != nil {
		t.Fatal(err)
	}
	touch("go")
	if a := <-got; a != "after" {
		t.Errorf("got %q", a)
	}
	if a := probe(); a != "before" {
		t.Errorf("a new look counts again: %q", a)
	}
}

func TestProbeTimeout(t *testing.T) {
	if _, err := exec.LookPath("timeout"); err != nil {
		t.Skip("needs the timeout command, which every Linux has")
	}
	box(t, "ask")
	start := time.Now()
	rep, err := runProbes(context.Background(), remote.Dial(context.Background(), "box", t.TempDir()), []Script{
		{ID: "slow", Content: "ok_set a 1; sleep 30", Timeout: time.Second},
		{ID: "next", Content: "ok_set a 1", Timeout: time.Second},
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if r := rep.Results["slow"]; r.Error != "读取超时" || r.Values["a"] != "1" {
		t.Errorf("slow: %+v", r)
	}
	if rep.Results["next"].Error != "" || time.Since(start) > 15*time.Second {
		t.Errorf("next: %+v after %s", rep.Results["next"], time.Since(start))
	}
}

func TestProbeRemembersTheLastGoodResult(t *testing.T) {
	s := newService(t)
	box(t, "ask")
	if st, err := s.Cached("box"); err != nil || st.ProbedAt != nil || st.Host != nil {
		t.Fatalf("nothing is known yet: %+v %v", st, err)
	}
	st, err := s.Probe(context.Background(), "box", "guess")
	if err != nil {
		t.Fatal(err)
	}
	me, _ := user.Current()
	h := st.Host
	if h == nil || h.User != me.Username || h.System == "" || h.Kernel == "" || h.Arch == "" || h.SSHClientIP != "203.0.113.7" ||
		h.CPUs == nil || h.MemoryTotal == nil || h.DiskTotal == nil || h.DiskFree == nil || h.UptimeSeconds == nil || h.Container == nil {
		t.Errorf("facts are missing: %+v", h)
	}
	if st.Privilege != remote.PrivilegePassword || st.SudoError == "" {
		t.Errorf("got %+v", st)
	}

	t.Setenv("PATH", offline(t)+string(os.PathListSeparator)+os.Getenv("PATH"))
	if st, err = s.Probe(context.Background(), "box", password); err != nil {
		t.Fatal(err)
	}
	if st.Failure == nil || st.Failure.Kind != remote.Unreachable || st.Host == nil || st.ProbedAt == nil || st.SudoError != "" {
		t.Errorf("the last good result must stay: %+v", st)
	}

	file := filepath.Join(s.Paths.StateDir, "status", "box.json")
	raw, err := os.ReadFile(file)
	if err != nil || strings.Contains(string(raw), "sudo_error") || strings.Contains(string(raw), "pa$$") || strings.Contains(string(raw), "guess") {
		t.Errorf("unexpected content in the file: %v", err)
	}
	if info, _ := os.Stat(file); info.Mode().Perm() != 0o600 {
		t.Errorf("mode %v", info.Mode())
	}

	if err := s.FollowRename([]string{"other", "box"}, "server"); err != nil {
		t.Fatal(err)
	}
	if st, _ := s.Cached("server"); st.Alias != "server" || st.Host == nil {
		t.Errorf("the status did not follow: %+v", st)
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Errorf("the old file is still there: %v", err)
	}
}

func offline(t *testing.T) string {
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte("#!/bin/sh\necho 'Connection refused' >&2\nexit 255\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	return bin
}

func TestProbeRejectsBadInput(t *testing.T) {
	s := newService(t)
	log, _ := box(t, "ask")
	for _, alias := range []string{"", "-oProxyCommand=id", "a b", "../x"} {
		if _, err := s.Probe(context.Background(), alias, ""); err == nil {
			t.Errorf("%q must be rejected", alias)
		}
	}
	if _, err := s.Probe(context.Background(), "box", "a\nb"); err == nil {
		t.Error("a password with a line break must be rejected")
	}
	if _, err := os.Stat(log); !os.IsNotExist(err) {
		t.Error("nothing should have run")
	}
}

func TestProbeRouterOSFallback(t *testing.T) {
	s := newService(t)
	bin := t.TempDir()
	fakeSSH := `#!/bin/sh
last=""
for arg in "$@"; do last="$arg"; done
if [ "$last" = "/system resource print" ]; then
  printf 'uptime: 21h45m14s\nversion: 7.25.3\nfree-memory: 932.6MiB\ntotal-memory: 1024.0MiB\ncpu-count: 4\nfree-hdd-space: 421.7MiB\ntotal-hdd-space: 512.0MiB\narchitecture-name: arm\nboard-name: RB450Gx4\nplatform: MikroTik\n'
  exit 0
fi
echo "bad command name sh (line 1 column 1)"
exit 1
`
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte(fakeSSH), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	st, err := s.Probe(context.Background(), "shros", "")
	if err != nil {
		t.Fatalf("Probe shros failed: %v", err)
	}
	if st.Failure == nil || st.Failure.Kind != remote.Unsupported {
		t.Fatalf("expected unsupported failure, got %+v", st.Failure)
	}
	if st.Host == nil || st.Host.System != "RouterOS" || st.Host.OS != "MikroTik RouterOS 7.25.3 (RB450Gx4)" || st.Host.Arch != "arm" {
		t.Fatalf("unexpected RouterOS host facts: %+v", st.Host)
	}
	if !strings.Contains(st.Failure.Message, "MikroTik RouterOS 7.25.3 (RB450Gx4)") {
		t.Fatalf("expected failure message to mention RouterOS, got %q", st.Failure.Message)
	}
}
