//go:build linux

package main

import (
	"os/exec"
	"syscall"
	"testing"
	"time"
)

// B8: a pid collected before the grace period is killed only if it is still the same process
// (same start time), so a reused pid is never hit.
func TestKillOnlyTheSameProcess(t *testing.T) {
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	pid := cmd.Process.Pid
	info, ok := readProc(pid)
	if !ok || info.start == 0 {
		t.Fatalf("no start time for %d: %+v", pid, info)
	}
	if killSame(pid, info.start+1, syscall.SIGKILL) {
		t.Fatal("killed a process whose start time differs")
	}
	time.Sleep(50 * time.Millisecond)
	if gone(pid) {
		t.Fatal("the process with another start time was killed")
	}
	if !killSame(pid, info.start, syscall.SIGKILL) {
		t.Fatal("did not kill the same process")
	}
	_ = cmd.Wait()
}
