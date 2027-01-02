package remote

import (
	"context"
	"os/exec"
	"reflect"
	"strings"
	"testing"
)

func run(t *testing.T, script string) string {
	t.Helper()
	out, err := Run(exec.CommandContext(context.Background(), "sh", "-s"), script)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestQuote(t *testing.T) {
	for _, s := range []string{"", "a b", "it's", `"$HOME"`, "$(id)", "`id`", "a\nb", "-n", `\`, "*", "中文"} {
		if got := run(t, "printf '%s' "+Quote(s)); got != s {
			t.Errorf("%q arrived as %q", s, got)
		}
		if got := run(t, "HOME=/h; printf '%s' "+QuotePath("~/"+s)); got != "/h/"+s {
			t.Errorf("%q below the home directory arrived as %q", s, got)
		}
	}
}

func TestScriptOutput(t *testing.T) {
	mark, err := NewMark()
	if err != nil {
		t.Fatal(err)
	}
	if other, _ := NewMark(); other == mark {
		t.Error("marks must differ")
	}
	parse := func(body string) (lines []string, blocks map[string]string, err error) {
		blocks = make(map[string]string)
		out := "Welcome\nerror not ours\ndone\n" + run(t, Prelude(mark)+body)
		err = ParseOutput(out, mark, func(kind, rest string) { lines = append(lines, kind+"="+rest) },
			func(name, data string) { blocks[name] = data })
		return lines, blocks, err
	}

	binary := "a\x01\n" + mark + " end\n\tlast"
	lines, blocks, err := parse("say os Linux 6\nprintf '%s' " + Quote(binary) + " | emit 'file a b'\nemit empty </dev/null\nsay done\n")
	if err != nil || !reflect.DeepEqual(lines, []string{"os=Linux 6"}) ||
		!reflect.DeepEqual(blocks, map[string]string{"file a b": binary, "empty": ""}) {
		t.Errorf("got %q %q %v", lines, blocks, err)
	}
	for body, want := range map[string]string{
		"say os Linux":                                       "没有返回完整结果",
		"fail 'no git here'; say done":                       "no git here",
		"say begin x; say end; say begin y; echo 1; say end": "不完整",
	} {
		if _, _, err := parse(body); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v, want %s", body, err, want)
		}
	}
}
