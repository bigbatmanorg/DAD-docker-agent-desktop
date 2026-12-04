// dad-bridge: the helper process between the DAD window and docker-agent.
// Specification: docs/ARCHITECTURE.md section 3.
//
//	dad-bridge serve                       one JSON config line on stdin, then proxy until stopped
//	dad-bridge fetch --url --sha256 --out  download and verify a file
//	dad-bridge write-private --out <path>  write stdin to a file with mode 0600
//	dad-bridge open                        one JSON line {"path"} or {"url"} on stdin: open with the system
//	dad-bridge git                         one JSON line {"dir","query"} on stdin: git status or diff --numstat
//	dad-bridge check-agent                 one JSON line on stdin: validate an agent file with docker-agent
//	dad-bridge memory                      one JSON line {"db","op","id"}: list or delete memory entries
//	dad-bridge list-models                 one JSON line {"baseUrl","keyVar","envFile","api","timeoutMs","request","credentials"}: models, a test request or the cloud login
//	dad-bridge chatgpt                     one JSON line {"action","configDir"}: ChatGPT sign-in (status, login, logout, models)
//	dad-bridge copy-self --out <path>      copy this binary to path (the dad-mcp command), mode 0755
//	dad-bridge browser-install --bin <agent-browser> --home <dir>   install Chrome for Testing under dir
//	dad-bridge agent-tools                 MCP server of the builder agent (stdio; config in DAD_BUILDER_CONFIG)
//	dad-bridge script-tools --group <name> MCP server of one script tool group (stdio)
//	dad-bridge web-search                  MCP server: web_search through DAD_SEARCH_URL (stdio)
//	dad-bridge canvas-tools                MCP server: canvas files under DAD_CANVAS_DIRS (stdio)
//	dad-bridge instructions                turn_start hook: the instruction files DAD_INSTRUCTIONS lists
//	dad-bridge instruction-tools           MCP server: stage_instruction alone (config in DAD_BUILDER_CONFIG)
//	dad-bridge canvas-read                 one canvas file as base64 for the Canvases screen
//	dad-bridge canvas-call                 one tool call of an app canvas
//	dad-bridge search-test                 one SearXNG query for the Settings Test button
//	dad-bridge version                     print {"version":"..."}
//
// docker-agent starts the two MCP servers through a copy of this binary named dad-mcp on its PATH.
//
// Every line printed on stdout is one ASCII-only JSON object.
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
	"unicode/utf16"
)

// version is set at build time: -ldflags "-X main.version=<package.json version>".
var version = "dev"

func main() {
	out := newEmitter(os.Stdout)
	if len(os.Args) < 2 {
		out.emit(map[string]any{"event": "error", "message": "usage: dad-bridge serve|fetch|write-private|open|git|check-agent|list-models|memory|title|doctor|toolsets|skills|oauth|chatgpt|copy-self|browser-install|agent-tools|script-tools|web-search|search-test|canvas-tools|canvas-read|canvas-call|instructions|instruction-tools|version"})
		os.Exit(2)
	}
	switch os.Args[1] {
	case "serve":
		os.Exit(runServe(os.Stdin, out))
	case "fetch":
		os.Exit(runFetch(os.Args[2:], os.Stdin, out))
	case "write-private":
		os.Exit(runWritePrivate(os.Args[2:], os.Stdin, out))
	case "open":
		os.Exit(runOpen(os.Stdin, out))
	case "git":
		os.Exit(runGit(os.Args[2:], os.Stdin, out))
	case "check-agent":
		os.Exit(runCheckAgent(os.Stdin, out))
	case "list-models":
		os.Exit(runListModels(os.Stdin, out))
	case "memory":
		os.Exit(runMemory(os.Stdin, out))
	case "title":
		os.Exit(runTitle(os.Stdin, out))
	case "doctor":
		os.Exit(runDoctor(os.Stdin, out))
	case "toolsets":
		os.Exit(runToolsets(os.Stdin, out))
	case "skills":
		os.Exit(runSkills(os.Stdin, out))
	case "oauth":
		os.Exit(runOAuth(os.Stdin, out))
	case "chatgpt":
		os.Exit(runChatGPT(os.Stdin, out))
	case "copy-self":
		os.Exit(runCopySelf(os.Args[2:], out))
	case "browser-install":
		os.Exit(runBrowserInstall(os.Args[2:], out))
	case "agent-tools":
		os.Exit(runAgentTools(os.Stdin, os.Stdout))
	case "script-tools":
		os.Exit(runScriptTools(os.Args[2:], os.Stdin, os.Stdout))
	case "web-search":
		os.Exit(runWebSearch(os.Stdin, os.Stdout))
	case "canvas-tools":
		os.Exit(runCanvasTools(os.Stdin, os.Stdout))
	case "instructions":
		os.Exit(runInstructionsHook(os.Stdin, os.Stdout))
	case "instruction-tools":
		os.Exit(runInstructionTools(os.Stdin, os.Stdout))
	case "canvas-call":
		os.Exit(runCanvasCall(os.Stdin, newEmitter(os.Stdout)))
	case "canvas-read":
		os.Exit(runCanvasRead(os.Stdin, newEmitter(os.Stdout)))
	case "search-test":
		os.Exit(runSearchTest(os.Stdin, out))
	case "version":
		out.emit(map[string]any{"version": version})
	default:
		out.emit(map[string]any{"event": "error", "message": "unknown command " + os.Args[1]})
		os.Exit(2)
	}
}

