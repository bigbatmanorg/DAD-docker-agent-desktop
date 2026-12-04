package main

// Script tools (roadmap 0.8 milestone 17, architecture section 3.4j): one uv script per tool in
// DAD_HOME/tools/<group>/<tool>.py, served by `dad-mcp script-tools --group <group>` as an MCP
// server. A tool's contract is the `# /// dad-tool` block of its file (JSON); the arguments reach
// the script as JSON on stdin, never on a command line (CLAUDE.md rule 6).

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// toolSpec is the JSON of a `# /// dad-tool` block.
type toolSpec struct {
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
	Timeout     int            `json:"timeout,omitempty"` // seconds, default 60, at most 600
	Env         []string       `json:"env,omitempty"`     // names of keys from DAD_HOME/.env
}

const (
	defaultToolTimeout = 60
	maxToolTimeout     = 600
	toolOutputLimit    = 100 * 1024
)

var groupNameRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

// scriptBlock returns the content of the PEP 723 block of the given type (comment prefixes
// removed), or ok false. A block ends at the first `# ///` line after its start.
func scriptBlock(text, typ string) (string, bool) {
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for i, l := range lines {
		if strings.TrimRight(l, " \t") != "# /// "+typ {
			continue
		}
		var body []string
		for _, c := range lines[i+1:] {
			c = strings.TrimRight(c, " \t")
			if c == "# ///" {
				return strings.Join(body, "\n"), true
			}
			switch {
			case c == "#":
				body = append(body, "")
			case strings.HasPrefix(c, "# "):
				body = append(body, c[2:])
			default:
				return "", false
			}
		}
		return "", false
	}
	return "", false
}

// parseToolScript checks a tool file and returns its contract.
func parseToolScript(text string) (toolSpec, error) {
	var spec toolSpec
	norm := strings.ReplaceAll(text, "\r\n", "\n")
	if strings.Contains(norm, "# ///\n# /// ") {
		return spec, errors.New("put an empty line between the `# /// script` and `# /// dad-tool` blocks (uv reads two adjacent blocks as one)")
	}
	block, ok := scriptBlock(norm, "dad-tool")
	if !ok {
		return spec, errors.New("the file needs a `# /// dad-tool` block with JSON: {\"description\", \"parameters\"}, ended by `# ///`")
	}
	if err := json.Unmarshal([]byte(block), &spec); err != nil {
		return spec, fmt.Errorf("the dad-tool block is not valid JSON: %v", err)
	}
	if strings.TrimSpace(spec.Description) == "" {
		return spec, errors.New("the dad-tool block needs a description")
	}
	if spec.Parameters == nil {
		spec.Parameters = map[string]any{"type": "object", "properties": map[string]any{}}
	}
	if t, _ := spec.Parameters["type"].(string); t != "object" {
		return spec, errors.New(`"parameters" must be a JSON Schema with "type": "object"`)
	}
	if spec.Timeout < 0 || spec.Timeout > maxToolTimeout {
		return spec, fmt.Errorf("timeout must be between 1 and %d seconds", maxToolTimeout)
	}
	for _, n := range spec.Env {
		if !secretNameRe.MatchString(n) {
			return spec, fmt.Errorf("env name %q: upper-case letters, digits and _", n)
		}
	}
	return spec, nil
}

type groupTool struct {
	Name string
	Path string
	Spec toolSpec
	Err  error
}

// groupTools lists the tools of one group folder, sorted by name. A broken file is listed with
// its error, so the model and the user can see why it is missing.
func groupTools(dir string) []groupTool {
	entries, _ := os.ReadDir(dir)
	var out []groupTool
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".py") {
			continue
		}
		name = strings.TrimSuffix(name, ".py")
		if !toolNameRe.MatchString(name) {
			continue
		}
		p := filepath.Join(dir, e.Name())
		raw, err := os.ReadFile(p)
		t := groupTool{Name: name, Path: p, Err: err}
		if err == nil {
			t.Spec, t.Err = parseToolScript(string(raw))
		}
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// toolRunner runs scripts with uv. uv's cache and Python are kept under DAD_HOME.
type toolRunner struct {
	UV        string
	EnvFile   string
	CacheDir  string
	PythonDir string
	// Fetch, when set, downloads and checks uv into UV's folder when it is missing (try_tool, which
	// may run before the first tool group made the window install uv).
	Fetch *pinnedAsset
}

