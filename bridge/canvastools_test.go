package main

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func canvasFixture(t *testing.T, project bool) *canvasTools {
	t.Helper()
	root := t.TempDir()
	c := &canvasTools{Global: filepath.Join(root, "home", "canvas")}
	if project {
		c.Project = filepath.Join(root, "proj with space", ".dad", "canvas")
	}
	return c
}

func ccall(t *testing.T, f func(json.RawMessage) (string, error), args map[string]any) (string, error) {
	t.Helper()
	b, _ := json.Marshal(args)
	return f(b)
}

func TestCanvasWriteReadListDelete(t *testing.T) {
	c := canvasFixture(t, true)
	main := "---\ntitle: Onboarding\ndescription: How to start\nowner: me\n---\n# Welcome\n\nSee [setup](docs/setup.md).\r\n"
	out, err := ccall(t, c.write, map[string]any{"canvas": "onboarding", "layer": "project", "path": "CANVAS.md", "text": main})
	if err != nil || !strings.Contains(out, "Wrote project/onboarding/CANVAS.md") || !strings.Contains(out, "canvas:project/onboarding") {
		t.Fatalf("write: %q %v", out, err)
	}
	if _, err := ccall(t, c.write, map[string]any{"canvas": "onboarding", "layer": "project", "path": "docs\\setup.md", "text": "# Setup"}); err != nil {
		t.Fatal(err)
	}
	got, err := ccall(t, c.read, map[string]any{"canvas": "onboarding", "path": "CANVAS.md"})
	if err != nil || got != main {
		t.Fatalf("read: %q %v", got, err)
	}
	list, _ := ccall(t, c.list, nil)
	if !strings.Contains(list, "- onboarding (project, document): Onboarding — How to start") || !strings.Contains(list, "files: CANVAS.md, docs/setup.md") {
		t.Fatalf("list:\n%s", list)
	}
	// No temporary files are left behind.
	entries, _ := os.ReadDir(filepath.Join(c.Project, "onboarding"))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".canvas-") {
			t.Fatalf("temporary file left: %s", e.Name())
		}
	}
	out, err = ccall(t, c.delete, map[string]any{"canvas": "onboarding", "path": "docs/setup.md"})
	if err != nil || out != "Deleted project/onboarding/docs/setup.md." {
		t.Fatalf("delete: %q %v", out, err)
	}
	if _, err := os.Stat(filepath.Join(c.Project, "onboarding", "docs", "setup.md")); !os.IsNotExist(err) {
		t.Fatal("file still there")
	}
}

func TestCanvasRefusals(t *testing.T) {
	c := canvasFixture(t, true)
	if _, err := ccall(t, c.write, map[string]any{"canvas": "a", "layer": "global", "path": "CANVAS.md", "text": "x"}); err != nil {
		t.Fatal(err)
	}
	if _, err := ccall(t, c.write, map[string]any{"canvas": "b", "layer": "global", "path": "CANVAS.md", "text": "secret"}); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		f    func(json.RawMessage) (string, error)
		args map[string]any
		want string
	}{
		{"dotdot", c.read, map[string]any{"canvas": "a", "path": "../b/CANVAS.md"}, "leaves the canvas"},
		{"dotdot write", c.write, map[string]any{"canvas": "a", "layer": "global", "path": "x/../../b/CANVAS.md", "text": "y"}, "leaves the canvas"},
		{"absolute", c.read, map[string]any{"canvas": "a", "path": "/etc/passwd"}, "must be relative"},
		{"drive", c.read, map[string]any{"canvas": "a", "path": "C:\\Windows\\win.ini"}, "must be relative"},
		{"name", c.write, map[string]any{"canvas": "../a", "layer": "global", "path": "CANVAS.md", "text": "y"}, "lower-case letters"},
		{"upper", c.write, map[string]any{"canvas": "Notes", "layer": "global", "path": "CANVAS.md", "text": "y"}, "lower-case letters"},
		{"layer", c.write, map[string]any{"canvas": "a", "layer": "system", "path": "CANVAS.md", "text": "y"}, "layer must be"},
		{"missing", c.read, map[string]any{"canvas": "zzz", "path": "CANVAS.md"}, "no canvas named"},
		{"size", c.write, map[string]any{"canvas": "a", "layer": "global", "path": "big.md", "text": strings.Repeat("x", canvasMaxFile+1)}, "larger than 1 MB"},
		{"empty path", c.write, map[string]any{"canvas": "a", "layer": "global", "path": " ", "text": "y"}, "must not be empty"},
		{"folder", c.delete, map[string]any{"canvas": "a", "path": "."}, "must name a file"},
		{"no text", c.write, map[string]any{"canvas": "a", "layer": "global", "path": "n.md"}, "text is missing"},
		{"content instead of text", c.write, map[string]any{"canvas": "a", "layer": "global", "path": "n.md", "content": "x"}, `unknown argument "content"`},
	}
	for _, k := range cases {
		t.Run(k.name, func(t *testing.T) {
			if _, err := ccall(t, k.f, k.args); err == nil || !strings.Contains(err.Error(), k.want) {
				t.Fatalf("err %v, want %q", err, k.want)
			}
		})
	}
	// The same name in both layers needs a layer.
	if _, err := ccall(t, c.write, map[string]any{"canvas": "a", "layer": "project", "path": "CANVAS.md", "text": "p"}); err != nil {
		t.Fatal(err)
	}
	if _, err := ccall(t, c.read, map[string]any{"canvas": "a", "path": "CANVAS.md"}); err == nil || !strings.Contains(err.Error(), "both layers") {
		t.Fatalf("ambiguous: %v", err)
	}
	if got, err := ccall(t, c.read, map[string]any{"canvas": "a", "layer": "global", "path": "CANVAS.md"}); err != nil || got != "x" {
		t.Fatalf("with layer: %q %v", got, err)
	}
}

