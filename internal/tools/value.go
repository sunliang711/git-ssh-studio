package tools

import (
	"errors"
	"fmt"
	"math"
	"net/netip"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

// Type says how a value is written, checked and compared.
type Type string

// The types a manifest may use. Bytes only occur in a status; the others also in parameters.
const (
	Text     Type = "text"
	Int      Type = "int"
	Bool     Type = "bool"
	Select   Type = "select"
	Size     Type = "size"
	Bytes    Type = "bytes"
	Duration Type = "duration"
	IP       Type = "ip"
	Path     Type = "path"
)

var allTypes = []Type{Text, Int, Bool, Select, Size, Bytes, Duration, IP, Path}

// value is a value in a form that no longer depends on how it was written.
type value struct {
	kind string // "number", "text", "ip"
	n    int64
	s    string
}

func (v value) equal(o value) bool { return v == o }

// compare orders numbers; anything else has no order.
func (v value) compare(o value) (int, bool) {
	if v.kind != "number" || o.kind != "number" {
		return 0, false
	}
	switch {
	case v.n < o.n:
		return -1, true
	case v.n > o.n:
		return 1, true
	}
	return 0, true
}

var (
	sizePattern     = regexp.MustCompile(`^([0-9]+)([KMGT]?)$`)
	durationPattern = regexp.MustCompile(`^([0-9]+)\s*([a-zA-Z]*)`)
	sizeUnits       = map[string]int64{"": 1, "K": 1 << 10, "M": 1 << 20, "G": 1 << 30, "T": 1 << 40}
)

// durationUnits are the time units of systemd in seconds. Only these occur in the tools.
var durationUnits = func() map[string]int64 {
	units := map[string]int64{"": 1}
	for seconds, names := range map[int64]string{
		1: "s sec second seconds", 60: "m min minute minutes", 3600: "h hr hour hours", 86400: "d day days",
		7 * 86400: "w week weeks", 2629800: "M month months", 31557600: "y year years",
	} {
		for _, name := range strings.Fields(names) {
			units[name] = seconds
		}
	}
	return units
}()

func times(n string, unit int64) (int64, error) {
	v, err := strconv.ParseInt(n, 10, 64)
	if err != nil || (v != 0 && unit > math.MaxInt64/v) {
		return 0, errors.New("数值太大")
	}
	return v * unit, nil
}

// parse reads a value of a type. It is lenient about what computers report, see checkInput for what people enter.
func parse(t Type, raw string) (value, error) {
	raw = strings.TrimSpace(raw)
	number := func(n int64, err error) (value, error) { return value{kind: "number", n: n}, err }
	switch t {
	case Int, Bytes:
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			return value{}, errors.New("应为整数")
		}
		return number(n, nil)
	case Size:
		m := sizePattern.FindStringSubmatch(strings.ToUpper(raw))
		if m == nil {
			return value{}, errors.New("应为大小，例如 500M 或 2G")
		}
		return number(times(m[1], sizeUnits[m[2]]))
	case Duration:
		total, rest := int64(0), raw
		for rest != "" {
			m := durationPattern.FindStringSubmatch(rest)
			if m == nil {
				return value{}, errors.New("应为时长，例如 14d 或 1month")
			}
			unit, ok := durationUnits[m[2]]
			if !ok {
				return value{}, fmt.Errorf("不认识的时间单位 %q", m[2])
			}
			n, err := times(m[1], unit)
			if err != nil || total > math.MaxInt64-n {
				return value{}, errors.New("数值太大")
			}
			total, rest = total+n, strings.TrimSpace(rest[len(m[0]):])
		}
		if raw == "" {
			return value{}, errors.New("应为时长，例如 14d 或 1month")
		}
		return number(total, nil)
	case Bool:
		switch raw {
		case "true", "false":
			return value{kind: "text", s: raw}, nil
		}
		return value{}, errors.New("应为 true 或 false")
	case IP:
		addr, err := netip.ParseAddr(raw)
		if err != nil {
			if prefix, err := netip.ParsePrefix(raw); err == nil {
				return value{kind: "ip", s: prefix.Masked().String()}, nil
			}
			return value{}, errors.New("应为 IP 地址")
		}
		return value{kind: "ip", s: addr.Unmap().String()}, nil
	}
	return value{kind: "text", s: raw}, nil
}

// checkInput checks what somebody entered, and returns it without surrounding spaces. It is stricter than parse,
// because the value becomes an argument of a command.
func (p *Param) checkInput(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		if p.Required {
			return "", fmt.Errorf("请填写%s", p.Label)
		}
		return "", nil
	}
	if len(raw) > 1000 || strings.ContainsFunc(raw, unicode.IsControl) {
		return "", fmt.Errorf("%s太长，或者包含换行等控制字符", p.Label)
	}
	v, err := parse(p.Type, raw)
	if err != nil {
		return "", fmt.Errorf("%s: %w", p.Label, err)
	}
	switch p.Type {
	case Size:
		// Tools disagree on what a bare number means.
		if !strings.ContainsAny(raw[len(raw)-1:], "kKmMgGtT") {
			return "", fmt.Errorf("%s需要写上单位，例如 500M", p.Label)
		}
		if v.n == 0 {
			return "", fmt.Errorf("%s不能是 0", p.Label)
		}
	case Duration:
		if strings.ContainsAny(raw, " \t") || v.n == 0 {
			return "", fmt.Errorf("%s应为时长，例如 14d 或 1month", p.Label)
		}
		// Seconds are hardly ever meant, and keeping logs for 14 of them deletes nearly all.
		if last := raw[len(raw)-1]; last >= '0' && last <= '9' {
			return "", fmt.Errorf("%s需要写上单位，例如 14d", p.Label)
		}
	case IP:
		if addr, err := netip.ParseAddr(raw); err != nil || addr.Zone() != "" {
			return "", fmt.Errorf("%s应为单个 IP 地址", p.Label)
		}
	case Path:
		if !path.IsAbs(raw) || path.Clean(raw) != raw || raw == "/" {
			return "", fmt.Errorf("%s应为完整的绝对路径", p.Label)
		}
	case Select:
		if !slices.ContainsFunc(p.Options, func(o Option) bool { return o.Value == raw }) {
			return "", fmt.Errorf("%s不在可选范围内", p.Label)
		}
	}
	for _, limit := range []struct {
		raw, text string
		sign      int
	}{{p.Min, "不能小于", -1}, {p.Max, "不能大于", 1}} {
		if limit.raw == "" {
			continue
		}
		bound, err := parse(p.Type, limit.raw)
		if err != nil {
			return "", err
		}
		if c, ok := v.compare(bound); ok && c == limit.sign {
			return "", fmt.Errorf("%s%s %s", p.Label, limit.text, limit.raw)
		}
	}
	return raw, nil
}