// pinnedAsset is one platform's entry of src/tools.lock.json, passed by the window.
type pinnedAsset struct {
	Name    string `json:"name"`
	URL     string `json:"url"`
	SHA256  string `json:"sha256"`
	Extract string `json:"extract"`
}

// ensureUV downloads the pinned uv next to r.UV when it is missing and Fetch is set.
func (r toolRunner) ensureUV() error {
	const missing = "uv is not installed yet: DAD installs it when the first tool group exists; restart the folder's runtime"
	if r.UV != "" {
		if _, err := os.Stat(r.UV); err == nil {
			return nil
		}
	}
	if r.UV == "" || r.Fetch == nil {
		return errors.New(missing)
	}
	if filepath.Base(r.UV) != r.Fetch.Extract || strings.ContainsAny(r.Fetch.Name, `/\`) {
		return errors.New(missing)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	archive := filepath.Join(filepath.Dir(r.UV), r.Fetch.Name)
	if err := fetchFile(ctx, httpsClient(fetchClient), r.Fetch.URL, r.Fetch.SHA256, archive, 0o644, nil); err != nil {
		return fmt.Errorf("could not download uv: %v", err)
	}
	if err := extractMember(archive, r.Fetch.Extract, 0o755); err != nil {
		return fmt.Errorf("could not unpack uv: %v", err)
	}
	return nil
}

// run starts `uv run --no-project --quiet --script <file>` in dir with args on stdin. The result is
// stdout; a non-zero exit, a timeout or no uv is an error carrying the end of stderr.
func (r toolRunner) run(file, dir string, spec toolSpec, args []byte) (string, error) {
	if err := r.ensureUV(); err != nil {
		return "", err
	}
	timeout := spec.Timeout
	if timeout == 0 {
		timeout = defaultToolTimeout
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeout)*time.Second)
	defer cancel()
	cmd := exec.Command(r.UV, "run", "--no-project", "--quiet", "--script", file)
	cmd.Dir = dir
	env, err := r.env(spec.Env)
	if err != nil {
		return "", err
	}
	cmd.Env = env
	cmd.Stdin = bytes.NewReader(args)
	var stdout, stderr limitedBuffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	prepareToolProc(cmd)
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("could not start uv: %v", err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	var waitErr error
	timedOut := false
	select {
	case waitErr = <-done:
	case <-ctx.Done():
		timedOut = true
		killToolTree(cmd)
		select {
		case waitErr = <-done:
		case <-time.After(5 * time.Second):
		}
	}
	secrets := envSecrets(r.EnvFile)
	errText := redact(lastLines(stderr.String(), 15), secrets)
	if timedOut {
		return "", fmt.Errorf("the tool did not finish within %d s and was stopped\n%s", timeout, errText)
	}
	if waitErr != nil {
		return "", fmt.Errorf("the tool failed (%v)\n%s", waitErr, errText)
	}
	out := redact(stdout.String(), secrets)
	if len(out) > toolOutputLimit {
		out = out[:toolOutputLimit] + "\n[output cut at 100 KB]"
	}
	if strings.TrimSpace(out) == "" {
		out = "(no output)"
	}
	return out, nil
}

// env is this process's environment without DAD's own variables, plus uv's folders and the keys
// the tool declared (read from DAD_HOME/.env; a missing one is an error naming it).
func (r toolRunner) env(names []string) ([]string, error) {
	extra := map[string]string{
		"UV_CACHE_DIR":          r.CacheDir,
		"UV_PYTHON_INSTALL_DIR": r.PythonDir,
		"UV_NO_CONFIG":          "1",
		"UV_NO_PROGRESS":        "1",
		"PYTHONIOENCODING":      "utf-8",
	}
	for _, n := range names {
		v := ""
		if r.EnvFile != "" {
			v, _ = readEnvValue(r.EnvFile, n)
		}
		if v == "" {
			return nil, fmt.Errorf("the key %s is not saved; ask the builder to add it (need_secret) or add it in Settings", n)
		}
		extra[n] = v
	}
	var env []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		ku := strings.ToUpper(k)
		if strings.HasPrefix(ku, "DAD_") || strings.HasPrefix(ku, "UV_") {
			continue
		}
		if _, ok := extra[k]; ok {
			continue
		}
		env = append(env, kv)
	}
	for k, v := range extra {
		if v != "" {
			env = append(env, k+"="+v)
		}
	}
	return env, nil
}

// runScriptTools implements `dad-mcp script-tools --group <name>`: the MCP server of one group.
func runScriptTools(args []string, stdin io.Reader, stdout io.Writer) int {
	if len(args) != 2 || args[0] != "--group" || !groupNameRe.MatchString(args[1]) {
		fmt.Fprintln(os.Stderr, "usage: dad-mcp script-tools --group <name>")
		return 2
	}
	toolsDir := os.Getenv("DAD_TOOLS_DIR")
	if !filepath.IsAbs(toolsDir) {
		fmt.Fprintln(os.Stderr, "script-tools: DAD_TOOLS_DIR must be set")
		return 1
	}
	group := args[1]
	dir := filepath.Join(toolsDir, group)
	runner := runnerFromEnv()
	cwd, _ := os.Getwd()
	tools := func() []mcpTool {
		var list []mcpTool
		for _, t := range groupTools(dir) {
			if t.Err != nil {
				continue
			}
			t := t
			list = append(list, mcpTool{
				Name: t.Name, Description: t.Spec.Description, Schema: t.Spec.Parameters,
				Call: func(raw json.RawMessage) (string, error) {
					return runner.run(t.Path, cwd, t.Spec, raw)
				},
			})
		}
		return list
	}
	s := &mcpServer{name: "dad-tools-" + group, w: stdout, tools: tools}
	s.serve(stdin)
	return 0
}

func runnerFromEnv() toolRunner {
	return toolRunner{
		UV:        os.Getenv("DAD_UV"),
		EnvFile:   os.Getenv("DAD_ENV_FILE"),
		CacheDir:  os.Getenv("DAD_UV_CACHE"),
		PythonDir: os.Getenv("DAD_UV_PYTHON"),
	}
}

// ---- the builder's script tools ----

func (b *builder) scriptBuilderTools() []mcpTool {
	return []mcpTool{
		{Name: "list_tool_groups", ReadOnly: true, Description: "List the user's script tool groups with their tools and which agents use each group.", Schema: schema(nil), Call: b.listToolGroups},
		{Name: "read_tool", ReadOnly: true, Description: "Read the script of a published tool.", Schema: schema(map[string][2]string{"group": {"string", "group name"}, "name": {"string", "tool name"}}, "group", "name"), Call: b.readTool},
		{Name: "read_script", ReadOnly: true, Description: "Read a file inside this chat's folder, for example a script written in this or another chat, to publish it as a tool.", Schema: schema(map[string][2]string{"path": {"string", "path inside the folder (relative or absolute)"}}, "path"), Call: b.readScript},
		{Name: "stage_group", Description: "Stage a new tool group (or a new description). Tools are grouped so an agent loads only the groups it needs.", Schema: schema(map[string][2]string{"group": {"string", "lower-case name with dashes"}, "description": {"string", "what the group's tools are for"}}, "group", "description"), Call: b.stageGroup},
		{Name: "stage_tool", Description: "Check and stage a script tool: a uv script with a `# /// script` block (dependencies), an empty line, then a `# /// dad-tool` block holding JSON {\"description\", \"parameters\" (JSON Schema, type object), \"timeout\" (s, optional), \"env\" (key names, optional)}. The script reads its arguments as JSON from stdin and prints the result.", Schema: schema(map[string][2]string{
			"group": {"string", "group name"}, "name": {"string", "tool name: lower case, digits and _"}, "text": {"string", "the complete script"}, "summary": {"string", "one line: what changes"},
		}, "group", "name", "text", "summary"), Call: b.stageTool},
		{Name: "delete_tool", Description: "Stage the removal of a published tool.", Schema: schema(map[string][2]string{"group": {"string", "group name"}, "name": {"string", "tool name"}}, "group", "name"), Call: b.deleteTool},
		{Name: "try_tool", Description: "Run a staged or published tool once with the given arguments and return its output. This runs code on the user's computer, so the user is asked first.", Schema: map[string]any{
			"type": "object", "required": []string{"group", "name"},
			"properties": map[string]any{
				"group": map[string]any{"type": "string"}, "name": map[string]any{"type": "string"},
				"args": map[string]any{"type": "object", "description": "the tool's arguments"},
			},
		}, Call: b.tryTool},
	}
}

