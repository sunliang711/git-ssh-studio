package gitcfg

import (
	"os"
	"path/filepath"
	"testing"

	"git-ssh-studio/internal/paths"
)

func TestOverviewReadsIdentityAndSigningFromIncludedFile(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for file, content := range map[string]string{
		p.GitConfig: "[include]\n\tpath = profile\n[user]\n\tname = Main\n",
		filepath.Join(p.HomeDir, "profile"): "[user]\n\tname = Profile\n\temail = me@profile.test\n" +
			"[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n",
	} {
		if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	ov, err := (&Reader{Paths: p}).Overview()
	if err != nil {
		t.Fatal(err)
	}
	if ov.GlobalUser.Name != "Main" || ov.GlobalUser.Email != "me@profile.test" || !ov.Signing.CommitGpgSign {
		t.Fatalf("included settings ignored: %+v %+v", ov.GlobalUser, ov.Signing)
	}
}
