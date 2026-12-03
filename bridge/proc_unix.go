//go:build linux

package main

import (
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// prepareProcessTree makes the helper a child subreaper: a process started by docker-agent's
// shell tool whose parent exits (a background job) is re-parented to the helper instead of init,
// so stopTree still finds it.
func prepareProcessTree() error {
	return unix.Prctl(unix.PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)
}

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

// ignoreBrokenPipe keeps a write to a closed stdout (the app is gone) from killing the helper
// before it has stopped docker-agent. signal.Notify, not signal.Ignore: an ignored signal would
// stay ignored in docker-agent and the shell commands it starts.
func ignoreBrokenPipe() {
	signal.Notify(make(chan os.Signal, 1), syscall.SIGPIPE)
}

// procInfo is the parent pid, state and start time (clock ticks after boot, field 22) of one
// process, read from /proc/<pid>/stat.
type procInfo struct {
	ppid  int
	state byte
	start uint64
}

func readProc(pid int) (procInfo, bool) {
	b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return procInfo{}, false
	}
	s := string(b)
	i := strings.LastIndexByte(s, ')') // the command name may contain spaces and ')'
	if i < 0 || i+4 >= len(s) {
		return procInfo{}, false
	}
	f := strings.Fields(s[i+2:]) // f[0] is field 3 (state)
	if len(f) < 2 {
		return procInfo{}, false
	}
	ppid, _ := strconv.Atoi(f[1])
	var start uint64
	if len(f) > 19 {
		start, _ = strconv.ParseUint(f[19], 10, 64)
	}
	return procInfo{ppid: ppid, state: f[0][0], start: start}, true
}

// descendants returns every process below root (not root itself), found by following parent pids.
func descendants(root int) []int {
	entries, _ := filepath.Glob("/proc/[0-9]*")
	children := map[int][]int{}
	for _, e := range entries {
		pid, err := strconv.Atoi(filepath.Base(e))
		if err != nil {
			continue
		}
		if info, ok := readProc(pid); ok {
			children[info.ppid] = append(children[info.ppid], pid)
		}
	}
	var out []int
	queue := []int{root}
	for len(queue) > 0 {
		p := queue[0]
		queue = queue[1:]
		for _, c := range children[p] {
			out = append(out, c)
			queue = append(queue, c)
		}
	}
	return out
}

// gone: the process no longer exists or is a zombie.
func gone(pid int) bool {
	info, ok := readProc(pid)
	return !ok || info.state == 'Z'
}

// reapOrphans collects exited processes that were re-parented to the helper. docker-agent itself
// (keep) is left to exec.Cmd.Wait.
func reapOrphans(keep int) {
	self := os.Getpid()
	for _, pid := range descendants(self) {
		if pid == keep {
			continue
		}
		if info, ok := readProc(pid); ok && info.state == 'Z' && info.ppid == self {
			var ws unix.WaitStatus
			_, _ = unix.Wait4(pid, &ws, unix.WNOHANG, nil)
		}
	}
}

// stopTree ends docker-agent and everything below the helper: shell commands and background jobs
// run in their own process groups, so signalling docker-agent's group is not enough. SIGTERM to
// all, up to 5 s for them to exit, then SIGKILL to everything still there.
func stopTree(p *runtimeProc) {
	self := os.Getpid()
	pids := descendants(self)
	// Start times as collected: a pid that ends during the grace period may be reused (review B8).
	starts := map[int]uint64{}
	for _, pid := range pids {
		if info, ok := readProc(pid); ok {
			starts[pid] = info.start
		}
	}
	_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGTERM)
	for _, pid := range pids {
		_ = syscall.Kill(pid, syscall.SIGTERM)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		reapOrphans(p.cmd.Process.Pid)
		alive := false
		for _, pid := range pids {
			if !gone(pid) {
				alive = true
				break
			}
		}
		if !alive {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	// Processes started during the grace period are collected again; they are still below the
	// helper now, so their start time is read now.
	for _, pid := range descendants(self) {
		if _, ok := starts[pid]; !ok {
			if info, ok := readProc(pid); ok {
				starts[pid] = info.start
			}
		}
	}
	for pid, start := range starts {
		killSame(pid, start, syscall.SIGKILL)
	}
	_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGKILL)
	select {
	case <-p.exited:
	case <-time.After(2 * time.Second):
	}
	reapOrphans(p.cmd.Process.Pid)
}

// killSame signals pid only if it is still the process that was collected (same start time).
func killSame(pid int, start uint64, sig syscall.Signal) bool {
	info, ok := readProc(pid)
	if !ok || info.start != start {
		return false
	}
	return syscall.Kill(pid, sig) == nil
}

func processAlive(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}

func stopSignals() []os.Signal {
	return []os.Signal{syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP}
}

// hideWindow: nothing to do on Linux.
func hideWindow(cmd *exec.Cmd) {}
