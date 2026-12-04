package main

// Canvas (roadmap 0.8 milestone 20): folders of Markdown documents with a main page CANVAS.md,
// global in DAD_HOME/canvas/<name>/ and per project in <folder>/.dad/canvas/<name>/.
//
// `dad-mcp canvas-tools` is a stdio MCP server for the agents: list_canvas and read_canvas_file
// are read-only (they run without asking); write_canvas_file and delete_canvas_file ask (rule 9).
// DAD_CANVAS_DIRS is a JSON object {"global": "...", "project": "..."}; "project" is empty while
// the folder's own agents are not allowed (the same trust as project agents).
//
// `dad-bridge canvas-read` serves the Canvas screen: one JSON line {"root","path","max"} on
// stdin, then {"event":"done","base64":"…","size":N}. Both refuse a path that leaves the canvas:
// "..", an absolute path, or any symbolic link below the layer folder.

import (
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	canvasMain      = "CANVAS.md"
	canvasMaxFile   = 1 << 20
	canvasMaxList   = 200
	canvasMaxRead   = 1 << 20
	canvasNameLimit = 64
)

var canvasNameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

func checkCanvasName(name string) error {
	if len(name) > canvasNameLimit || !canvasNameRe.MatchString(name) {
		return fmt.Errorf("canvas name %q must be lower-case letters, digits and dashes, starting with a letter or digit (at most %d characters)", name, canvasNameLimit)
	}
	return nil
}

// canvasRel checks a path inside a canvas and returns it with the system's separators.
func canvasRel(p string) (string, error) {
	if strings.TrimSpace(p) == "" {
		return "", errors.New("path must not be empty")
	}
	if strings.ContainsRune(p, 0) {
		return "", errors.New("path contains a NUL character")
	}
	s := strings.ReplaceAll(p, "\\", "/")
	if strings.HasPrefix(s, "/") || filepath.IsAbs(p) || filepath.VolumeName(p) != "" || (len(s) > 1 && s[1] == ':') {
		return "", fmt.Errorf("path %q must be relative to the canvas folder", p)
	}
	parts := []string{}
	for _, seg := range strings.Split(s, "/") {
		switch seg {
		case "", ".":
			continue
		case "..":
			return "", fmt.Errorf("path %q leaves the canvas folder", p)
		}
		parts = append(parts, seg)
	}
	if len(parts) == 0 {
		return "", errors.New("path must name a file")
	}
	return filepath.Join(parts...), nil
}

// noLinks refuses a symbolic link at any existing component of rel below base (base itself is
// trusted: it is the layer folder DAD chose).
func noLinks(base, rel string) error {
	cur := base
	for _, seg := range strings.Split(rel, string(filepath.Separator)) {
		cur = filepath.Join(cur, seg)
		fi, err := os.Lstat(cur)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			return errors.New("the path goes through a symbolic link, which canvas does not follow")
		}
	}
	return nil
}

// writeAtomic writes through a temporary file in the same folder and a rename.
func writeAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".canvas-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	if _, err := f.Write(data); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

// canvasFront reads title, description and kind from CANVAS.md's frontmatter (other keys are
// left alone: this server never rewrites a file it did not get from the model).
func canvasFront(text string) (title, desc, kind string) {
	text = strings.TrimPrefix(text, "\ufeff")
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	if len(lines) == 0 || strings.TrimSpace(lines[0]) != "---" {
		return "", "", "document"
	}
	kind = "document"
	for _, l := range lines[1:] {
		if strings.TrimSpace(l) == "---" {
			break
		}
		k, v, ok := strings.Cut(l, ":")
		if !ok {
			continue
		}
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		switch strings.TrimSpace(k) {
		case "title":
			title = v
		case "description":
			desc = v
		case "kind":
			if v == "app" {
				kind = "app"
			}
		}
	}
	return
}

type canvasTools struct {
	Global  string `json:"global"`
	Project string `json:"project"`
	// ToolsDir is DAD_TOOLS_DIR: the guide lists the script tools an app may use.
	ToolsDir string `json:"-"`
	// Runner and Cwd run a canvas's own tools for check_canvas (milestone 25), from the builder's
	// configuration (DAD_BUILDER_CONFIG); nil when it is missing.
	Runner *toolRunner `json:"-"`
	Cwd    string      `json:"-"`
}

