package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// jsonString quotes s as a JSON string (tests build config lines with it).
func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// readLine reads the first line of stdin.
func readLine(stdin io.Reader) (string, error) {
	line, err := bufio.NewReader(stdin).ReadString('\n')
	if err != nil && strings.TrimSpace(line) == "" {
		return "", fmt.Errorf("no config line on stdin: %v", err)
	}
	return line, nil
}

// readConfigLine reads one JSON line from stdin into v.
func readConfigLine(stdin io.Reader, v any) error {
	line, err := readLine(stdin)
	if err != nil {
		return err
	}
	return json.Unmarshal([]byte(line), v)
}

// checkOpenURL allows http and https addresses with a host, without whitespace or control
// characters, up to 2048 characters.
func checkOpenURL(raw string) error {
	if len(raw) > 2048 {
		return errors.New("the address is too long")
	}
	for _, r := range raw {
		if r <= ' ' || r == 0x7f {
			return errors.New("the address contains spaces or control characters")
		}
	}
	u, err := url.Parse(raw)
	if err != nil {
		return err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("only http and https addresses are opened, not %q", u.Scheme)
	}
	if u.Host == "" || u.Hostname() == "" {
		return errors.New("the address has no host")
	}
	return nil
}

// dadHome is DAD_HOME, or ~/.dad (the app's rule, architecture section 4).
func dadHome() (string, error) {
	if h := os.Getenv("DAD_HOME"); h != "" {
		return filepath.Abs(h)
	}
	u, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(u, ".dad"), nil
}

// sameDir compares folder paths (case-insensitive on Windows).
func sameDir(a, b string) bool {
	if isWindows() {
		return strings.EqualFold(a, b)
	}
	return a == b
}

// isAgentsDir: DAD_HOME/agents, or a folder's .dad/agents.
func isAgentsDir(dir, home string) bool {
	if sameDir(dir, filepath.Join(home, "agents")) {
		return true
	}
	return sameDir(filepath.Base(dir), "agents") && sameDir(filepath.Base(filepath.Dir(dir)), ".dad")
}

// isLogDir: a folder holding DAD's app log (the install folder) or a runtime log ("Open log folder").
func isLogDir(dir string) bool {
	for _, name := range []string{"dad.log", "runtime.log"} {
		if st, err := os.Stat(filepath.Join(dir, name)); err == nil && st.Mode().IsRegular() {
			return true
		}
	}
	return false
}

// checkOpenPath allows only agent files (.yaml/.yml) in DAD_HOME/agents or <folder>/.dad/agents,
// those two folders themselves ("Reveal folder"), and folders holding dad.log or runtime.log.
func checkOpenPath(p, home string) error {
	if !filepath.IsAbs(p) {
		return errors.New("the path must be absolute")
	}
	if filepath.Clean(p) != p {
		return errors.New("the path is not clean")
	}
	st, err := os.Stat(p)
	if err != nil {
		return fmt.Errorf("%s does not exist", p)
	}
	if st.IsDir() {
		if isAgentsDir(p, home) || isLogDir(p) {
			return nil
		}
		return fmt.Errorf("%s is not under an agents folder", p)
	}
	if !isAgentsDir(filepath.Dir(p), home) {
		return fmt.Errorf("%s is not under an agents folder", p)
	}
	ext := strings.ToLower(filepath.Ext(p))
	if ext != ".yaml" && ext != ".yml" || !st.Mode().IsRegular() {
		return fmt.Errorf("%s is not an agent file", p)
	}
	return nil
}

// openWithSystem opens p with the system's default program (open_unix.go, open_windows.go).
var openWithSystem = systemOpen

// runOpen implements `dad-bridge open`: one JSON line {"path": "..."} or {"url": "..."} on stdin.
// Neither travels on a command line, and no shell is involved.
func runOpen(stdin io.Reader, out *emitter) int {
	var req struct {
		Path string `json:"path"`
		URL  string `json:"url"`
	}
	if err := readConfigLine(stdin, &req); err != nil {
		return out.fail("open: %v", err)
	}
	if (req.Path == "") == (req.URL == "") {
		return out.fail("open: send either a path or a url")
	}
	if req.URL != "" {
		if err := checkOpenURL(req.URL); err != nil {
			return out.fail("open: %v", err)
		}
		if err := openWithSystem(req.URL); err != nil {
			return out.fail("open: %v", err)
		}
		out.emit(map[string]any{"event": "done"})
		return 0
	}
	home, err := dadHome()
	if err != nil {
		return out.fail("open: %v", err)
	}
	if err := checkOpenPath(req.Path, home); err != nil {
		return out.fail("open: %v", err)
	}
	if err := openWithSystem(req.Path); err != nil {
		return out.fail("open: %v", err)
	}
	out.emit(map[string]any{"event": "done"})
	return 0
}