func (b *builder) listToolGroups(json.RawMessage) (string, error) {
	entries, _ := os.ReadDir(b.cfg.ToolsDir)
	usage := b.groupUsage()
	var sb strings.Builder
	for _, e := range entries {
		if !e.IsDir() || !groupNameRe.MatchString(e.Name()) {
			continue
		}
		desc := ""
		if raw, err := os.ReadFile(filepath.Join(b.cfg.ToolsDir, e.Name(), "group.json")); err == nil {
			var g struct{ Description string }
			_ = json.Unmarshal(raw, &g)
			desc = g.Description
		}
		fmt.Fprintf(&sb, "- group %s%s; used by: %s\n", e.Name(), prefixed(": ", desc), orNone(usage[e.Name()]))
		for _, t := range groupTools(filepath.Join(b.cfg.ToolsDir, e.Name())) {
			if t.Err != nil {
				fmt.Fprintf(&sb, "  - %s (broken: %v)\n", t.Name, t.Err)
			} else {
				fmt.Fprintf(&sb, "  - %s: %s\n", t.Name, t.Spec.Description)
			}
		}
	}
	if sb.Len() == 0 {
		return "No tool groups yet. An agent uses a group with the toolset:\n" + groupToolsetHint("<group>"), nil
	}
	sb.WriteString("\nAn agent uses a group with the toolset:\n" + groupToolsetHint("<group>"))
	return sb.String(), nil
}

