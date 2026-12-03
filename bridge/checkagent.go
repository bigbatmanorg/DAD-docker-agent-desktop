package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var ansiEscape = regexp.MustCompile(`\x1b\[[0-9;]*[A-Za-z]`)

// runCheckAgent implements `dad-bridge check-agent`: one JSON line
// {"runtime","file","configDir","dataDir","cacheDir"} on stdin. It runs
// `docker-agent debug config <file>`, which parses and validates an agent file without a server,
// and prints {"event":"done"} or {"event":"error","message":"<docker-agent's message>"}.
func runCheckAgent(stdin io.Reader, out *emitter) int {
	var req struct {
		Runtime   string `json:"runtime"`
		File      string `json:"file"`
		ConfigDir string `json:"configDir"`
		DataDir   string `json:"dataDir"`
		CacheDir  string `json:"cacheDir"`
	}
	if err := readConfigLine(stdin, &req); err != nil {
		return out.fail("check-agent: %v", err)
	}
	for _, p := range []string{req.Runtime, req.File, req.ConfigDir, req.DataDir, req.CacheDir} {
		if !filepath.IsAbs(p) {
			return out.fail("check-agent: every path must be absolute")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, req.Runtime, "debug", "config", req.File,
		"--config-dir", req.ConfigDir, "--data-dir", req.DataDir, "--cache-dir", req.CacheDir)
	cmd.Env = runtimeEnv(os.Environ(), nil)
	cmd.Dir = filepath.Dir(req.File)
	var stderr bytes.Buffer
	cmd.Stdout = io.Discard
	cmd.Stderr = &stderr
	hideWindow(cmd)
	err := cmd.Run()
	if err == nil {
		out.emit(map[string]any{"event": "done"})
		return 0
	}
	msg := strings.TrimSpace(ansiEscape.ReplaceAllString(stderr.String(), ""))
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		msg = "docker-agent did not finish checking the file within 30 s"
	}
	if msg == "" {
		msg = err.Error()
	}
	if len(msg) > 8000 {
		msg = msg[:8000] + "…"
	}
	return out.fail("%s", msg)
}
