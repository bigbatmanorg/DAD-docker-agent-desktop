package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const canvasToolScript = "# /// dad-tool\n# {\"description\": \"count words\", \"env\": [\"TOOL_KEY\"]}\n# ///\nprint(1)\n"

func canvasCallFixture(t *testing.T, mode string) canvasCallReq {
	t.Helper()
	r := fakeRunner(t, mode)
	tools := t.TempDir()
	os.MkdirAll(filepath.Join(tools, "text"), 0o755)
	os.WriteFile(filepath.Join(tools, "text", "word_count.py"), []byte(canvasToolScript), 0o644)
	os.WriteFile(filepath.Join(tools, "text", "broken.py"), []byte("print(1)\n"), 0o644)
	return canvasCallReq{Tool: "text/word_count", Args: json.RawMessage(`{"path":"a b.md"}`), Cwd: t.TempDir(), ToolsDir: tools, UV: r.UV, EnvFile: r.EnvFile, UVCache: r.CacheDir, UVPython: r.PythonDir}
}

func TestCanvasCallScriptTool(t *testing.T) {
	req := canvasCallFixture(t, "echo")
	out, err := canvasCall(req, http.DefaultClient)
	if err != nil {
		t.Fatal(err)
	}
	// The script gets the arguments on stdin, its declared key (redacted in the output), not DAD's variables.
	for _, want := range []string{"word_count.py", `stdin={"path":"a b.md"}`, "key=[redacted]", "leak=false"} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %q in %s", want, out)
		}
	}
	// No arguments are sent as {}.
	req.Args = nil
	if out, err := canvasCall(req, http.DefaultClient); err != nil || !strings.Contains(out, "stdin={}") {
		t.Fatalf("no args: %q %v", out, err)
	}
}

func TestCanvasCallRefusals(t *testing.T) {
	base := canvasCallFixture(t, "echo")
	cases := []struct {
		name string
		edit func(*canvasCallReq)
		want string
	}{
		{"no group", func(r *canvasCallReq) { r.Tool = "word_count" }, "write <group>/<tool>"},
		{"dotdot", func(r *canvasCallReq) { r.Tool = "../text/word_count" }, "write <group>/<tool>"},
		{"nested", func(r *canvasCallReq) { r.Tool = "text/a/b" }, "write <group>/<tool>"},
		{"missing", func(r *canvasCallReq) { r.Tool = "text/nope" }, "there is no script tool text/nope"},
		{"broken", func(r *canvasCallReq) { r.Tool = "text/broken" }, "is broken"},
		{"args array", func(r *canvasCallReq) { r.Args = json.RawMessage(`[1]`) }, "JSON object"},
		{"relative", func(r *canvasCallReq) { r.Cwd = "proj" }, "absolute"},
		{"search no query", func(r *canvasCallReq) { r.Tool = canvasSearchTool; r.Args = json.RawMessage(`{}`) }, "needs a query"},
		{"search no address", func(r *canvasCallReq) { r.Tool = canvasSearchTool; r.Args = json.RawMessage(`{"query":"x"}`) }, "no SearXNG address"},
	}
	for _, k := range cases {
		t.Run(k.name, func(t *testing.T) {
			req := base
			k.edit(&req)
			if _, err := canvasCall(req, http.DefaultClient); err == nil || !strings.Contains(err.Error(), k.want) {
				t.Fatalf("err %v, want %q", err, k.want)
			}
		})
	}
	// A failing tool reports its error.
	req := canvasCallFixture(t, "fail")
	if _, err := canvasCall(req, http.DefaultClient); err == nil || !strings.Contains(err.Error(), "the tool failed") {
		t.Fatalf("fail: %v", err)
	}
}

func TestCanvasCallWebSearch(t *testing.T) {
	srv, got := fakeSearx(t, 200, fixture(t))
	req := canvasCallReq{Tool: canvasSearchTool, Args: json.RawMessage(`{"query":"docker agent"}`), SearchURL: srv.URL + "/searx"}
	out, err := canvasCall(req, srv.Client())
	if err != nil {
		t.Fatal(err)
	}
	var r searxResponse
	if err := json.Unmarshal([]byte(out), &r); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, out)
	}
	if len(r.Results) == 0 || len(r.Results) > searchMaxResults || r.Results[0].URL == "" {
		t.Fatalf("results %d", len(r.Results))
	}
	if got.Get("q") != "docker agent" || got.Get("format") != "json" {
		t.Fatalf("query %v", got)
	}
}

func TestRunCanvasCall(t *testing.T) {
	req := canvasCallFixture(t, "echo")
	line, _ := json.Marshal(req)
	var out strings.Builder
	if code := runCanvasCall(strings.NewReader(string(line)+"\n"), newEmitter(&out)); code != 0 || !strings.Contains(out.String(), `"event":"done"`) || !strings.Contains(out.String(), "stdin=") {
		t.Fatalf("%d %s", code, out.String())
	}
	out.Reset()
	if code := runCanvasCall(strings.NewReader(`{"tool":"x"}`+"\n"), newEmitter(&out)); code == 0 || !strings.Contains(out.String(), "of a script tool, or web/web_search") {
		t.Fatalf("%d %s", code, out.String())
	}
}
