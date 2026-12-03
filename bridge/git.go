package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// gitQueries are the only git command lines `dad-bridge git` runs (roadmap 0.3 milestone 4).
// Submodules are left out: git would run inside them with their own configuration.
var gitQueries = map[string][]string{
	"status":  {"status", "--porcelain", "--ignore-submodules=all"},
	"numstat": {"diff", "--numstat", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all"},
}

// safeGitArgs are put before every query so that nothing configured in the repository runs
// (review B1): no fsmonitor, no hooks (an empty hooks folder), no external diff. Clean filters
// and filter processes are switched off per driver by filterOverrides.
func safeGitArgs(emptyHooks string) []string {
	return []string{
		"-c", "core.fsmonitor=false",
		"-c", "core.hooksPath=" + emptyHooks,
		"-c", "diff.external=",
		"-c", "core.untrackedCache=false",
	}
}

// filterOverrides lists the filter drivers the repository configures (reading configuration runs
// nothing) and empties their commands, so git treats each file as unfiltered.
func filterOverrides(ctx context.Context, dir string, env []string) []string {
	cmd := exec.CommandContext(ctx, "git", "config", "--null", "--name-only", "--get-regexp", `^filter\.`)
	cmd.Dir = dir
	cmd.Env = env
	hideWindow(cmd)
	out, _ := cmd.Output() // exit 1 when there are none
	seen := map[string]bool{}
	var args []string
	for _, key := range strings.Split(string(out), "\x00") {
		key = strings.TrimSpace(key)
		i := strings.LastIndex(key, ".")
		if !strings.HasPrefix(key, "filter.") || i <= len("filter.") {
			continue
		}
		name := key[len("filter."):i]
		if seen[name] {
			continue
		}
		seen[name] = true
		for _, k := range []string{"clean", "smudge", "process"} {
			args = append(args, "-c", "filter."+name+"."+k+"=")
		}
		args = append(args, "-c", "filter."+name+".required=false")
	}
	return args
}

// runGit implements `dad-bridge git`: one JSON line {"dir": "<abs folder>", "query":
// "status"|"numstat"} on stdin, nothing on the command line. Prints
// {"event":"done","output":"..."} or an error ("not a git repository" outside one).
func runGit(args []string, stdin io.Reader, out *emitter) int {
	if len(args) > 0 {
		return out.fail("git: takes no arguments; send {\"dir\",\"query\"} on stdin")
	}
	var req struct {
		Dir   string `json:"dir"`
		Query string `json:"query"`
	}
	line, err := readLine(stdin)
	if err != nil {
		return out.fail("git: %v", err)
	}
	dec := json.NewDecoder(strings.NewReader(line))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		return out.fail("git: invalid request: %v", err)
	}
	argv, ok := gitQueries[req.Query]
	if !ok {
		return out.fail("git: unknown query %q (only status and numstat)", req.Query)
	}
	if !filepath.IsAbs(req.Dir) {
		return out.fail("git: dir must be an absolute path")
	}
	if st, err := os.Stat(req.Dir); err != nil || !st.IsDir() {
		return out.fail("git: %s is not a folder", req.Dir)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	// No index lock that could disturb the agent's own git commands; never ask for credentials.
	env := append(os.Environ(), "GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C")
	emptyHooks, err := os.MkdirTemp("", "dad-git-hooks-")
	if err != nil {
		return out.fail("git: %v", err)
	}
	defer os.RemoveAll(emptyHooks)
	full := append(safeGitArgs(emptyHooks), filterOverrides(ctx, req.Dir, env)...)
	full = append(full, argv...)
	cmd := exec.CommandContext(ctx, "git", full...)
	cmd.Dir = req.Dir
	cmd.Env = env
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		var ee *exec.ExitError
		if errors.As(err, &ee) && strings.Contains(strings.ToLower(msg), "not a git repository") {
			return out.fail("not a git repository")
		}
		if msg == "" {
			msg = err.Error()
		}
		return out.fail("git: %s", msg)
	}
	const max = 1 << 20
	o := stdout.String()
	if len(o) > max {
		o = o[:max]
	}
	out.emit(map[string]any{"event": "done", "output": o})
	return 0
}
