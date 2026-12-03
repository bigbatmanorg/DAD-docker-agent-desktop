package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestWritePrivate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "home", ".env")
	if err := writePrivate(path, []byte("OLD=1\n")); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	code := runWritePrivate([]string{"--out", path}, strings.NewReader("KEY=välue\n"), newEmitter(&out))
	if code != 0 {
		t.Fatalf("code %d: %s", code, out.String())
	}
	got, _ := os.ReadFile(path)
	if string(got) != "KEY=välue\n" {
		t.Fatalf("content %q", got)
	}
	if runtime.GOOS != "windows" {
		st, _ := os.Stat(path)
		if st.Mode().Perm() != 0o600 {
			t.Fatalf("mode %o", st.Mode().Perm())
		}
	}
	entries, _ := os.ReadDir(filepath.Dir(path))
	if len(entries) != 1 {
		t.Fatalf("temp files left: %v", entries)
	}
}

func TestWritePrivateNeedsAbsolutePath(t *testing.T) {
	var out bytes.Buffer
	if code := runWritePrivate([]string{"--out", "rel/.env"}, strings.NewReader("x"), newEmitter(&out)); code != 1 {
		t.Fatalf("code %d", code)
	}
}

func TestAsciiJSON(t *testing.T) {
	b := asciiJSON(map[string]string{"m": "naïve wörld 🚀 <x>"})
	for _, c := range b {
		if c >= 0x80 {
			t.Fatalf("non-ASCII byte in %s", b)
		}
	}
	var back map[string]string
	if err := json.Unmarshal(b, &back); err != nil || back["m"] != "naïve wörld 🚀 <x>" {
		t.Fatalf("round trip: %v %q", err, back["m"])
	}
}

func TestRuntimeEnv(t *testing.T) {
	base := []string{"PATH=/bin", "DOCKER_AGENT_AUTO_UPDATE=1", "TELEMETRY_ENABLED=true", "=C:=C:\\x", "KEEP=1"}
	env := runtimeEnv(base, map[string]string{"DOCKER_AGENT_DEFAULT_MODEL": "endpoint/m"})
	joined := "\n" + strings.Join(env, "\n") + "\n"
	for _, want := range []string{"\nPATH=/bin\n", "\nKEEP=1\n", "\n=C:=C:\\x\n", "\nTELEMETRY_ENABLED=false\n",
		"\nDOCKER_AGENT_HIDE_TELEMETRY_BANNER=1\n", "\nDOCKER_AGENT_DEFAULT_MODEL=endpoint/m\n"} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in %v", want, env)
		}
	}
	if strings.Contains(joined, "AUTO_UPDATE") || strings.Contains(joined, "TELEMETRY_ENABLED=true") {
		t.Errorf("unexpected entries: %v", env)
	}
}

func TestRuntimeArgs(t *testing.T) {
	c := &serveConfig{AgentsDir: "/a", WorkingDir: "/w", SessionDB: "/s.db", ConfigDir: "/c", DataDir: "/d", CacheDir: "/k"}
	got := strings.Join(runtimeArgs(c, "tok"), " ")
	want := "serve api /a --listen 127.0.0.1:0 --auth-token tok --working-dir /w --session-db /s.db --config-dir /c --data-dir /d --cache-dir /k"
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	c.EnvFile = "/e/.env"
	if !strings.HasSuffix(strings.Join(runtimeArgs(c, "tok"), " "), " --env-from-file /e/.env") {
		t.Fatal("env file flag missing")
	}
}
