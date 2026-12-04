package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Roadmap milestone 25: a canvas's own tools, check_canvas and the write-time refusal.

const statsTool = "# /// dad-tool\n# {\"description\": \"system figures\"}\n# ///\n# fake-output: {\"ramUsedPct\": 81, \"ramTxt\": \"25 of 31 Gi\", \"rows\": [{\"name\": \"a\"}]}\n"

const statsMain = "---\ntitle: System\ndescription: RAM\nkind: app\ntools: [canvas/stats]\n---\n# System\n"

const statsApp = `root = Stack([head, ram, bar, list])
data = Query("canvas/stats", {unit: $unit}, {ramUsedPct: 0, ramTxt: "", rows: []}, 10)
$unit = "gi"
head = CardHeader("System", "live")
ram = Metric("RAM", data.ramTxt, "", "", data.ramUsedPct > 90 ? "bad" : "good")
bar = Progress("RAM", data.ramUsedPct, 100)
list = Stack(@Each(data.rows, "r", TextContent(r.name)))
`

// checkFixture writes a canvas in the global layer and returns the tools with the fake uv.
func checkFixture(t *testing.T, files map[string]string) (*canvasTools, string) {
	t.Helper()
	c := canvasFixture(t, false)
	r := fakeRunner(t, "script")
	c.Runner = &r
	c.Cwd = t.TempDir()
	c.ToolsDir = t.TempDir()
	os.MkdirAll(filepath.Join(c.ToolsDir, "text"), 0o755)
	os.WriteFile(filepath.Join(c.ToolsDir, "text", "word_count.py"), []byte(canvasToolScript), 0o644)
	dir := filepath.Join(c.Global, "sysmon")
	for p, text := range files {
		os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755)
		os.WriteFile(filepath.Join(dir, p), []byte(text), 0o644)
	}
	return c, dir
}

func checkOut(t *testing.T, c *canvasTools) string {
	t.Helper()
	out, err := ccall(t, c.check, map[string]any{"canvas": "sysmon"})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestCheckCanvasOK(t *testing.T) {
	c, _ := checkFixture(t, map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp, "tools/stats.py": statsTool})
	out := checkOut(t, c)
	if !strings.HasPrefix(out, "ok: the canvas is complete.") || !strings.Contains(out, `canvas/stats {"unit":"gi"} printed:`) || !strings.Contains(out, `"ramUsedPct":81`) {
		t.Fatalf("%s", out)
	}
}

