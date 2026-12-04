package main

// `dad-bridge canvas-call` (roadmap 0.8 milestone 21, architecture section 3.4m): one tool call of
// an app canvas. The window sends one JSON line with the tool ("<group>/<tool>" of the user's script
// tools, "canvas/<name>" of the canvas's own tools/ folder (milestone 25), or "web/web_search"), its arguments and the folders the runner needs; the helper runs the
// tool with milestone 17's contract (arguments on stdin, declared keys only, timeout, output cut)
// and answers {"event":"done","output":…}. No shell, no command line from data (CLAUDE.md rule 6).

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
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
	// CanvasDir is the app's canvas folder, for its own canvas/<name> tools (milestone 25).
	CanvasDir string `json:"canvasDir"`
	// ScriptSHA256 is the hash of the canvas tool's file as the user allowed it (GUI finding F7):
	// a different file is refused, so an open app never runs a script changed after the grant.
	ScriptSHA256 string `json:"scriptSha256"`
	// UVAsset lets the call download the pinned uv when no tool group made the window install it.
	UVAsset *pinnedAsset `json:"uvAsset"`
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
	var path string
	var raw []byte
	var err error
	if group == canvasToolGroup {
		// The canvas's own tool (milestone 25): <canvasDir>/tools/<name>.py.
		if !filepath.IsAbs(req.CanvasDir) {
			return "", errors.New("canvasDir must be the canvas's absolute folder")
		}
		path, raw, err = readCanvasTool(req.CanvasDir, name)
		if sum := sha256.Sum256(raw); err == nil && hex.EncodeToString(sum[:]) != req.ScriptSHA256 {
			err = fmt.Errorf("%s changed since the user allowed this app; open the app again to allow the new version", req.Tool)
		}
	} else {
		path = filepath.Join(req.ToolsDir, group, name+".py")
		if raw, err = os.ReadFile(path); err != nil {
			err = fmt.Errorf("there is no script tool %s (no file %s)", req.Tool, filepath.ToSlash(filepath.Join(group, name+".py")))
		}
	}
	if err != nil {
		return "", err
	}
	spec, err := parseToolScript(string(raw))
	if err != nil {
		return "", fmt.Errorf("the script tool %s is broken: %v", req.Tool, err)
	}
	r := toolRunner{UV: req.UV, EnvFile: req.EnvFile, CacheDir: req.UVCache, PythonDir: req.UVPython, Fetch: req.UVAsset}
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