func TestCanvasProjectLayerOff(t *testing.T) {
	c := canvasFixture(t, false)
	_, err := ccall(t, c.write, map[string]any{"canvas": "a", "layer": "project", "path": "CANVAS.md", "text": "y"})
	if err == nil || !strings.Contains(err.Error(), "canvas is off") {
		t.Fatalf("err %v", err)
	}
	list, _ := ccall(t, c.list, nil)
	if !strings.Contains(list, "canvas is off") || !strings.Contains(list, "No canvas yet.") {
		t.Fatalf("list:\n%s", list)
	}
}

func TestCanvasSymlinkRefused(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symbolic links need extra rights on Windows")
	}
	c := canvasFixture(t, false)
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "secret.md"), []byte("secret"), 0o644)
	if err := os.MkdirAll(filepath.Join(c.Global, "a"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(c.Global, "a", "out")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(c.Global, "linked")); err != nil {
		t.Fatal(err)
	}
	for _, args := range []map[string]any{
		{"canvas": "a", "path": "out/secret.md"},
		{"canvas": "linked", "layer": "global", "path": "secret.md"},
	} {
		if _, err := ccall(t, c.read, args); err == nil || !strings.Contains(err.Error(), "symbolic link") {
			t.Fatalf("read %v: %v", args, err)
		}
	}
	args := map[string]any{"canvas": "a", "layer": "global", "path": "out/new.md", "text": "x"}
	if _, err := ccall(t, c.write, args); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Fatalf("write through link: %v", err)
	}
	if _, err := os.Stat(filepath.Join(outside, "new.md")); !os.IsNotExist(err) {
		t.Fatal("wrote outside the canvas")
	}
	// canvas-read refuses the same.
	var out strings.Builder
	code := runCanvasRead(strings.NewReader(`{"root":`+jsonQ(filepath.Join(c.Global, "a"))+`,"path":"out/secret.md"}`+"\n"), newEmitter(&out))
	if code == 0 || !strings.Contains(out.String(), "symbolic link") {
		t.Fatalf("canvas-read: %d %s", code, out.String())
	}
}