func orNone(s []string) string {
	if len(s) == 0 {
		return "no agent"
	}
	return strings.Join(s, ", ")
}

// groupToolsetHint is the YAML that attaches a group to an agent.
func groupToolsetHint(group string) string {
	return "  - type: mcp\n    command: dad-mcp\n    args: [script-tools, --group, " + group + "]\n    defer: true   # optional: tools are loaded only when needed\n"
}

var groupArgRe = regexp.MustCompile(`script-tools\s*,\s*--group\s*,\s*["']?([a-z][a-z0-9-]*)`)

// groupUsage maps a group to the agents whose files name it.
func (b *builder) groupUsage() map[string][]string {
	out := map[string][]string{}
	names := make([]string, 0, len(b.cfg.Layers))
	for n := range b.cfg.Layers {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		raw, err := os.ReadFile(filepath.Join(b.cfg.AgentsDir, n+".yaml"))
		if err != nil {
			continue
		}
		for _, m := range groupArgRe.FindAllStringSubmatch(string(raw), -1) {
			out[m[1]] = append(out[m[1]], n)
		}
	}
	return out
}

func (b *builder) toolPath(group, name string) (string, error) {
	if !groupNameRe.MatchString(group) {
		return "", errors.New("group: lower-case letters, digits and -, starting with a letter")
	}
	if !toolNameRe.MatchString(name) {
		return "", errors.New("name: lower-case letters, digits and _, starting with a letter")
	}
	return filepath.Join(b.cfg.ToolsDir, group, name+".py"), nil
}

func (b *builder) readTool(raw json.RawMessage) (string, error) {
	var a struct{ Group, Name string }
	if err := decodeArgs(raw, &a); err != nil {
		return "", err
	}
	p, err := b.toolPath(a.Group, a.Name)
	if err != nil {
		return "", err
	}
	text, err := os.ReadFile(p)
	if err != nil {
		return "", fmt.Errorf("no tool %s in group %s", a.Name, a.Group)
	}
	return string(text), nil
}

func (b *builder) readScript(raw json.RawMessage) (string, error) {
	var a struct{ Path string }
	if err := decodeArgs(raw, &a); err != nil {
		return "", err
	}
	p := a.Path
	if !filepath.IsAbs(p) {
		p = filepath.Join(b.cfg.Folder, p)
	}
	p = filepath.Clean(p)
	root := filepath.Clean(b.cfg.Folder)
	rel, err := filepath.Rel(root, p)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errors.New("only files inside this chat's folder can be read")
	}
	if real, err := filepath.EvalSymlinks(p); err == nil {
		realRoot, _ := filepath.EvalSymlinks(root)
		if r2, err := filepath.Rel(realRoot, real); err != nil || strings.HasPrefix(r2, "..") {
			return "", errors.New("only files inside this chat's folder can be read")
		}
	}
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		return "", fmt.Errorf("no file %s", a.Path)
	}
	if st.Size() > 256*1024 {
		return "", errors.New("the file is larger than 256 KB")
	}
	text, err := os.ReadFile(p)
	if err != nil {
		return "", err
	}
	return string(text), nil
}