// emitter writes one JSON object per line. Writes are serialised.
type emitter struct {
	mu sync.Mutex
	w  io.Writer
}

func newEmitter(w io.Writer) *emitter { return &emitter{w: w} }

func (e *emitter) emit(v any) {
	b := asciiJSON(v)
	e.mu.Lock()
	defer e.mu.Unlock()
	_, _ = e.w.Write(append(b, '\n'))
}

func (e *emitter) fail(format string, args ...any) int {
	e.emit(map[string]any{"event": "error", "message": fmt.Sprintf(format, args...)})
	return 1
}

// asciiJSON marshals v and escapes every non-ASCII character as \uXXXX (surrogate pairs above
// U+FFFF). Neutralino corrupts multi-byte characters that are split across output chunks.
func asciiJSON(v any) []byte {
	raw, err := json.Marshal(v)
	if err != nil {
		raw, _ = json.Marshal(map[string]string{"event": "error", "message": "internal: " + err.Error()})
	}
	var b bytes.Buffer
	for _, r := range string(raw) {
		switch {
		case r < 0x80:
			b.WriteByte(byte(r))
		case r <= 0xFFFF:
			fmt.Fprintf(&b, `\u%04x`, r)
		default:
			r1, r2 := utf16.EncodeRune(r)
			fmt.Fprintf(&b, `\u%04x\u%04x`, r1, r2)
		}
	}
	return b.Bytes()
}

// runWritePrivate writes stdin to --out with mode 0600: temp file in the same folder + rename.
func runWritePrivate(args []string, stdin io.Reader, out *emitter) int {
	fs := flag.NewFlagSet("write-private", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	path := fs.String("out", "", "absolute path of the file to write")
	if err := fs.Parse(args); err != nil {
		return out.fail("write-private: %v", err)
	}
	if !filepath.IsAbs(*path) {
		return out.fail("write-private: --out must be an absolute path")
	}
	data, err := io.ReadAll(stdin)
	if err != nil {
		return out.fail("write-private: reading stdin: %v", err)
	}
	if err := writePrivate(*path, data); err != nil {
		return out.fail("write-private: %v", err)
	}
	out.emit(map[string]any{"event": "done"})
	return 0
}

// renameFile is os.Rename; tests replace it.
var renameFile = os.Rename

// removeStalePrivate deletes temporary key files that a killed earlier run left behind. Files
// younger than a minute may belong to a writer that is still running.
func removeStalePrivate(dir string) {
	matches, _ := filepath.Glob(filepath.Join(dir, ".dad-private-*"))
	for _, m := range matches {
		if st, err := os.Stat(m); err == nil && time.Since(st.ModTime()) > time.Minute {
			_ = os.Remove(m)
		}
	}
}

func writePrivate(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	removeStalePrivate(dir)
	f, err := os.CreateTemp(dir, ".dad-private-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(tmp)
		}
	}()
	if err := f.Chmod(0o600); err != nil && !isWindows() {
		_ = f.Close()
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	// Windows refuses the rename while another process (docker-agent, an editor) has the
	// target open; that is usually brief.
	for attempt := 1; ; attempt++ {
		err = renameFile(tmp, path)
		if err == nil || attempt == 5 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if err != nil {
		return err
	}
	ok = true
	return nil
}

// runCopySelf copies this executable to --out (an absolute path) through a temporary file and a
// rename, with mode 0755. DAD uses it for DAD_HOME/bin/mcp-<sha12>/dad-mcp[.exe], the stable command
// name agent files use for DAD's MCP servers. An existing file of the same size is kept.
func runCopySelf(args []string, out *emitter) int {
	fs := flag.NewFlagSet("copy-self", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	dest := fs.String("out", "", "absolute path")
	if err := fs.Parse(args); err != nil || !filepath.IsAbs(*dest) {
		return out.fail("copy-self: --out must be an absolute path")
	}
	self, err := os.Executable()
	if err != nil {
		return out.fail("copy-self: %v", err)
	}
	src, err := os.Open(self)
	if err != nil {
		return out.fail("copy-self: %v", err)
	}
	defer src.Close()
	st, _ := src.Stat()
	if d, err := os.Stat(*dest); err == nil && st != nil && d.Size() == st.Size() {
		out.emit(map[string]any{"event": "done"})
		return 0
	}
	if err := os.MkdirAll(filepath.Dir(*dest), 0o755); err != nil {
		return out.fail("copy-self: %v", err)
	}
	if err := writeExtracted(src, *dest, 0o755); err != nil {
		return out.fail("copy-self: %v", err)
	}
	out.emit(map[string]any{"event": "done"})
	return 0
}