// guide is app_canvas_guide's answer: the generated guide and the script tools that exist now.
func (c *canvasTools) guide(json.RawMessage) (string, error) {
	var b strings.Builder
	b.WriteString(canvasAppGuide)
	// GUI finding F5 (milestone 25): say which layer works now, so no write card is spent on one that is off.
	if c.Project == "" {
		b.WriteString("\n## Layer\n\nUse layer `global`: this folder's canvas is off (the user has not allowed the folder's own agents).\n")
	} else {
		b.WriteString("\n## Layer\n\nUse layer `project` for an app about this folder's work, else `global`.\n")
	}
	b.WriteString("\n## Tools an app can use now\n\n- web/web_search: search the web through the user's SearXNG\n")
	entries, _ := os.ReadDir(c.ToolsDir)
	for _, e := range entries {
		if !e.IsDir() || !groupNameRe.MatchString(e.Name()) || e.Name() == canvasToolGroup || c.ToolsDir == "" {
			continue
		}
		for _, t := range groupTools(filepath.Join(c.ToolsDir, e.Name())) {
			if t.Err == nil {
				fmt.Fprintf(&b, "- %s/%s: %s\n", e.Name(), t.Name, oneLine(t.Spec.Description, 200))
			}
		}
	}
	return b.String(), nil
}

func (c *canvasTools) layerDir(layer string) (string, error) {
	switch layer {
	case "global":
		if c.Global == "" {
			return "", errors.New("the global canvas folder is not set")
		}
		return c.Global, nil
	case "project":
		if c.Project == "" {
			return "", errors.New("this folder's canvas is off: it follows the folder's own agents, which the user has not allowed (Agents screen); use layer global")
		}
		return c.Project, nil
	}
	return "", errors.New("layer must be global or project")
}

// find returns the layer of an existing canvas; with layer "" it looks in project, then global.
func (c *canvasTools) find(name, layer string) (string, string, error) {
	if err := checkCanvasName(name); err != nil {
		return "", "", err
	}
	if layer != "" {
		dir, err := c.layerDir(layer)
		if err != nil {
			return "", "", err
		}
		return layer, dir, nil
	}
	found := []string{}
	for _, l := range []string{"project", "global"} {
		if dir, err := c.layerDir(l); err == nil {
			if fi, err := os.Lstat(filepath.Join(dir, name)); err == nil && fi.IsDir() {
				found = append(found, l)
			}
		}
	}
	switch len(found) {
	case 0:
		return "", "", fmt.Errorf("no canvas named %q; list_canvas shows every canvas", name)
	case 2:
		return "", "", fmt.Errorf("both layers have a canvas named %q: give layer project or global", name)
	}
	dir, _ := c.layerDir(found[0])
	return found[0], dir, nil
}

// canvasAppGuide is generated from DAD's OpenUI registry (npm run gen:openui; milestone 21).
//
//go:embed canvasapp.md
var canvasAppGuide string

func (c *canvasTools) tools() []mcpTool {
	layer := map[string][2]string{"layer": {"string", "global or project; optional when only one layer has the canvas"}}
	with := func(m map[string][2]string, more map[string][2]string) map[string][2]string {
		out := map[string][2]string{}
		for k, v := range m {
			out[k] = v
		}
		for k, v := range more {
			out[k] = v
		}
		return out
	}
	return []mcpTool{
		{Name: "list_canvas", ReadOnly: true, Description: "List every canvas of the user (global and this folder's) with title, description and files.", Schema: schema(nil), Call: c.list},
		{Name: "read_canvas_file", ReadOnly: true, Description: "Read a text file of a canvas, for example CANVAS.md (the main page).", Schema: schema(with(layer, map[string][2]string{
			"canvas": {"string", "canvas name"}, "path": {"string", "file path inside the canvas, such as CANVAS.md or docs/setup.md"},
		}), "canvas", "path"), Call: c.read},
		{Name: "write_canvas_file", Description: "Create or replace a text file of a canvas; creates the canvas when missing. CANVAS.md is the main page and may start with --- frontmatter (title, description). Link the canvas's documents to each other with relative Markdown links such as [Setup](setup.md). For an app canvas (kind: app, app.openui) read app_canvas_guide first. The user approves each write.", Schema: schema(map[string][2]string{
			"canvas": {"string", "canvas name: lower-case letters, digits and dashes"}, "layer": {"string", "global (every folder) or project (this folder only)"},
			"path": {"string", "file path inside the canvas"}, "text": {"string", "the complete file (at most 1 MB)"},
		}, "canvas", "layer", "path", "text"), Call: c.write},
		{Name: "delete_canvas_file", Description: "Delete one file of a canvas. The user approves it.", Schema: schema(with(layer, map[string][2]string{
			"canvas": {"string", "canvas name"}, "path": {"string", "file path inside the canvas"},
		}), "canvas", "path"), Call: c.delete},
		{Name: "check_canvas", Description: "Check an app canvas: runs its own Query tools (canvas/<name>) once and answers ok with their real output, or a numbered list of exact problems to fix (missing files, unknown tools, a failing script, a key the app reads that the script does not print, an undefined name). Run it after every change until it says ok.", Schema: schema(with(layer, map[string][2]string{
			"canvas": {"string", "canvas name"},
		}), "canvas"), Call: c.check},
		{Name: "app_canvas_guide", ReadOnly: true, Description: "How to build an app canvas: a small app (kind: app, app.openui) that shows and changes data through the user's script tools. Read it before writing one; it also lists the tools an app can use.", Schema: schema(nil), Call: c.guide},
	}
}

