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
var gitQueries = map[string][]string{
	"status":  {"status", "--porcelain"},
	"numstat": {"diff", "--numstat"},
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
	cmd := exec.CommandContext(ctx, "git", argv...)
	cmd.Dir = req.Dir
	// No index lock that could disturb the agent's own git commands; never ask for credentials.
	cmd.Env = append(os.Environ(), "GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C")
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
