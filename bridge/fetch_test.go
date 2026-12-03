package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

var payload = []byte(strings.Repeat("dad-bridge fetch test payload\n", 50000))

func payloadSum() string { s := sha256.Sum256(payload); return hex.EncodeToString(s[:]) }

func tlsServer(t *testing.T) *httptest.Server {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/file":
			_, _ = w.Write(payload)
		case "/to-http":
			http.Redirect(w, r, "http://example.invalid/file", http.StatusFound)
		case "/to-file":
			http.Redirect(w, r, "/file", http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestFetchCorrectHash(t *testing.T) {
	srv := tlsServer(t)
	out := filepath.Join(t.TempDir(), "bin", "tool")
	calls := 0
	err := fetchFile(context.Background(), httpsClient(srv.Client()), srv.URL+"/to-file", payloadSum(), out, 0o755,
		func(received, total int64) { calls++ })
	if err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(out)
	if string(got) != string(payload) {
		t.Fatal("content differs")
	}
	if _, err := os.Stat(out + ".part"); !os.IsNotExist(err) {
		t.Error(".part file left behind")
	}
	if runtime.GOOS != "windows" {
		st, _ := os.Stat(out)
		if st.Mode().Perm() != 0o755 {
			t.Errorf("mode %o", st.Mode().Perm())
		}
	}
}

func TestFetchWrongHashLeavesNoFile(t *testing.T) {
	srv := tlsServer(t)
	dir := t.TempDir()
	out := filepath.Join(dir, "tool")
	err := fetchFile(context.Background(), httpsClient(srv.Client()), srv.URL+"/file", strings.Repeat("0", 64), out, 0, nil)
	if err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatalf("err = %v", err)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 0 {
		t.Fatalf("files left: %v", entries)
	}
}

func TestFetchRefusesHTTP(t *testing.T) {
	out := filepath.Join(t.TempDir(), "tool")
	err := fetchFile(context.Background(), httpsClient(nil), "http://127.0.0.1:1/file", payloadSum(), out, 0, nil)
	if err == nil || !strings.Contains(err.Error(), "only https") {
		t.Fatalf("err = %v", err)
	}
}

func TestFetchRefusesRedirectToHTTP(t *testing.T) {
	srv := tlsServer(t)
	dir := t.TempDir()
	err := fetchFile(context.Background(), httpsClient(srv.Client()), srv.URL+"/to-http", payloadSum(), filepath.Join(dir, "tool"), 0, nil)
	if err == nil || !strings.Contains(err.Error(), "non-https") {
		t.Fatalf("err = %v", err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("files left: %v", entries)
	}
}