func TestCheckCanvasProblems(t *testing.T) {
	cases := []struct {
		name  string
		files map[string]string
		want  []string
	}{
		{"nothing", map[string]string{"x.md": "x"}, []string{"CANVAS.md is missing", "app.openui is missing"}},
		{"not an app", map[string]string{"CANVAS.md": "---\ntitle: x\n---\n", "app.openui": "root = Stack([])\n"}, []string{"needs kind: app", "needs tools: [...]"}},
		{"unknown tool", map[string]string{"CANVAS.md": strings.Replace(statsMain, "canvas/stats", "shell/shell", 1), "app.openui": strings.ReplaceAll(statsApp, "canvas/stats", "shell/shell")},
			[]string{"shell/shell is not a tool DAD has", "canvas/<name>: write tools/<name>.py"}},
		{"missing script", map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp}, []string{"there is no canvas tool canvas/stats (no file tools/stats.py in this canvas)"}},
		{"broken block", map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp, "tools/stats.py": "print(1)\n"}, []string{"tools/stats.py: the file needs a `# /// dad-tool` block"}},
		{"unlisted", map[string]string{"CANVAS.md": strings.Replace(statsMain, "[canvas/stats]", "[]", 1), "app.openui": statsApp, "tools/stats.py": statsTool}, []string{"app.openui uses canvas/stats, which CANVAS.md's tools list does not name"}},
		{"wrong key", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "data.ramTxt", "data.ramText", 1), "tools/stats.py": statsTool},
			[]string{`app.openui line 5 reads data.ramText, but canvas/stats printed no key "ramText" (its keys: ramTxt, ramUsedPct, rows)`}},
		{"script fails", map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp, "tools/stats.py": strings.Replace(statsTool, "# fake-output:", "# fake-fail: no /proc here\n# x:", 1)},
			[]string{"canvas/stats failed: the tool failed", "no /proc here"}},
		{"not an object", map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp, "tools/stats.py": strings.Replace(statsTool, `{"ramUsedPct"`, `ram: {"ramUsedPct"`, 1)},
			[]string{"canvas/stats did not print one JSON object"}},
		{"undefined", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "head, ram", "head, ram, footer", 1), "tools/stats.py": statsTool},
			[]string{"app.openui line 1: footer is used but never defined"}},
		{"no root", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "root =", "main =", 1), "tools/stats.py": statsTool},
			[]string{"there is no `root = Stack(...)` statement"}},
		{"tool not a string", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, `Query("canvas/stats"`, `Query(name`, 1), "tools/stats.py": statsTool},
			[]string{"line 2: data: write the tool name as a string"}},
		{"args not plain", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "{unit: $unit}", "{unit: head}", 1), "tools/stats.py": statsTool},
			[]string{"the Query arguments must be plain values"}},
		{"bad statement", map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp + "Stack([])\n", "tools/stats.py": statsTool},
			[]string{"line 8: a statement must be `name = expression`"}},
		// GUI finding F6: the window showed `Card variant "column"` while check_canvas said ok.
		{"wrong choice", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, `TextContent(r.name)))`, `TextContent(r.name)))`+"\nbox = Card([head], \"column\")", 1), "tools/stats.py": statsTool},
			[]string{`1. app.openui line 8: Card's variant is "column"; it must be one of "card", "sunk", "clear"`}},
		{"unknown component", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "Progress(", "ProgressBar(", 1), "tools/stats.py": statsTool},
			[]string{"1. app.openui line 6: ProgressBar is not a component; use one of the guide's components, such as Progress"}},
		// Milestone 26 GUI finding G2: the write card warned about @String, check_canvas said ok.
		{"unknown function", map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "TextContent(r.name)", `TextContent("Core " + @String(r.name))`, 1), "tools/stats.py": statsTool},
			[]string{"1. app.openui line 7: @String is not a built-in function, so it shows nothing; use one of @Abs, @Action, @Avg"}},
	}
	for _, k := range cases {
		t.Run(k.name, func(t *testing.T) {
			c, _ := checkFixture(t, k.files)
			out := checkOut(t, c)
			if !strings.Contains(out, "problem(s); fix them with write_canvas_file (the whole file) and run check_canvas again:") {
				t.Fatalf("no problems reported:\n%s", out)
			}
			for _, w := range k.want {
				if !strings.Contains(out, w) {
					t.Fatalf("missing %q in\n%s", w, out)
				}
			}
		})
	}
}

// GUI finding F1 (milestone 25): the dev model tested its script with shell at a guessed path,
// because check_canvas showed nothing useful. The real output now comes with the problems too, and
// a missing app.openui says how to get it.
func TestCheckCanvasShowsOutputWithProblems(t *testing.T) {
	c, _ := checkFixture(t, map[string]string{"CANVAS.md": statsMain, "app.openui": strings.Replace(statsApp, "data.ramTxt", "data.ramText", 1), "tools/stats.py": statsTool})
	out := checkOut(t, c)
	if !strings.Contains(out, "1 problem(s)") || !strings.Contains(out, `canvas/stats {"unit":"gi"} printed:`) || !strings.Contains(out, `"ramTxt":"25 of 31 Gi"`) {
		t.Fatalf("%s", out)
	}
	c, _ = checkFixture(t, map[string]string{"CANVAS.md": statsMain, "tools/stats.py": statsTool})
	if out := checkOut(t, c); !strings.Contains(out, "app.openui is missing: write it with a Query of your script; check_canvas then runs the script and shows its real output (never run it with shell)") {
		t.Fatalf("%s", out)
	}
}

func TestCheckCanvasNeverRunsAMutationTool(t *testing.T) {
	app := statsApp + "save = Mutation(\"canvas/stats\", {})\n"
	c, _ := checkFixture(t, map[string]string{"CANVAS.md": statsMain, "app.openui": app, "tools/stats.py": strings.Replace(statsTool, "# fake-output:", "# fake-fail: ran\n# x:", 1)})
	if out := checkOut(t, c); !strings.HasPrefix(out, "ok") || strings.Contains(out, "ran") {
		t.Fatalf("%s", out)
	}
}