func canvasFiles(dir string) []string {
	files := []string{}
	_ = filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil || len(files) >= canvasMaxList {
			return filepath.SkipDir
		}
		if d.Type()&os.ModeSymlink != 0 || strings.HasPrefix(d.Name(), ".canvas-") {
			return nil
		}
		if !d.IsDir() {
			rel, _ := filepath.Rel(dir, p)
			files = append(files, filepath.ToSlash(rel))
		}
		return nil
	})
	sort.Strings(files)
	return files
}

func (c *canvasTools) list(json.RawMessage) (string, error) {
	var b strings.Builder
	for _, l := range []string{"project", "global"} {
		dir, err := c.layerDir(l)
		if err != nil {
			if l == "project" {
				b.WriteString("This folder's canvas is off (the user has not allowed the folder's own agents); use layer global.\n")
			}
			continue
		}
		entries, _ := os.ReadDir(dir)
		for _, e := range entries {
			if !e.IsDir() || checkCanvasName(e.Name()) != nil {
				continue
			}
			cdir := filepath.Join(dir, e.Name())
			title, desc, kind := "", "", "document"
			if text, err := os.ReadFile(filepath.Join(cdir, canvasMain)); err == nil {
				title, desc, kind = canvasFront(string(text))
			}
			fmt.Fprintf(&b, "- %s (%s, %s)%s%s\n  files: %s\n", e.Name(), l, kind, prefixed(": ", title), prefixed(" — ", desc), strings.Join(canvasFiles(cdir), ", "))
		}
	}
	if !strings.Contains(b.String(), "- ") {
		b.WriteString("No canvas yet.\n")
	}
	return b.String(), nil
}

type canvasArgs struct {
	Canvas string  `json:"canvas"`
	Layer  string  `json:"layer"`
	Path   string  `json:"path"`
	Text   *string `json:"text"`
}

// decodeCanvasArgs refuses unknown keys: a model that sends `content` instead of `text` gets told
// so instead of writing an empty file. Null values count as missing.
func decodeCanvasArgs(raw json.RawMessage, a *canvasArgs) error {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return fmt.Errorf("invalid arguments: %v", err)
	}
	for k, v := range m {
		switch k {
		case "canvas", "layer", "path", "text":
			if string(v) == "null" {
				delete(m, k)
			}
		default:
			return fmt.Errorf("unknown argument %q: use canvas, layer, path and text", k)
		}
	}
	b, _ := json.Marshal(m)
	return decodeArgs(b, a)
}

// target resolves canvas, layer and path to a file path, refusing links and escapes.
func (c *canvasTools) target(a canvasArgs, mustExist bool) (string, string, string, error) {
	var layer, dir string
	var err error
	if mustExist {
		layer, dir, err = c.find(a.Canvas, a.Layer)
	} else {
		if err = checkCanvasName(a.Canvas); err == nil {
			layer = a.Layer
			dir, err = c.layerDir(a.Layer)
		}
	}
	if err != nil {
		return "", "", "", err
	}
	rel, err := canvasRel(a.Path)
	if err != nil {
		return "", "", "", err
	}
	full := filepath.Join(a.Canvas, rel)
	if err := noLinks(dir, full); err != nil {
		return "", "", "", err
	}
	return filepath.Join(dir, full), layer, filepath.ToSlash(rel), nil
}

func (c *canvasTools) read(raw json.RawMessage) (string, error) {
	var a canvasArgs
	if err := decodeCanvasArgs(raw, &a); err != nil {
		return "", err
	}
	p, _, _, err := c.target(a, true)
	if err != nil {
		return "", err
	}
	f, err := os.Open(p)
	if err != nil {
		return "", fmt.Errorf("cannot read %s: %v", a.Path, shortPathErr(err))
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, canvasMaxRead+1))
	if err != nil {
		return "", err
	}
	if len(data) > canvasMaxRead {
		return "", fmt.Errorf("%s is larger than 1 MB", a.Path)
	}
	if !utf8.Valid(data) {
		return "", fmt.Errorf("%s is not a text file", a.Path)
	}
	return string(data), nil
}

