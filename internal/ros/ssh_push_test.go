package ros

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

// The commands sent to a router, in order. Uploading falls back to the SFTP protocol when scp -O fails.
func TestPushCommands(t *testing.T) {
	bin := t.TempDir()
	log := filepath.Join(bin, "log")
	for name, body := range map[string]string{
		"ssh": "echo code",
		"scp": `[ "$1" != -O ]`,
	} {
		script := "#!/bin/sh\n{ printf '" + name + "|'; printf '%s|' \"$@\"; echo; } >> '" + log + "'\n" + body + "\n"
		if err := os.WriteFile(filepath.Join(bin, name), []byte(script), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	res, err := PushSnippetViaSSH(context.Background(), SSHPushRequest{Alias: "router", Script: ":log info test"})
	if err != nil || !res.OK || !res.Executed {
		t.Fatalf("push failed: %+v %v", res, err)
	}
	raw, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	got := regexp.MustCompile(`\d{8}-\d{6}`).ReplaceAllString(string(raw), "STAMP")
	got = regexp.MustCompile(`\|[^|]*/opsctl-ros-push-\d+\.rsc`).ReplaceAllString(got, "|LOCAL")
	const want = `ssh|-o|BatchMode=yes|-o|ConnectTimeout=10|router|/system backup save dont-encrypt=yes name="opsctl-pre-STAMP"; /export file="opsctl-pre-STAMP"|
scp|-O|-o|BatchMode=yes|-o|ConnectTimeout=10|LOCAL|router:opsctl-push-STAMP.rsc|
scp|-o|BatchMode=yes|-o|ConnectTimeout=10|LOCAL|router:opsctl-push-STAMP.rsc|
ssh|-o|BatchMode=yes|-o|ConnectTimeout=10|router|:put [:typeof [:parse [/file get [find name="opsctl-push-STAMP.rsc"] contents]]]|
ssh|-o|BatchMode=yes|-o|ConnectTimeout=10|router|/import file-name="opsctl-push-STAMP.rsc"|
ssh|-o|BatchMode=yes|-o|ConnectTimeout=5|router|/file remove [find name="opsctl-push-STAMP.rsc"]|
`
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}
