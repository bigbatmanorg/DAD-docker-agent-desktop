//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"

	"golang.org/x/sys/windows"
)

// prepareToolProc starts a script tool without a console window.
func prepareToolProc(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}

// killToolTree ends uv and every process it started (`taskkill /T /F`, argv only, no shell).
func killToolTree(cmd *exec.Cmd) {
	if cmd.Process == nil {
		return
	}
	tk := filepath.Join(os.Getenv("SystemRoot"), "System32", "taskkill.exe")
	k := exec.Command(tk, "/T", "/F", "/PID", strconv.Itoa(cmd.Process.Pid))
	k.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	_ = k.Run()
	_ = cmd.Process.Kill()
}
