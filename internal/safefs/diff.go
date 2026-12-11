// Package safefs provides line-level unified diffs, atomic file writes, backups, and automatic rollback.
package safefs

import (
	"fmt"
	"strings"
)

type diffOpKind int

const (
	opEqual diffOpKind = iota
	opDelete
	opInsert
)

type diffLine struct {
	kind diffOpKind
	text string
}

// UnifiedDiff generates a standard unified diff with 3 lines of surrounding context.
func UnifiedDiff(oldLabel, newLabel, oldText, newText string) string {
	if oldText == newText {
		return ""
	}
	oldLines := splitLines(oldText)
	newLines := splitLines(newText)
	ops := computeLCSDiff(oldLines, newLines)

	var sb strings.Builder
	fmt.Fprintf(&sb, "--- %s\n+++ %s\n", oldLabel, newLabel)

	const ctx = 3
	n := len(ops)
	i := 0
	for i < n {
		// Find next changed op.
		for i < n && ops[i].kind == opEqual {
			i++
		}
		if i >= n {
			break
		}
		hunkStart := max(0, i-ctx)
		// Group nearby changes whose context windows overlap.
		hunkEnd := i
		for hunkEnd < n {
			if ops[hunkEnd].kind != opEqual {
				hunkEnd++
				continue
			}
			// Count consecutive equal lines.
			eqStart := hunkEnd
			for hunkEnd < n && ops[hunkEnd].kind == opEqual {
				hunkEnd++
			}
			if hunkEnd >= n || hunkEnd-eqStart > ctx*2 {
				hunkEnd = min(n, eqStart+ctx)
				break
			}
		}

		oldStart, newStart := countLineStarts(ops, hunkStart)
		oldCount, newCount := 0, 0
		var body strings.Builder
		for k := hunkStart; k < hunkEnd; k++ {
			switch ops[k].kind {
			case opEqual:
				oldCount++
				newCount++
				body.WriteByte(' ')
			case opDelete:
				oldCount++
				body.WriteByte('-')
			case opInsert:
				newCount++
				body.WriteByte('+')
			}
			body.WriteString(ops[k].text)
			body.WriteByte('\n')
		}
		if oldCount == 0 && oldStart > 0 {
			oldStart--
		}
		if newCount == 0 && newStart > 0 {
			newStart--
		}
		fmt.Fprintf(&sb, "@@ -%d,%d +%d,%d @@\n", oldStart, oldCount, newStart, newCount)
		sb.WriteString(body.String())
		i = hunkEnd
	}

	return sb.String()
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	lines := strings.Split(s, "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

func computeLCSDiff(a, b []string) []diffLine {
	m, n := len(a), len(b)
	dp := make([][]int, m+1)
	for i := range dp {
		dp[i] = make([]int, n+1)
	}
	for i := m - 1; i >= 0; i-- {
		for j := n - 1; j >= 0; j-- {
			if a[i] == b[j] {
				dp[i][j] = dp[i+1][j+1] + 1
			} else if dp[i+1][j] >= dp[i][j+1] {
				dp[i][j] = dp[i+1][j]
			} else {
				dp[i][j] = dp[i][j+1]
			}
		}
	}

	var ops []diffLine
	i, j := 0, 0
	for i < m && j < n {
		if a[i] == b[j] {
			ops = append(ops, diffLine{kind: opEqual, text: a[i]})
			i++
			j++
		} else if dp[i+1][j] >= dp[i][j+1] {
			ops = append(ops, diffLine{kind: opDelete, text: a[i]})
			i++
		} else {
			ops = append(ops, diffLine{kind: opInsert, text: b[j]})
			j++
		}
	}
	for i < m {
		ops = append(ops, diffLine{kind: opDelete, text: a[i]})
		i++
	}
	for j < n {
		ops = append(ops, diffLine{kind: opInsert, text: b[j]})
		j++
	}
	return ops
}

func countLineStarts(ops []diffLine, idx int) (int, int) {
	oldPos, newPos := 1, 1
	for i := 0; i < idx; i++ {
		switch ops[i].kind {
		case opEqual:
			oldPos++
			newPos++
		case opDelete:
			oldPos++
		case opInsert:
			newPos++
		}
	}
	return oldPos, newPos
}
