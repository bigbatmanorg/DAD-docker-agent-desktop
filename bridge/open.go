package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// jsonString quotes s as a JSON string (tests build config lines with it).
func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// readConfigLine reads one JSON line from stdin into v.
func readConfigLine(stdin io.Reader, v any) error {
	line, err := bufio.NewReader(stdin).ReadString('\n')
	if err != nil && strings.TrimSpace(line) == "" {
		return fmt.Errorf("no config line on stdin: %v", err)
	}
	return json.Unmarshal([]byte(line), v)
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

// checkOpenPath allows only agent files (.yaml/.yml) in DAD_HOME/agents or <folder>/.dad/agents,
// and those two folders themselves ("Reveal folder").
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
		if isAgentsDir(p, home) {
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

// runOpen implements `dad-bridge open`: one JSON line {"path": "..."} on stdin. The path never
// travels on a command line, and no shell is involved.
func runOpen(stdin io.Reader, out *emitter) int {
	var req struct {
		Path string `json:"path"`
	}
	if err := readConfigLine(stdin, &req); err != nil {
		return out.fail("open: %v", err)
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
