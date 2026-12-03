package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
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
