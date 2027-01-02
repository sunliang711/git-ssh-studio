package sshcfg

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

const editTestLocal = `# my dev box
Host devbox dev
    HostName 10.0.0.1
    # work key first
    IdentityFile ~/.ssh/id_a
    IdentityFile ~/.ssh/id_b
    LocalForward 8080 localhost:80

Match host *.corp.test
    User corp

Host twin
    User first

Host twin
    User second

Host *
    User fallback
`

func setupEditEnv(t *testing.T, content string) (string, *Reader, *Editor) {
	t.Helper()
	p, r, ed := setupTestSSHEnv(t)
	if err := os.WriteFile(p.DefaultLocalSSHConfig, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p.DefaultLocalSSHConfig, r, ed
}

func upsertContent(t *testing.T, ed *Editor, req UpsertHostRequest) string {
	t.Helper()
	req.DryRun = true
	res, err := ed.UpsertHost(req)
	if err != nil {
		t.Fatal(err)
	}
	return res.Changes[len(res.Changes)-1].NewContent
}

func intPtr(i int) *int { return &i }

func TestEditKeepsCommentsOrderAndRepeatedKeys(t *testing.T) {
	file, _, ed := setupEditEnv(t, editTestLocal)
	got := upsertContent(t, ed, UpsertHostRequest{
		OriginalAlias: "devbox", OriginalFile: file, OriginalIndex: intPtr(0), TargetFile: file,
		Aliases: []string{"devbox", "dev"},
		Options: []HostOption{
			{Key: "HostName", Value: "10.0.0.2"},
			{Key: "Port", Value: "2222"},
			{Key: "IdentityFile", Value: "~/.ssh/id_a"},
			{Key: "IdentityFile", Value: "~/.ssh/id_b"},
			{Key: "IdentityFile", Value: "~/.ssh/id_c"},
			{Key: "LocalForward", Value: "8080 localhost:80"},
		},
	})
	want := strings.Replace(editTestLocal, "10.0.0.1", "10.0.0.2", 1)
	want = strings.Replace(want, "id_b\n", "id_b\n    IdentityFile ~/.ssh/id_c\n", 1)
	want = strings.Replace(want, "localhost:80\n", "localhost:80\n    Port 2222\n", 1)
	if got != want {
		t.Fatalf("got:\n%s\nwant:\n%s", got, want)
	}

	got = upsertContent(t, ed, UpsertHostRequest{
		OriginalAlias: "devbox", OriginalFile: file, TargetFile: file,
		Aliases: []string{"devbox", "dev"},
		Options: []HostOption{{Key: "HostName", Value: "10.0.0.1"}, {Key: "IdentityFile", Value: "~/.ssh/id_b"}},
	})
	want = strings.Replace(editTestLocal, "    IdentityFile ~/.ssh/id_a\n", "", 1)
	want = strings.Replace(want, "    LocalForward 8080 localhost:80\n", "", 1)
	if got != want {
		t.Fatalf("removing options, got:\n%s\nwant:\n%s", got, want)
	}
}

func TestEditMatchKeepsItsCondition(t *testing.T) {
	file, _, ed := setupEditEnv(t, editTestLocal)
	got := upsertContent(t, ed, UpsertHostRequest{
		OriginalAlias: "host", OriginalFile: file, OriginalIndex: intPtr(1), TargetFile: file,
		Aliases: []string{"host", "*.corp.test"},
		Options: []HostOption{{Key: "User", Value: "other"}},
	})
	if got != strings.Replace(editTestLocal, "User corp", "User other", 1) {
		t.Fatalf("unexpected Match edit:\n%s", got)
	}
}

func TestSameNamedBlocksAreToldApart(t *testing.T) {
	file, _, ed := setupEditEnv(t, editTestLocal)
	res, err := ed.DeleteHost(DeleteHostRequest{File: file, Alias: "twin", Index: intPtr(3), DryRun: true})
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Changes[0].NewContent; !strings.Contains(got, "User first") || strings.Contains(got, "User second") {
		t.Fatalf("deleted the wrong twin:\n%s", got)
	}
	if _, err := ed.DeleteHost(DeleteHostRequest{File: file, Alias: "twin", Index: intPtr(0), DryRun: true}); err == nil {
		t.Fatal("a stale index must be rejected")
	}
}

func TestNewHostGoesAboveCatchAllAndRejectsTakenNames(t *testing.T) {
	file, r, ed := setupEditEnv(t, editTestLocal)
	if _, err := ed.UpsertHost(UpsertHostRequest{
		TargetFile: file, Aliases: []string{"fresh"}, Options: []HostOption{{Key: "User", Value: "root"}},
	}); err != nil {
		t.Fatal(err)
	}
	res, err := r.ResolveHost("fresh")
	if err != nil {
		t.Fatal(err)
	}
	if res.User != "root" {
		t.Fatalf("Host * defaults won over the new host: user=%s", res.User)
	}

	if _, err := ed.UpsertHost(UpsertHostRequest{TargetFile: file, Aliases: []string{"dev"}, DryRun: true}); err == nil {
		t.Fatal("creating a host must not replace an existing one")
	}
	if _, err := ed.UpsertHost(UpsertHostRequest{
		OriginalAlias: "fresh", TargetFile: file, Aliases: []string{"devbox"}, DryRun: true,
	}); err == nil {
		t.Fatal("renaming onto a taken name must fail")
	}
}

func TestChangingGroupMovesTheBlock(t *testing.T) {
	const content = `Host solo
    User a

####
# home
# printer in the hall
Host printer
    User b

# the nas
Host nas
    User c

####
# work
Host build
    User d

Host *
    User e
`
	file, _, ed := setupEditEnv(t, content)
	move := func(group string) string {
		return upsertContent(t, ed, UpsertHostRequest{
			OriginalAlias: "printer", OriginalFile: file, TargetFile: file, Group: group,
			Aliases: []string{"printer"}, Options: []HostOption{{Key: "User", Value: "b"}},
		})
	}
	block := "# printer in the hall\nHost printer\n    User b\n\n"
	rest := strings.Replace(content, block, "", 1)
	if got, want := move("work"), strings.Replace(rest, "Host *", block+"Host *", 1); got != want {
		t.Fatalf("to work, got:\n%s\nwant:\n%s", got, want)
	}
	if got, want := move(""), strings.Replace(rest, "####\n# home", block+"####\n# home", 1); got != want {
		t.Fatalf("ungrouped, got:\n%s\nwant:\n%s", got, want)
	}
	if got := move("lab"); !strings.Contains(got, "# lab\n"+block+"Host *") {
		t.Fatalf("new group, got:\n%s", got)
	}
}

func TestOverviewMarksNestedFilesReadOnly(t *testing.T) {
	file, r, ed := setupEditEnv(t, "Include extra.conf\n\n"+editTestLocal)
	if err := os.WriteFile(strings.TrimSuffix(file, "config.local")+"extra.conf", []byte("Host nested\n    User x\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range ov.Hosts {
		if h.ReadOnly != (h.PrimaryAlias == "nested") {
			t.Errorf("%s read_only=%v", h.Header, h.ReadOnly)
		}
		if h.PrimaryAlias == "devbox" && h.Note != "my dev box" {
			t.Errorf("unexpected note %q", h.Note)
		}
		if _, err := ed.DeleteHost(DeleteHostRequest{File: h.File, Alias: h.PrimaryAlias, Index: &h.Index, DryRun: true}); (err != nil) != h.ReadOnly {
			t.Errorf("%s: delete error %v does not match read_only=%v", h.Header, err, h.ReadOnly)
		}
	}
}

func TestEditReportsNamesThatStopWorking(t *testing.T) {
	file, _, ed := setupEditEnv(t, "Host box box-alt\n    HostName 10.0.0.1\n\nHost twin\n    User a\n\nHost twin\n    User b\n")
	for _, tc := range []struct {
		alias   string
		index   int
		names   []string
		want    string
		comment string
	}{
		{"box", 0, []string{"server", "box-alt"}, "[box] server", "one of two names changed"},
		{"box", 0, []string{"web-*", "server"}, "[box box-alt] server", "patterns are not names"},
		{"box", 0, []string{"new", "box", "box-alt"}, "", "every old name still works"},
		{"twin", 1, []string{"other"}, "", "twin still leads to the other block"},
	} {
		res, err := ed.UpsertHost(UpsertHostRequest{
			OriginalAlias: tc.alias, OriginalFile: file, OriginalIndex: intPtr(tc.index), TargetFile: file,
			Aliases: tc.names, DryRun: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		got := ""
		if r := res.Renamed; r != nil {
			got = fmt.Sprint(r.From, " ", r.To)
		}
		if got != tc.want {
			t.Errorf("%s: got %q, want %q", tc.comment, got, tc.want)
		}
	}
}
