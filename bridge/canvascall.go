package main

// `dad-bridge canvas-call` (roadmap 0.8 milestone 21, architecture section 3.4m): one tool call of
// an app canvas. The window sends one JSON line with the tool ("<group>/<tool>" of the user's script
// tools, or "web/web_search"), its arguments and the folders the runner needs; the helper runs the
// tool with milestone 17's contract (arguments on stdin, declared keys only, timeout, output cut)
// and answers {"event":"done","output":…}. No shell, no command line from data (CLAUDE.md rule 6).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// canvasSearchTool is the one built-in tool an app canvas may list next to script tools.
const canvasSearchTool = "web/web_search"

type canvasCallReq struct {
	Tool      string          `json:"tool"`
	Args      json.RawMessage `json:"args"`
	Cwd       string          `json:"cwd"`
	ToolsDir  string          `json:"toolsDir"`
	UV        string          `json:"uv"`
	EnvFile   string          `json:"envFile"`
	UVCache   string          `json:"uvCache"`
	UVPython  string          `json:"uvPython"`
	SearchURL string          `json:"searchUrl"`
}

// canvasCall runs one call and returns the tool's output.
func canvasCall(req canvasCallReq, client *http.Client) (string, error) {
	args := req.Args
	if len(args) == 0 || string(args) == "null" {
		args = json.RawMessage(`{}`)
	}
	var obj map[string]any
	if err := json.Unmarshal(args, &obj); err != nil {
		return "", errors.New("the arguments must be a JSON object")
	}
	if req.Tool == canvasSearchTool {
		var a searchArgs
		if err := json.Unmarshal(args, &a); err != nil {
			return "", fmt.Errorf("bad arguments: %v", err)
		}
		if strings.TrimSpace(a.Query) == "" {
			return "", errors.New("web_search needs a query")
		}
		r, err := searxSearch(context.Background(), client, req.SearchURL, a)
		if err != nil {
			return "", err
		}
		if len(r.Results) > searchMaxResults {
			r.Results = r.Results[:searchMaxResults]
		}
		b, _ := json.Marshal(r)
		return string(b), nil
	}
	group, name, ok := strings.Cut(req.Tool, "/")
	if !ok || !groupNameRe.MatchString(group) || !toolNameRe.MatchString(name) {
		return "", fmt.Errorf("tool %q: write <group>/<tool> of a script tool, or %s", req.Tool, canvasSearchTool)
	}
	if !filepath.IsAbs(req.ToolsDir) || !filepath.IsAbs(req.Cwd) {
		return "", errors.New("toolsDir and cwd must be absolute folders")
	}
	path := filepath.Join(req.ToolsDir, group, name+".py")
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("there is no script tool %s (no file %s)", req.Tool, filepath.ToSlash(filepath.Join(group, name+".py")))
	}
	spec, err := parseToolScript(string(raw))
	if err != nil {
		return "", fmt.Errorf("the script tool %s is broken: %v", req.Tool, err)
	}
	r := toolRunner{UV: req.UV, EnvFile: req.EnvFile, CacheDir: req.UVCache, PythonDir: req.UVPython}
	return r.run(path, req.Cwd, spec, args)
}

func runCanvasCall(stdin io.Reader, out *emitter) int {
	var req canvasCallReq
	if err := readConfigLine(stdin, &req); err != nil {
		return out.fail("canvas-call: %v", err)
	}
	text, err := canvasCall(req, &http.Client{})
	if err != nil {
		return out.fail("%v", err)
	}
	out.emit(map[string]any{"event": "done", "output": text})
	return 0
}