func (c *canvasTools) write(raw json.RawMessage) (string, error) {
	var a canvasArgs
	if err := decodeCanvasArgs(raw, &a); err != nil {
		return "", err
	}
	if a.Text == nil {
		return "", errors.New("text is missing: pass the whole file as text")
	}
	if len(*a.Text) > canvasMaxFile {
		return "", errors.New("text is larger than 1 MB")
	}
	p, layer, rel, err := c.target(a, false)
	if err != nil {
		return "", err
	}
	if fi, err := os.Stat(p); err == nil && fi.IsDir() {
		return "", fmt.Errorf("%s is a folder", a.Path)
	}
	if rel == canvasMain {
		// Milestone 25: refuse a tools list that names a tool DAD does not have.
		tools, _ := canvasToolList(*a.Text)
		for _, t := range tools {
			if msg := c.toolProblem(t, ""); msg != "" {
				return "", fmt.Errorf("not written: %s", msg)
			}
		}
	}
	if err := writeAtomic(p, []byte(*a.Text)); err != nil {
		return "", fmt.Errorf("cannot write %s: %v", a.Path, shortPathErr(err))
	}
	return fmt.Sprintf("Wrote %s/%s/%s (%d bytes). Link the canvas in your reply as [title](canvas:%s/%s).", layer, a.Canvas, rel, len(*a.Text), layer, a.Canvas), nil
}

func (c *canvasTools) delete(raw json.RawMessage) (string, error) {
	var a canvasArgs
	if err := decodeCanvasArgs(raw, &a); err != nil {
		return "", err
	}
	p, layer, rel, err := c.target(a, true)
	if err != nil {
		return "", err
	}
	fi, err := os.Lstat(p)
	if err != nil {
		return "", fmt.Errorf("no file %s in canvas %s", a.Path, a.Canvas)
	}
	if fi.IsDir() {
		return "", fmt.Errorf("%s is a folder: delete its files one by one", a.Path)
	}
	if err := os.Remove(p); err != nil {
		return "", fmt.Errorf("cannot delete %s: %v", a.Path, shortPathErr(err))
	}
	return fmt.Sprintf("Deleted %s/%s/%s.", layer, a.Canvas, rel), nil
}

func shortPathErr(err error) string {
	var pe *os.PathError
	if errors.As(err, &pe) {
		return pe.Err.Error()
	}
	return err.Error()
}

func runCanvasTools(stdin io.Reader, stdout io.Writer) int {
	c := &canvasTools{}
	if raw := os.Getenv("DAD_CANVAS_DIRS"); raw != "" {
		_ = json.Unmarshal([]byte(raw), c)
	}
	if d := os.Getenv("DAD_TOOLS_DIR"); filepath.IsAbs(d) {
		c.ToolsDir = d
	}
	if b, err := loadBuilder(os.Getenv("DAD_BUILDER_CONFIG")); err == nil {
		c.Runner = &toolRunner{UV: b.cfg.UV, EnvFile: b.cfg.Engine.EnvFile, CacheDir: filepath.Join(b.cfg.Home, "engine", "uv-cache"), PythonDir: filepath.Join(b.cfg.Home, "engine", "uv-python"), Fetch: b.cfg.UVAsset}
		c.Cwd = b.cfg.Folder
	}
	s := &mcpServer{name: "dad-canvas-tools", w: stdout, tools: c.tools}
	s.serve(stdin)
	return 0
}

// runCanvasRead implements `dad-bridge canvas-read` for the Canvas screen.
func runCanvasRead(stdin io.Reader, out *emitter) int {
	var req struct {
		Root string `json:"root"`
		Path string `json:"path"`
		Max  int64  `json:"max"`
	}
	if err := readConfigLine(stdin, &req); err != nil {
		return out.fail("canvas-read: %v", err)
	}
	if req.Root == "" || !filepath.IsAbs(req.Root) {
		return out.fail("canvas-read: root must be an absolute folder")
	}
	rel, err := canvasRel(req.Path)
	if err != nil {
		return out.fail("%v", err)
	}
	// The root is a canvas folder: its layer folder is trusted, the canvas folder itself is not.
	base, name := filepath.Dir(req.Root), filepath.Base(req.Root)
	if err := noLinks(base, filepath.Join(name, rel)); err != nil {
		return out.fail("%v", err)
	}
	if req.Max <= 0 {
		req.Max = canvasMaxRead
	}
	f, err := os.Open(filepath.Join(req.Root, rel))
	if err != nil {
		return out.fail("cannot read %s: %v", filepath.ToSlash(rel), shortPathErr(err))
	}
	defer f.Close()
	if fi, err := f.Stat(); err == nil && fi.IsDir() {
		return out.fail("%s is a folder", filepath.ToSlash(rel))
	}
	data, err := io.ReadAll(io.LimitReader(f, req.Max+1))
	if err != nil {
		return out.fail("cannot read %s: %v", filepath.ToSlash(rel), err)
	}
	if int64(len(data)) > req.Max {
		return out.fail("%s is larger than %d bytes", filepath.ToSlash(rel), req.Max)
	}
	out.emit(map[string]any{"event": "done", "base64": base64.StdEncoding.EncodeToString(data), "size": len(data)})
	return 0
}
