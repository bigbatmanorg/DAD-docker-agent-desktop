//go:build linux

package main

import (
	"os"
	"os/exec"
	"runtime"
	"syscall"
	"time"
)

// prepareProcessTree: nothing to do on Linux; the child gets its own process group.
func prepareProcessTree() error { return nil }

// startChild starts cmd in its own process group with Pdeathsig SIGKILL, then runs after() on the
// same locked OS thread. Pdeathsig fires when the thread that started the child exits, so the
// thread must stay alive (locked, inside after()) as long as the child runs.
func startChild(cmd *exec.Cmd, started chan<- error, after func()) {
	runtime.LockOSThread()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGKILL}
	if err := cmd.Start(); err != nil {
		started <- err
		return
	}
	started <- nil
	after()
}

// stopTree sends SIGTERM to the runtime's process group, then SIGKILL after 5 s.
func stopTree(p *runtimeProc) {
	pgid := p.cmd.Process.Pid
	_ = syscall.Kill(-pgid, syscall.SIGTERM)
	select {
	case <-p.exited:
	case <-time.After(5 * time.Second):
	}
	_ = syscall.Kill(-pgid, syscall.SIGKILL) // also children that ignored SIGTERM
	select {
	case <-p.exited:
	case <-time.After(2 * time.Second):
	}
}

func processAlive(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}

func stopSignals() []os.Signal {
	return []os.Signal{syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP}
}