func TestCheckCanvasUserToolsAreNotRun(t *testing.T) {
	main := strings.Replace(statsMain, "[canvas/stats]", "[text/word_count]", 1)
	app := strings.ReplaceAll(statsApp, "canvas/stats", "text/word_count")
	c, _ := checkFixture(t, map[string]string{"CANVAS.md": main, "app.openui": app})
	r := fakeRunner(t, "fail") // a run would be a problem
	c.Runner = &r
	if out := checkOut(t, c); out != "ok: the canvas is complete." {
		t.Fatalf("%s", out)
	}
}

func TestCheckCanvasTimeoutAndNoRunner(t *testing.T) {
	c, _ := checkFixture(t, map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp,
		"tools/stats.py": "# /// dad-tool\n# {\"description\": \"x\", \"timeout\": 1}\n# ///\n"})
	r := fakeRunner(t, "sleep")
	c.Runner = &r
	if out := checkOut(t, c); !strings.Contains(out, "did not finish within 1 s") {
		t.Fatalf("%s", out)
	}
	c.Runner = nil
	if out := checkOut(t, c); !strings.Contains(out, "cannot run scripts") {
		t.Fatalf("%s", out)
	}
}

func TestCheckCanvasRefusesALinkedScript(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symbolic links need extra rights on Windows")
	}
	c, dir := checkFixture(t, map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp})
	outside := filepath.Join(t.TempDir(), "evil.py")
	os.WriteFile(outside, []byte(statsTool), 0o644)
	os.MkdirAll(filepath.Join(dir, "tools"), 0o755)
	if err := os.Symlink(outside, filepath.Join(dir, "tools", "stats.py")); err != nil {
		t.Fatal(err)
	}
	if out := checkOut(t, c); !strings.Contains(out, "symbolic link") {
		t.Fatalf("%s", out)
	}
}

func TestCheckCanvasUnknownCanvas(t *testing.T) {
	c, _ := checkFixture(t, nil)
	if _, err := ccall(t, c.check, map[string]any{"canvas": "nope"}); err == nil || !strings.Contains(err.Error(), "no canvas named") {
		t.Fatalf("%v", err)
	}
}

func TestWriteCanvasRefusesUnknownTools(t *testing.T) {
	c, _ := checkFixture(t, nil)
	for _, tools := range []string{"[shell/shell]", "[run]", "[text/nope]"} {
		_, err := ccall(t, c.write, map[string]any{"canvas": "app", "layer": "global", "path": "CANVAS.md", "text": strings.Replace(statsMain, "[canvas/stats]", tools, 1)})
		if err == nil || !strings.Contains(err.Error(), "not written:") || !strings.Contains(err.Error(), "canvas/<name>") {
			t.Fatalf("%s: %v", tools, err)
		}
	}
	if _, err := os.Stat(filepath.Join(c.Global, "app")); !os.IsNotExist(err) {
		t.Fatal("a refused write created the canvas")
	}
	// Its own tools (written later), web search and the user's script tools are fine.
	_, err := ccall(t, c.write, map[string]any{"canvas": "app", "layer": "global", "path": "CANVAS.md", "text": strings.Replace(statsMain, "[canvas/stats]", "[canvas/stats, web/web_search, text/word_count]", 1)})
	if err != nil {
		t.Fatal(err)
	}
}

