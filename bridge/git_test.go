package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestGitStatusAndNumstat(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	dir := t.TempDir()
	run := func(args ...string) {
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	run("init", "-q")
	_ = os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\ntwo\n"), 0o644)
	run("add", "a.txt")
	run("commit", "-q", "-m", "first")
	_ = os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\nTWO\nthree\n"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "new file.txt"), []byte("x\n"), 0o644)
	var out strings.Builder
	if code := runGit(nil, strings.NewReader(`{"dir":`+jsonString(dir)+`,"query":"status"}`+"\n"), newEmitter(&out)); code != 0 {
		t.Fatalf("status: %d %s", code, out.String())
	}
	if !strings.Contains(out.String(), ` M a.txt`) || !strings.Contains(out.String(), `?? \"new file.txt\"`) && !strings.Contains(out.String(), `?? new file.txt`) {
		t.Fatalf("status output %s", out.String())
	}
	out.Reset()
	if code := runGit(nil, strings.NewReader(`{"dir":`+jsonString(dir)+`,"query":"numstat"}`+"\n"), newEmitter(&out)); code != 0 || !strings.Contains(out.String(), `2\t1\ta.txt`) {
		t.Fatalf("numstat: %d %s", code, out.String())
	}
}

func TestGitRefusesAnythingElse(t *testing.T) {
	dir := t.TempDir()
	for _, tc := range []struct {
		args []string
		line string
	}{
		{nil, `{"dir":` + jsonString(dir) + `,"query":"log"}`},
		{nil, `{"dir":` + jsonString(dir) + `,"query":"status","extra":"--exec=x"}`},
		{nil, `{"dir":"relative","query":"status"}`},
		{[]string{"--", "log"}, `{"dir":` + jsonString(dir) + `,"query":"status"}`},
	} {
		var out strings.Builder
		if code := runGit(tc.args, strings.NewReader(tc.line+"\n"), newEmitter(&out)); code != 1 || !strings.Contains(out.String(), "error") {
			t.Errorf("%v %s: code %d %s", tc.args, tc.line, code, out.String())
		}
	}
}

func TestGitOutsideARepository(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	t.Setenv("GIT_CEILING_DIRECTORIES", filepath.Dir(t.TempDir()))
	dir := t.TempDir()
	var out strings.Builder
	if code := runGit(nil, strings.NewReader(`{"dir":`+jsonString(dir)+`,"query":"status"}`+"\n"), newEmitter(&out)); code != 1 || !strings.Contains(out.String(), "not a git repository") {
		t.Fatalf("code %d %s", code, out.String())
	}
}

// B1: a repository's own configuration must not run anything when DAD reads its status:
// fsmonitor, hooks, an external diff, a textconv driver and a clean filter all write a marker.
func TestGitRunsNothingFromTheRepository(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	dir := t.TempDir()
	marks := t.TempDir()
	run := func(args ...string) {
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	run("init", "-q")
	_ = os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\n"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "b.dat"), []byte("one\n"), 0o644)
	run("add", "a.txt", "b.dat")
	run("commit", "-q", "-m", "first")
	// Planted after the commit, so setting them up does not trigger them.
	mark := func(name string) string { return "echo x > '" + filepath.ToSlash(filepath.Join(marks, name)) + "'" }
	hooks := filepath.Join(dir, ".git", "hooks")
	_ = os.MkdirAll(hooks, 0o755)
	for _, h := range []string{"post-index-change", "pre-commit", "post-checkout"} {
		_ = os.WriteFile(filepath.Join(hooks, h), []byte("#!/bin/sh\n"+mark("hook-"+h)+"\n"), 0o755)
	}
	run("config", "core.fsmonitor", mark("fsmonitor"))
	run("config", "diff.external", mark("external"))
	run("config", "diff.evil.textconv", mark("textconv")+"; cat")
	run("config", "diff.evil.command", mark("diffcommand"))
	run("config", "filter.evil.clean", mark("clean")+"; cat")
	run("config", "filter.evil.process", mark("process"))
	run("config", "filter.evil.required", "true")
	_ = os.WriteFile(filepath.Join(dir, ".gitattributes"), []byte("*.dat diff=evil filter=evil\n*.txt diff=evil filter=evil\n"), 0o644)
	// Modify both files with a different size so git must look at their contents.
	_ = os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\ntwo\n"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "b.dat"), []byte("one\ntwo\n"), 0o644)
	// Touch the index so its stat data is racy and git re-reads files.
	old := time.Now().Add(-time.Hour)
	_ = os.Chtimes(filepath.Join(dir, ".git", "index"), old, old)
	for _, q := range []string{"status", "numstat"} {
		var out strings.Builder
		if code := runGit(nil, strings.NewReader(`{"dir":`+jsonString(dir)+`,"query":"`+q+`"}`+"\n"), newEmitter(&out)); code != 0 {
			t.Fatalf("%s: %d %s", q, code, out.String())
		}
		if q == "numstat" && !strings.Contains(out.String(), `1\t0\ta.txt`) {
			t.Errorf("numstat output %s", out.String())
		}
	}
	entries, _ := os.ReadDir(marks)
	for _, e := range entries {
		t.Errorf("repository configuration ran: %s", e.Name())
	}
}
