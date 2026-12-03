//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/windows"
)

// systemOpen asks the shell to open the path (ShellExecute "open"; no cmd.exe, so characters such
// as & in the path are not interpreted). A file type without an associated program (.yaml on a
// fresh Windows) opens in Notepad.
func systemOpen(p string) error {
	verb, _ := windows.UTF16PtrFromString("open")
	file, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return err
	}
	err = windows.ShellExecute(0, verb, file, nil, nil, windows.SW_SHOWNORMAL)
	if err == nil {
		return nil
	}
	if st, serr := os.Stat(p); serr == nil && !st.IsDir() {
		notepad := filepath.Join(os.Getenv("SystemRoot"), "notepad.exe")
		if !strings.HasSuffix(strings.ToLower(notepad), `\notepad.exe`) || os.Getenv("SystemRoot") == "" {
			notepad = "notepad.exe"
		}
		cmd := exec.Command(notepad, p)
		// Outside the helper's kill-on-close Job Object: the editor must outlive the helper.
		cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_BREAKAWAY_FROM_JOB}
		if serr := cmd.Start(); serr != nil {
			cmd.SysProcAttr = nil
			if serr2 := cmd.Start(); serr2 != nil {
				return serr2
			}
		}
		go func() { _ = cmd.Wait() }()
		return nil
	}
	return err
}