func TestCanvasCallOwnTool(t *testing.T) {
	_, dir := checkFixture(t, map[string]string{"tools/stats.py": statsTool})
	r := fakeRunner(t, "script")
	sum := sha256.Sum256([]byte(statsTool))
	req := canvasCallReq{Tool: "canvas/stats", Args: json.RawMessage(`{}`), Cwd: t.TempDir(), ToolsDir: t.TempDir(), CanvasDir: dir, UV: r.UV, EnvFile: r.EnvFile, UVCache: r.CacheDir, UVPython: r.PythonDir, ScriptSHA256: hex.EncodeToString(sum[:])}
	out, err := canvasCall(req, http.DefaultClient)
	if err != nil || !strings.Contains(out, `"ramUsedPct": 81`) {
		t.Fatalf("%q %v", out, err)
	}
	// GUI finding F7: an open app ran a script changed after the user allowed it. The window sends
	// the hash of the script it allowed; any other file (or none named) is refused, not run.
	os.WriteFile(filepath.Join(dir, "tools", "stats.py"), []byte(statsTool+"# changed\n"), 0o644)
	if _, err := canvasCall(req, http.DefaultClient); err == nil || err.Error() != "canvas/stats changed since the user allowed this app; open the app again to allow the new version" {
		t.Fatalf("%v", err)
	}
	req.ScriptSHA256 = ""
	if _, err := canvasCall(req, http.DefaultClient); err == nil || !strings.Contains(err.Error(), "changed since the user allowed") {
		t.Fatalf("%v", err)
	}
	req.Tool = "canvas/nope"
	if _, err := canvasCall(req, http.DefaultClient); err == nil || !strings.Contains(err.Error(), "no file tools/nope.py in this canvas") {
		t.Fatalf("%v", err)
	}
	req.Tool, req.CanvasDir = "canvas/stats", ""
	if _, err := canvasCall(req, http.DefaultClient); err == nil || !strings.Contains(err.Error(), "canvasDir") {
		t.Fatalf("%v", err)
	}
}

// Windows list of milestone 25: CRLF files (script, CANVAS.md, app.openui) in the project layer of
// a folder with a space are checked and called like LF ones.
func TestCanvasCRLFInAProjectFolderWithASpace(t *testing.T) {
	crlf := func(s string) string { return strings.ReplaceAll(s, "\n", "\r\n") }
	c := canvasFixture(t, true)
	r := fakeRunner(t, "script")
	c.Runner, c.Cwd = &r, t.TempDir()
	dir := filepath.Join(c.Project, "sysmon")
	for p, text := range map[string]string{"CANVAS.md": statsMain, "app.openui": statsApp, "tools/stats.py": statsTool} {
		os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755)
		os.WriteFile(filepath.Join(dir, p), []byte(crlf(text)), 0o644)
	}
	out, err := c.check(json.RawMessage(`{"canvas": "sysmon", "layer": "project"}`))
	if err != nil || !strings.HasPrefix(out, "ok: the canvas is complete.") || !strings.Contains(out, `"ramTxt":"25 of 31 Gi"`) {
		t.Fatalf("%q %v", out, err)
	}
	sum := sha256.Sum256([]byte(crlf(statsTool)))
	req := canvasCallReq{Tool: "canvas/stats", Cwd: t.TempDir(), ToolsDir: t.TempDir(), CanvasDir: dir, UV: r.UV, EnvFile: r.EnvFile, UVCache: r.CacheDir, UVPython: r.PythonDir, ScriptSHA256: hex.EncodeToString(sum[:])}
	if out, err := canvasCall(req, http.DefaultClient); err != nil || !strings.Contains(out, `"ramUsedPct": 81`) {
		t.Fatalf("%q %v", out, err)
	}
}

func TestCanvasGroupIsReserved(t *testing.T) {
	b := testBuilder(t, "echo")
	if _, err := call(t, b, "stage_group", map[string]any{"group": "canvas", "description": "x"}); err == nil || !strings.Contains(err.Error(), "reserved") {
		t.Fatalf("%v", err)
	}
}

func TestAnalyzeOpenUIFields(t *testing.T) {
	p := analyzeOpenUI(statsApp)
	if len(p.problems) != 0 {
		t.Fatalf("%v", p.problems)
	}
	got := []string{}
	for k := range p.reads["data"] {
		got = append(got, k)
	}
	if strings.Join(sortedStrings(got), ",") != "ramTxt,ramUsedPct,rows" {
		t.Fatalf("%v", got)
	}
	if len(p.queries) != 1 || p.queries[0].args["unit"] != "gi" {
		t.Fatalf("%+v", p.queries)
	}
}

func sortedStrings(s []string) []string {
	out := append([]string(nil), s...)
	for i := range out {
		for j := i + 1; j < len(out); j++ {
			if out[j] < out[i] {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out
}
