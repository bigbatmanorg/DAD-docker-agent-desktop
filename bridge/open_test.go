package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The allowed-path check of `dad-bridge open` (roadmap 0.3 milestone 3).
func TestOpenAllowedPaths(t *testing.T) {
	root := t.TempDir()
	sep := string(filepath.Separator)
	home := filepath.Join(root, "home")
	proj := filepath.Join(root, "my proj")
	for _, d := range []string{filepath.Join(home, "agents"), filepath.Join(proj, ".dad", "agents"), filepath.Join(root, "other")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	write := func(p string) string {
		if err := os.WriteFile(p, []byte("agents: {}\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	ok := []string{
		write(filepath.Join(home, "agents", "a.yaml")),
		write(filepath.Join(proj, ".dad", "agents", "b.yml")),
		filepath.Join(home, "agents"),
		filepath.Join(proj, ".dad", "agents"),
	}
	bad := map[string]string{
		write(filepath.Join(root, "other", "c.yaml")):                        "not under",
		write(filepath.Join(home, "agents", "run.sh")):                       "not an agent file",
		filepath.Join(home, "agents", "missing.yaml"):                        "does not exist",
		home + sep + "agents" + sep + ".." + sep + "agents" + sep + "a.yaml": "not clean",
		"agents/a.yaml":              "absolute",
		filepath.Join(root, "other"): "not under",
		filepath.Join(proj, ".dad"):  "not under",
		write(filepath.Join(proj, ".dad", "agents", "x.yaml.exe")): "not an agent file",
	}
	logs := filepath.Join(root, "install")
	_ = os.MkdirAll(logs, 0o755)
	write(filepath.Join(logs, "dad.log"))
	ok = append(ok, logs)
	bad[filepath.Join(logs, "dad.log")] = "not under"
	for _, p := range ok {
		if err := checkOpenPath(p, home); err != nil {
			t.Errorf("%s refused: %v", p, err)
		}
	}
	for p, why := range bad {
		err := checkOpenPath(p, home)
		if err == nil || !strings.Contains(err.Error(), why) {
			t.Errorf("%s: err = %v, want %q", p, err, why)
		}
	}
}

func TestOpenReadsOneJSONLine(t *testing.T) {
	var out strings.Builder
	home := t.TempDir()
	t.Setenv("DAD_HOME", home)
	opened := ""
	old := openWithSystem
	openWithSystem = func(p string) error { opened = p; return nil }
	t.Cleanup(func() { openWithSystem = old })
	if err := os.MkdirAll(filepath.Join(home, "agents"), 0o755); err != nil {
		t.Fatal(err)
	}
	f := filepath.Join(home, "agents", "x.yaml")
	_ = os.WriteFile(f, []byte("x"), 0o644)
	line := `{"path":` + jsonString(f) + "}\n"
	if code := runOpen(strings.NewReader(line), newEmitter(&out)); code != 0 || opened != f {
		t.Fatalf("code %d opened %q out %s", code, opened, out.String())
	}
	out.Reset()
	if code := runOpen(strings.NewReader(`{"path":"/etc/passwd"}`+"\n"), newEmitter(&out)); code != 1 || !strings.Contains(out.String(), "error") {
		t.Fatalf("code %d out %s", code, out.String())
	}
}

// Links from model output: only http and https, nothing that could reach a shell or a file.
func TestOpenURLRules(t *testing.T) {
	ok := []string{"https://example.com", "http://127.0.0.1:8080/x?y=1#z", "https://docs.docker.com/ai/docker-agent/"}
	bad := []string{"file:///etc/passwd", "javascript:alert(1)", "ftp://x", "https://", "https:///path", "https://exa mple.com",
		"https://example.com/\nfoo", "mailto:a@b.c", "C:\\Windows\\notepad.exe", "//example.com", "https://example.com/" + strings.Repeat("a", 3000)}
	for _, u := range ok {
		if err := checkOpenURL(u); err != nil {
			t.Errorf("%s refused: %v", u, err)
		}
	}
	for _, u := range bad {
		if err := checkOpenURL(u); err == nil {
			t.Errorf("%q accepted", u)
		}
	}
}

func TestOpenURLThroughStdin(t *testing.T) {
	opened := ""
	old := openWithSystem
	openWithSystem = func(p string) error { opened = p; return nil }
	t.Cleanup(func() { openWithSystem = old })
	var out strings.Builder
	if code := runOpen(strings.NewReader(`{"url":"https://example.com/a"}`+"\n"), newEmitter(&out)); code != 0 || opened != "https://example.com/a" {
		t.Fatalf("code %d opened %q %s", code, opened, out.String())
	}
	out.Reset()
	if code := runOpen(strings.NewReader(`{"url":"file:///etc/passwd"}`+"\n"), newEmitter(&out)); code != 1 {
		t.Fatalf("file URL: code %d", code)
	}
	if code := runOpen(strings.NewReader(`{"url":"https://a.b","path":"/x"}`+"\n"), newEmitter(&out)); code != 1 {
		t.Fatalf("both: code %d", code)
	}
}
