//go:build !windows

package main

import (
	"os/exec"
	"syscall"
)

// prepareToolProc puts a script tool's process (uv and the Python it starts) into its own
// process group, so a timeout can end all of it.
func prepareToolProc(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

// killToolTree ends a script tool's process group.
func killToolTree(cmd *exec.Cmd) {
	if cmd.Process == nil {
		return
	}
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	_ = cmd.Process.Kill()
}