func jsonQ(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func TestCanvasRead(t *testing.T) {
	c := canvasFixture(t, false)
	img := []byte{0x89, 'P', 'N', 'G', 0, 1, 2}
	dir := filepath.Join(c.Global, "pics")
	os.MkdirAll(filepath.Join(dir, "img"), 0o755)
	os.WriteFile(filepath.Join(dir, "img", "a.png"), img, 0o644)
	var out strings.Builder
	if code := runCanvasRead(strings.NewReader(`{"root":`+jsonQ(dir)+`,"path":"img/a.png"}`+"\n"), newEmitter(&out)); code != 0 {
		t.Fatalf("code %d %s", code, out.String())
	}
	var ev struct {
		Base64 string `json:"base64"`
		Size   int    `json:"size"`
	}
	json.Unmarshal([]byte(out.String()), &ev)
	if got, _ := base64.StdEncoding.DecodeString(ev.Base64); string(got) != string(img) || ev.Size != len(img) {
		t.Fatalf("got %v", ev)
	}
	for _, k := range []struct{ path, max, want string }{
		{"../x.md", "0", "leaves the canvas"},
		{"img/a.png", "3", "larger than 3 bytes"},
		{"img", "0", "is a folder"},
	} {
		out.Reset()
		code := runCanvasRead(strings.NewReader(`{"root":`+jsonQ(dir)+`,"path":"`+k.path+`","max":`+k.max+`}`+"\n"), newEmitter(&out))
		if code == 0 || !strings.Contains(out.String(), k.want) {
			t.Fatalf("%s: %d %s", k.path, code, out.String())
		}
	}
}

func TestCanvasToolsServer(t *testing.T) {
	c := canvasFixture(t, false)
	raw, _ := json.Marshal(c)
	t.Setenv("DAD_CANVAS_DIRS", string(raw))
	in := `{"jsonrpc":"2.0","id":1,"method":"tools/list"}` + "\n"
	var out strings.Builder
	runCanvasTools(strings.NewReader(in), &out)
	var msg struct {
		Result struct {
			Tools []struct {
				Name        string         `json:"name"`
				Annotations map[string]any `json:"annotations"`
			} `json:"tools"`
		} `json:"result"`
	}
	json.Unmarshal([]byte(strings.TrimSpace(out.String())), &msg)
	ro := map[string]bool{}
	for _, tl := range msg.Result.Tools {
		ro[tl.Name] = tl.Annotations["readOnlyHint"] == true
	}
	want := map[string]bool{"list_canvas": true, "read_canvas_file": true, "write_canvas_file": false, "delete_canvas_file": false, "app_canvas_guide": true,
		// Milestone 25: check_canvas runs scripts, so it is not read-only; the agent files allow it by name.
		"check_canvas": false}
	if len(ro) != len(want) {
		t.Fatalf("tools %v", ro)
	}
	for n, r := range want {
		if ro[n] != r {
			t.Fatalf("%s read-only %v, want %v", n, ro[n], r)
		}
	}
}

func TestCanvasAppGuide(t *testing.T) {
	c := canvasFixture(t, false)
	c.ToolsDir = t.TempDir()
	os.MkdirAll(filepath.Join(c.ToolsDir, "text"), 0o755)
	os.WriteFile(filepath.Join(c.ToolsDir, "text", "word_count.py"), []byte("# /// dad-tool\n# {\"description\": \"Count words\"}\n# ///\n"), 0o644)
	os.WriteFile(filepath.Join(c.ToolsDir, "text", "broken.py"), []byte("print(1)\n"), 0o644)
	for _, tl := range c.tools() {
		if tl.Name != "app_canvas_guide" {
			continue
		}
		out, err := tl.Call(nil)
		if err != nil || !strings.HasPrefix(out, "# App canvas") || !strings.Contains(out, "## Query") || !strings.Contains(out, "## Mutation") {
			t.Fatalf("guide: %v %.80q", err, out)
		}
		// The tools that exist now, a broken one left out.
		if !strings.HasSuffix(out, "## Tools an app can use now\n\n- web/web_search: search the web through the user's SearXNG\n- text/word_count: Count words\n") {
			t.Fatalf("tools part:\n%s", out[len(out)-200:])
		}
		// GUI finding F5: the model tried layer project while it was off, which cost a card.
		if !strings.Contains(out, "\n## Layer\n\nUse layer `global`: this folder's canvas is off (the user has not allowed the folder's own agents).\n") {
			t.Fatalf("layer part missing:\n%s", out[len(out)-400:])
		}
		c.Project = t.TempDir()
		if out, _ := tl.Call(nil); !strings.Contains(out, "\n## Layer\n\nUse layer `project` for an app about this folder's work, else `global`.\n") {
			t.Fatalf("layer part with the project layer on:\n%s", out[len(out)-400:])
		}
		return
	}
	t.Fatal("no app_canvas_guide")
}

func TestCanvasFront(t *testing.T) {
	title, desc, kind := canvasFront("\ufeff---\r\ntitle: \"My plan\"\r\nkind: app\r\nextra: 1\r\n---\r\nbody")
	if title != "My plan" || desc != "" || kind != "app" {
		t.Fatalf("%q %q %q", title, desc, kind)
	}
	if _, _, k := canvasFront("# no front"); k != "document" {
		t.Fatal(k)
	}
}
