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
