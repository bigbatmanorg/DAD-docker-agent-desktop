package main

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// serveConfig is the one JSON line `dad-bridge serve` reads from stdin.
type serveConfig struct {
	Runtime       string            `json:"runtime"`
	AgentsDir     string            `json:"agentsDir"`
	WorkingDir    string            `json:"workingDir"`
	SessionDB     string            `json:"sessionDb"`
	ConfigDir     string            `json:"configDir"`
	DataDir       string            `json:"dataDir"`
	CacheDir      string            `json:"cacheDir"`
	EnvFile       string            `json:"envFile"`
	Env           map[string]string `json:"env"`
	AllowedOrigin string            `json:"allowedOrigin"`
	LogFile       string            `json:"logFile"`
	HostPid       int               `json:"hostPid"`
}

const (
	startupLimit   = 30 * time.Second
	maxRuntimeLog  = 5 * 1024 * 1024
	hostCheckEvery = 2 * time.Second
)

func isWindows() bool { return runtime.GOOS == "windows" }

func (c *serveConfig) validate() error {
	paths := map[string]string{
		"runtime": c.Runtime, "agentsDir": c.AgentsDir, "workingDir": c.WorkingDir, "sessionDb": c.SessionDB,
		"configDir": c.ConfigDir, "dataDir": c.DataDir, "cacheDir": c.CacheDir, "logFile": c.LogFile,
	}
	for name, p := range paths {
		if p == "" || !filepath.IsAbs(p) {
			return fmt.Errorf("config: %s must be an absolute path", name)
		}
	}
	if c.EnvFile != "" && !filepath.IsAbs(c.EnvFile) {
		return errors.New("config: envFile must be an absolute path or empty")
	}
	if c.AllowedOrigin == "" {
		return errors.New("config: allowedOrigin is required")
	}
	return nil
}

func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// runtimeArgs is the docker-agent command line (architecture section 3.1 step 2).
func runtimeArgs(c *serveConfig, token string) []string {
	args := []string{"serve", "api", c.AgentsDir,
		"--listen", "127.0.0.1:0",
		"--auth-token", token,
		"--working-dir", c.WorkingDir,
		"--session-db", c.SessionDB,
		"--config-dir", c.ConfigDir,
		"--data-dir", c.DataDir,
		"--cache-dir", c.CacheDir,
	}
	if c.EnvFile != "" {
		args = append(args, "--env-from-file", c.EnvFile)
	}
	return args
}

// runtimeEnv: own environment + config env + telemetry off, minus DOCKER_AGENT_AUTO_UPDATE.
func runtimeEnv(base []string, extra map[string]string) []string {
	set := map[string]string{}
	for k, v := range extra {
		set[k] = v
	}
	set["TELEMETRY_ENABLED"] = "false"
	set["DOCKER_AGENT_HIDE_TELEMETRY_BANNER"] = "1"
	norm := func(k string) string {
		if isWindows() {
			return strings.ToUpper(k)
		}
		return k
	}
	drop := map[string]bool{norm("DOCKER_AGENT_AUTO_UPDATE"): true}
	for k := range set {
		drop[norm(k)] = true
	}
	var env []string
	for _, kv := range base {
		k, _, _ := strings.Cut(kv, "=") // k is "" for Windows' hidden "=C:=C:\..." entries: keep them
		if k != "" && drop[norm(k)] {
			continue
		}
		env = append(env, kv)
	}
	for k, v := range set {
		env = append(env, k+"="+v)
	}
	return env
}

// lockedWriter serialises writes from the stdout scanner and the stderr copier.
type lockedWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (l *lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.w.Write(p)
}

func openRuntimeLog(path string) (*os.File, error) {
	if st, err := os.Stat(path); err == nil && st.Size() > maxRuntimeLog {
		_ = os.Truncate(path, 0)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	return os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
}

// runtimeProc is a started docker-agent.
type runtimeProc struct {
	cmd    *exec.Cmd
	addr   chan string   // receives the address from "Listening on <addr>"
	exited chan struct{} // closed when the process has exited
	code   int
}

func startRuntime(c *serveConfig, token string, logw io.Writer) (*runtimeProc, error) {
	cmd := exec.Command(c.Runtime, runtimeArgs(c, token)...)
	cmd.Env = runtimeEnv(os.Environ(), c.Env)
	cmd.Dir = c.WorkingDir
	cmd.Stderr = logw
	cmd.Stdin = nil
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	p := &runtimeProc{cmd: cmd, addr: make(chan string, 1), exited: make(chan struct{})}
	started := make(chan error, 1)
	// startChild runs fn on a goroutine locked to its OS thread for the life of the child
	// (Linux: Pdeathsig belongs to the thread that started the child).
	go startChild(cmd, started, func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 64*1024), 1024*1024)
		sent := false
		for sc.Scan() {
			line := sc.Text()
			_, _ = io.WriteString(logw, line+"\n")
			if !sent {
				if rest, ok := strings.CutPrefix(strings.TrimSpace(line), "Listening on "); ok {
					p.addr <- strings.TrimSpace(rest)
					sent = true
				}
			}
		}
		_, _ = io.Copy(logw, stdout)
		err := cmd.Wait()
		p.code = 0
		if cmd.ProcessState != nil {
			p.code = cmd.ProcessState.ExitCode()
		} else if err != nil {
			p.code = -1
		}
		close(p.exited)
	})
	if err := <-started; err != nil {
		return nil, err
	}
	return p, nil
}