func (b *builder) stageGroup(raw json.RawMessage) (string, error) {
	var a struct{ Group, Description string }
	if err := decodeArgs(raw, &a); err != nil {
		return "", err
	}
	if !groupNameRe.MatchString(a.Group) {
		return "", errors.New("group: lower-case letters, digits and -, starting with a letter, at most 32 characters")
	}
	if a.Group == canvasToolGroup {
		return "", errors.New("the group name canvas is reserved for an app canvas's own tools (tools/<name>.py inside the canvas)")
	}
	if strings.TrimSpace(a.Description) == "" {
		return "", errors.New("a description is needed")
	}
	body, _ := json.MarshalIndent(map[string]string{"description": strings.TrimSpace(a.Description)}, "", "  ")
	if err := b.stage(pendingChange{Kind: "group", Name: a.Group, Summary: a.Description}, append(body, '\n')); err != nil {
		return "", err
	}
	return "Staged group " + a.Group + ". Attach it to an agent with:\n" + groupToolsetHint(a.Group), nil
}

func (b *builder) stageTool(raw json.RawMessage) (string, error) {
	var a struct{ Group, Name, Text, Summary string }
	if err := decodeArgs(raw, &a); err != nil {
		return "", err
	}
	if _, err := b.toolPath(a.Group, a.Name); err != nil {
		return "", err
	}
	spec, err := parseToolScript(a.Text)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(filepath.Join(b.cfg.ToolsDir, a.Group)); err != nil && !b.groupStaged(a.Group) {
		return "", fmt.Errorf("group %s does not exist: stage it first with stage_group", a.Group)
	}
	if err := b.stage(pendingChange{Kind: "tool", Group: a.Group, Name: a.Name, Summary: a.Summary}, []byte(a.Text)); err != nil {
		return "", err
	}
	msg := "Staged tool " + a.Name + " in group " + a.Group + ". Try it with try_tool before the user applies it."
	for _, n := range spec.Env {
		if b.cfg.Engine.EnvFile == "" {
			msg += "\nIt needs the key " + n + ": call need_secret."
			continue
		}
		if _, err := readEnvValue(b.cfg.Engine.EnvFile, n); err != nil {
			msg += "\nIt needs the key " + n + ": call need_secret."
		}
	}
	return msg, nil
}

func (b *builder) groupStaged(group string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	m, _ := b.readManifest()
	for _, c := range m.Changes {
		if c.Kind == "group" && c.Name == group && !c.Delete {
			return true
		}
	}
	return false
}

func (b *builder) deleteTool(raw json.RawMessage) (string, error) {
	var a struct{ Group, Name string }
	if err := decodeArgs(raw, &a); err != nil {
		return "", err
	}
	p, err := b.toolPath(a.Group, a.Name)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(p); err != nil {
		return "", fmt.Errorf("no tool %s in group %s", a.Name, a.Group)
	}
	if err := b.stage(pendingChange{Kind: "tool", Group: a.Group, Name: a.Name, Delete: true}, nil); err != nil {
		return "", err
	}
	return "Staged the removal of " + a.Name + ".", nil
}

// tryTool runs the staged version of a tool if there is one, else the published one.
func (b *builder) tryTool(raw json.RawMessage) (string, error) {
	var a struct {
		Group, Name string
		Args        json.RawMessage
	}
	if err := decodeArgs(raw, &a); err != nil {
		return "", err
	}
	published, err := b.toolPath(a.Group, a.Name)
	if err != nil {
		return "", err
	}
	file := published
	staged := filepath.Join(b.filesDir(), "tool-"+a.Group+"-"+a.Name+".txt")
	if text, err := os.ReadFile(staged); err == nil {
		dir := filepath.Join(b.cfg.PendingDir, "try")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return "", err
		}
		file = filepath.Join(dir, a.Name+".py")
		if err := os.WriteFile(file, text, 0o644); err != nil {
			return "", err
		}
	}
	text, err := os.ReadFile(file)
	if err != nil {
		return "", fmt.Errorf("no tool %s in group %s", a.Name, a.Group)
	}
	spec, err := parseToolScript(string(text))
	if err != nil {
		return "", err
	}
	args := []byte(a.Args)
	if len(args) == 0 || string(args) == "null" {
		args = []byte("{}")
	}
	r := toolRunner{UV: b.cfg.UV, EnvFile: b.cfg.Engine.EnvFile, CacheDir: filepath.Join(b.cfg.Home, "engine", "uv-cache"), PythonDir: filepath.Join(b.cfg.Home, "engine", "uv-python"), Fetch: b.cfg.UVAsset}
	return r.run(file, b.cfg.Folder, spec, args)
}