func (p *runtimeProc) pid() int { return p.cmd.Process.Pid }

// waitReady waits for "Listening on" and then for GET /health to answer 200.
func (p *runtimeProc) waitReady(deadline time.Time) (string, error) {
	var addr string
	select {
	case addr = <-p.addr:
	case <-p.exited:
		return "", fmt.Errorf("docker-agent exited during startup with code %d (see runtime.log)", p.code)
	case <-time.After(time.Until(deadline)):
		return "", errors.New("docker-agent did not start listening within 30 s (see runtime.log)")
	}
	client := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{Proxy: nil}}
	for {
		resp, err := client.Get("http://" + addr + "/health")
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return addr, nil
			}
		}
		select {
		case <-p.exited:
			return "", fmt.Errorf("docker-agent exited during startup with code %d (see runtime.log)", p.code)
		case <-time.After(100 * time.Millisecond):
		}
		if time.Now().After(deadline) {
			return "", errors.New("docker-agent did not become healthy within 30 s (see runtime.log)")
		}
	}
}

// runServe implements `dad-bridge serve`.
func runServe(stdin io.Reader, out *emitter) int {
	br := bufio.NewReader(stdin)
	line, err := br.ReadString('\n')
	if err != nil && strings.TrimSpace(line) == "" {
		return out.fail("serve: no config line on stdin: %v", err)
	}
	var cfg serveConfig
	if err := json.Unmarshal([]byte(line), &cfg); err != nil {
		return out.fail("serve: invalid config line: %v", err)
	}
	if err := cfg.validate(); err != nil {
		return out.fail("serve: %v", err)
	}
	if err := prepareProcessTree(); err != nil {
		return out.fail("serve: %v", err)
	}
	runtimeToken, err := randomToken()
	if err != nil {
		return out.fail("serve: %v", err)
	}
	bridgeToken, err := randomToken()
	if err != nil {
		return out.fail("serve: %v", err)
	}

	logFile, err := openRuntimeLog(cfg.LogFile)
	if err != nil {
		return out.fail("serve: opening runtime log: %v", err)
	}
	defer logFile.Close()
	logw := &lockedWriter{w: logFile}

	// Stop signals are watched from the start so a SIGINT during startup also cleans up.
	sigs := make(chan os.Signal, 1)
	signal.Notify(sigs, stopSignals()...)

	rt, err := startRuntime(&cfg, runtimeToken, logw)
	if err != nil {
		return out.fail("serve: starting docker-agent: %v", err)
	}
	type readyResult struct {
		addr string
		err  error
	}
	readyCh := make(chan readyResult, 1)
	go func() {
		a, e := rt.waitReady(time.Now().Add(startupLimit))
		readyCh <- readyResult{a, e}
	}()
	var addr string
	select {
	case r := <-readyCh:
		if r.err != nil {
			stopTree(rt)
			return out.fail("serve: %v", r.err)
		}
		addr = r.addr
	case s := <-sigs:
		stopTree(rt)
		return out.fail("serve: stopped by %v during startup", s)
	}

	target, err := url.Parse("http://" + addr)
	if err != nil {
		stopTree(rt)
		return out.fail("serve: bad runtime address %q", addr)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		stopTree(rt)
		return out.fail("serve: listen: %v", err)
	}
	srv := &http.Server{
		Handler:           newProxy(target, runtimeToken, bridgeToken, cfg.AllowedOrigin),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() { _ = srv.Serve(ln) }()

	out.emit(map[string]any{
		"event":      "ready",
		"port":       ln.Addr().(*net.TCPAddr).Port,
		"token":      bridgeToken,
		"pid":        os.Getpid(),
		"runtimePid": rt.pid(),
	})

	stdinEOF := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.Discard, br) // stdin is the lifeline: EOF means stop
		close(stdinEOF)
	}()
	hostGone := make(chan struct{})
	if cfg.HostPid > 0 {
		go func() {
			for {
				time.Sleep(hostCheckEvery)
				if !processAlive(cfg.HostPid) {
					close(hostGone)
					return
				}
			}
		}()
	}

	code := 0
	select {
	case <-stdinEOF:
	case <-hostGone:
	case <-sigs:
	case <-rt.exited:
		out.emit(map[string]any{"event": "runtime-exit", "code": rt.code})
		code = 1
	}
	_ = srv.Close()
	stopTree(rt)
	return code
}
