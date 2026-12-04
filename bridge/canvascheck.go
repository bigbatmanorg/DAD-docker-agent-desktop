package main

// Self-contained, checked app canvas (roadmap milestone 25, architecture section 3.4m):
//
//   - A canvas may hold its own script tools in tools/<name>.py (milestone 17's format); an app
//     names them canvas/<name>. "canvas" is therefore a reserved tool group name.
//   - check_canvas (in `dad-mcp canvas-tools`) runs the canvas's own Query tools once and answers
//     "ok" with their real output, or a numbered list of exact problems, so even a weak model can
//     loop write → check → fix. It runs without asking (rule 9 exception, decided by the user on
//     2026-12-04): it runs only scripts of the canvas, which reached it through an approved write,
//     and never a tool that a Mutation uses. The full grammar check stays in the window.
//   - write_canvas_file refuses a CANVAS.md whose tools list names a tool DAD does not have.

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

const (
	canvasToolGroup  = "canvas"
	canvasAppFile    = "app.openui"
	checkOutputLimit = 4 * 1024
)

var canvasListedToolRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}/[a-z][a-z0-9_]{0,47}$`)

// readCanvasTool reads <canvasDir>/tools/<name>.py, refusing links below the canvas folder.
func readCanvasTool(canvasDir, name string) (string, []byte, error) {
	missing := fmt.Errorf("there is no canvas tool %s/%s (no file tools/%s.py in this canvas)", canvasToolGroup, name, name)
	if !toolNameRe.MatchString(name) {
		return "", nil, missing
	}
	rel := filepath.Join(filepath.Base(canvasDir), "tools", name+".py")
	if err := noLinks(filepath.Dir(canvasDir), rel); err != nil {
		return "", nil, err
	}
	path := filepath.Join(canvasDir, "tools", name+".py")
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", nil, missing
	}
	return path, raw, nil
}

// canvasToolList reads `tools: [a/b, c/d]` from CANVAS.md's frontmatter; ok false without the key.
func canvasToolList(text string) (tools []string, ok bool) {
	text = strings.TrimPrefix(text, "\ufeff")
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	if len(lines) == 0 || strings.TrimSpace(lines[0]) != "---" {
		return nil, false
	}
	for _, l := range lines[1:] {
		if strings.TrimSpace(l) == "---" {
			break
		}
		k, v, found := strings.Cut(l, ":")
		if !found || strings.TrimSpace(k) != "tools" {
			continue
		}
		v = strings.TrimSpace(v)
		v = strings.TrimSuffix(strings.TrimPrefix(v, "["), "]")
		for _, p := range strings.Split(v, ",") {
			p = strings.Trim(strings.TrimSpace(p), `"'`)
			if p != "" {
				tools = append(tools, p)
			}
		}
		return tools, true
	}
	return nil, false
}

// toolProblem says why a listed tool cannot be called by an app, or "" when it can. canvasDir ""
// skips canvas/<name> (write_canvas_file: the script may be written after CANVAS.md).
func (c *canvasTools) toolProblem(tool, canvasDir string) string {
	if tool == canvasSearchTool {
		return ""
	}
	allowed := fmt.Sprintf("an app can call its own tools (canvas/<name>: write tools/<name>.py in this canvas), %s, or the user's script tools (app_canvas_guide lists them)", canvasSearchTool)
	if !canvasListedToolRe.MatchString(tool) {
		return fmt.Sprintf("%q is not a tool name: %s", tool, allowed)
	}
	group, name, _ := strings.Cut(tool, "/")
	if group == canvasToolGroup {
		if canvasDir == "" {
			return ""
		}
		_, raw, err := readCanvasTool(canvasDir, name)
		if err != nil {
			return err.Error()
		}
		if _, err := parseToolScript(string(raw)); err != nil {
			return fmt.Sprintf("tools/%s.py: %v", name, err)
		}
		return ""
	}
	if c.ToolsDir == "" {
		return ""
	}
	raw, err := os.ReadFile(filepath.Join(c.ToolsDir, group, name+".py"))
	if err != nil {
		return fmt.Sprintf("%s is not a tool DAD has: %s", tool, allowed)
	}
	if _, err := parseToolScript(string(raw)); err != nil {
		return fmt.Sprintf("the script tool %s is broken: %v", tool, err)
	}
	return ""
}

// ---- a small reader of openui-lang, enough to find names, tools, arguments and field reads ----

type olTok struct {
	kind byte // 'i' identifier, '$' state, '@' builtin, 's' string, 'n' number, 'p' punctuation
	text string
	line int
}

func olLex(src string) ([]olTok, error) {
	var toks []olTok
	line := 1
	isID := func(r byte) bool {
		return r == '_' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9'
	}
	for i := 0; i < len(src); {
		ch := src[i]
		switch {
		case ch == '\n':
			toks = append(toks, olTok{'p', "\n", line})
			line++
			i++
		case ch == ' ' || ch == '\t' || ch == '\r':
			i++
		case ch == '"':
			j := i + 1
			for j < len(src) && src[j] != '"' {
				if src[j] == '\\' {
					j++
				}
				if j < len(src) && src[j] == '\n' {
					return nil, fmt.Errorf("line %d: a string is not closed", line)
				}
				j++
			}
			if j >= len(src) {
				return nil, fmt.Errorf("line %d: a string is not closed", line)
			}
			s, err := strconv.Unquote(src[i : j+1])
			if err != nil {
				s = src[i+1 : j]
			}
			toks = append(toks, olTok{'s', s, line})
			i = j + 1
		case ch >= '0' && ch <= '9':
			j := i
			for j < len(src) && (src[j] >= '0' && src[j] <= '9' || src[j] == '.') {
				j++
			}
			toks = append(toks, olTok{'n', src[i:j], line})
			i = j
		case ch == '$' || ch == '@' || isID(ch):
			j := i + 1
			for j < len(src) && isID(src[j]) {
				j++
			}
			kind := byte('i')
			if ch == '$' || ch == '@' {
				kind = ch
			}
			toks = append(toks, olTok{kind, src[i:j], line})
			i = j
		default:
			toks = append(toks, olTok{'p', string(ch), line})
			i++
		}
	}
	return toks, nil
}

type olStmt struct {
	id   string
	line int
	expr []olTok
}

// olStatements splits a program into `name = expression` statements (a newline inside brackets
// continues the statement).
func olStatements(toks []olTok) ([]olStmt, []string) {
	var stmts []olStmt
	var problems []string
	var cur []olTok
	depth := 0
	flush := func() {
		if len(cur) == 0 {
			return
		}
		if len(cur) < 3 || (cur[0].kind != 'i' && cur[0].kind != '$') || cur[1].text != "=" {
			problems = append(problems, fmt.Sprintf("line %d: a statement must be `name = expression`", cur[0].line))
		} else {
			stmts = append(stmts, olStmt{id: cur[0].text, line: cur[0].line, expr: cur[2:]})
		}
		cur = nil
	}
	for _, t := range toks {
		if t.kind == 'p' {
			switch t.text {
			case "(", "[", "{":
				depth++
			case ")", "]", "}":
				depth--
			case "\n":
				if depth <= 0 {
					depth = 0
					flush()
				}
				continue
			}
		}
		cur = append(cur, t)
	}
	flush()
	return stmts, problems
}

// olArgs splits the argument list of the call that starts at toks[0] (a name and "(").
func olArgs(toks []olTok) [][]olTok {
	if len(toks) < 2 || toks[1].text != "(" {
		return nil
	}
	var args [][]olTok
	var cur []olTok
	depth := 0
	for _, t := range toks[2:] {
		if t.kind == 'p' {
			switch t.text {
			case "(", "[", "{":
				depth++
			case ")", "]", "}":
				if depth == 0 {
					if len(cur) > 0 {
						args = append(args, cur)
					}
					return args
				}
				depth--
			case ",":
				if depth == 0 {
					args = append(args, cur)
					cur = nil
					continue
				}
			}
		}
		cur = append(cur, t)
	}
	return args
}

// olValue turns literal tokens into a JSON value; a $variable takes its declared default.
func olValue(toks []olTok, defaults map[string]any) (any, error) {
	v, rest, err := olParseValue(toks, defaults)
	if err == nil && len(rest) > 0 {
		err = errors.New("not a plain value")
	}
	return v, err
}

func olParseValue(toks []olTok, defaults map[string]any) (any, []olTok, error) {
	if len(toks) == 0 {
		return nil, nil, errors.New("missing value")
	}
	t := toks[0]
	switch {
	case t.kind == 's':
		return t.text, toks[1:], nil
	case t.kind == 'n':
		f, err := strconv.ParseFloat(t.text, 64)
		return f, toks[1:], err
	case t.kind == 'p' && t.text == "-" && len(toks) > 1 && toks[1].kind == 'n':
		f, err := strconv.ParseFloat(toks[1].text, 64)
		return -f, toks[2:], err
	case t.kind == 'i' && (t.text == "true" || t.text == "false"):
		return t.text == "true", toks[1:], nil
	case t.kind == 'i' && t.text == "null":
		return nil, toks[1:], nil
	case t.kind == '$':
		v, ok := defaults[t.text]
		if !ok {
			return nil, nil, fmt.Errorf("%s has no plain default value", t.text)
		}
		return v, toks[1:], nil
	case t.kind == 'p' && t.text == "[":
		out := []any{}
		rest := toks[1:]
		for len(rest) > 0 && rest[0].text != "]" {
			v, r, err := olParseValue(rest, defaults)
			if err != nil {
				return nil, nil, err
			}
			out = append(out, v)
			rest = r
			if len(rest) > 0 && rest[0].text == "," {
				rest = rest[1:]
			}
		}
		if len(rest) == 0 {
			return nil, nil, errors.New("] is missing")
		}
		return out, rest[1:], nil
	case t.kind == 'p' && t.text == "{":
		out := map[string]any{}
		rest := toks[1:]
		for len(rest) > 0 && rest[0].text != "}" {
			if len(rest) < 2 || (rest[0].kind != 'i' && rest[0].kind != 's') || rest[1].text != ":" {
				return nil, nil, errors.New("an object key must be followed by :")
			}
			k := rest[0].text
			v, r, err := olParseValue(rest[2:], defaults)
			if err != nil {
				return nil, nil, err
			}
			out[k] = v
			rest = r
			if len(rest) > 0 && rest[0].text == "," {
				rest = rest[1:]
			}
		}
		if len(rest) == 0 {
			return nil, nil, errors.New("} is missing")
		}
		return out, rest[1:], nil
	}
	return nil, nil, fmt.Errorf("%q is not a plain value", t.text)
}

type olQuery struct {
	id, tool string
	line     int
	args     map[string]any
	argErr   string
}

type olProgram struct {
	stmts     []olStmt
	queries   []olQuery
	mutations map[string]bool           // tool → used by a Mutation
	tools     map[string]bool           // every tool named by Query or Mutation
	reads     map[string]map[string]int // query id → key → first line
	problems  []string
}

func analyzeOpenUI(src string) olProgram {
	p := olProgram{mutations: map[string]bool{}, tools: map[string]bool{}, reads: map[string]map[string]int{}}
	toks, err := olLex(src)
	if err != nil {
		p.problems = append(p.problems, err.Error())
		return p
	}
	p.stmts, p.problems = olStatements(toks)
	defined := map[string]bool{}
	defaults := map[string]any{}
	hasRoot := false
	for _, s := range p.stmts {
		if defined[s.id] {
			p.problems = append(p.problems, fmt.Sprintf("line %d: %s is defined twice", s.line, s.id))
		}
		defined[s.id] = true
		hasRoot = hasRoot || s.id == "root"
		if strings.HasPrefix(s.id, "$") {
			if v, err := olValue(s.expr, nil); err == nil {
				defaults[s.id] = v
			}
		}
	}
	if !hasRoot && len(p.stmts) > 0 {
		p.problems = append(p.problems, "there is no `root = Stack(...)` statement")
	}
	queryIDs := map[string]bool{}
	for _, s := range p.stmts {
		if len(s.expr) < 2 || s.expr[0].kind != 'i' || (s.expr[0].text != "Query" && s.expr[0].text != "Mutation") {
			continue
		}
		args := olArgs(s.expr)
		if len(args) == 0 || len(args[0]) != 1 || args[0][0].kind != 's' {
			p.problems = append(p.problems, fmt.Sprintf("line %d: %s: write the tool name as a string, such as \"canvas/stats\"", s.line, s.id))
			continue
		}
		tool := args[0][0].text
		p.tools[tool] = true
		if s.expr[0].text == "Mutation" {
			p.mutations[tool] = true
			continue
		}
		q := olQuery{id: s.id, tool: tool, line: s.line, args: map[string]any{}}
		if len(args) > 1 {
			v, err := olValue(args[1], defaults)
			if m, ok := v.(map[string]any); ok && err == nil {
				q.args = m
			} else if err != nil {
				q.argErr = err.Error()
			} else {
				q.argErr = "the arguments must be an object {…}"
			}
		}
		p.queries = append(p.queries, q)
		queryIDs[s.id] = true
	}
	// Loop variables of @Each are names inside their template.
	loopVars := map[string]bool{}
	for i, t := range toks {
		if t.kind == '@' && t.text == "@Each" {
			if a := olArgs(toks[i:]); len(a) > 1 && len(a[1]) == 1 && a[1][0].kind == 's' {
				loopVars[a[1][0].text] = true
			}
		}
	}
	p.problems = append(p.problems, componentProblems(p.stmts)...)
	seen := map[string]bool{}
	for _, s := range p.stmts {
		var brackets []string
		for i, t := range s.expr {
			if t.kind == 'p' {
				switch t.text {
				case "(", "[", "{":
					brackets = append(brackets, t.text)
				case ")", "]", "}":
					if len(brackets) > 0 {
						brackets = brackets[:len(brackets)-1]
					}
				}
				continue
			}
			if t.kind != 'i' && t.kind != '$' {
				continue
			}
			next := ""
			if i+1 < len(s.expr) {
				next = s.expr[i+1].text
			}
			if i > 0 && s.expr[i-1].text == "." {
				continue // a field
			}
			if next == "(" || t.text == "true" || t.text == "false" || t.text == "null" || loopVars[t.text] {
				continue
			}
			if next == ":" && len(brackets) > 0 && brackets[len(brackets)-1] == "{" {
				continue // an object key
			}
			if !defined[t.text] && !seen[t.text] {
				seen[t.text] = true
				p.problems = append(p.problems, fmt.Sprintf("line %d: %s is used but never defined", t.line, t.text))
			}
			if queryIDs[t.text] && next == "." && i+2 < len(s.expr) && s.expr[i+2].kind == 'i' {
				key := s.expr[i+2].text
				if p.reads[t.text] == nil {
					p.reads[t.text] = map[string]int{}
				}
				if _, ok := p.reads[t.text][key]; !ok {
					p.reads[t.text][key] = s.expr[i+2].line
				}
			}
		}
	}
	return p
}

// openuiComponents is generated from src/openui/registry.ts (npm run gen:openui): every component's
// positional props, each with its allowed values when it is a choice.
//
//go:embed openui-components.json
var openuiComponentsJSON []byte

var openuiComponents = func() map[string][][2]json.RawMessage {
	m := map[string][][2]json.RawMessage{}
	if err := json.Unmarshal(openuiComponentsJSON, &m); err != nil {
		panic(err)
	}
	return m
}()

// openuiCalls is generated the same way: the @functions and steps the window evaluates.
//
//go:embed openui-calls.json
var openuiCallsJSON []byte

var openuiCalls = func() []string {
	var l []string
	if err := json.Unmarshal(openuiCallsJSON, &l); err != nil {
		panic(err)
	}
	return l
}()

// componentProblems names unknown components and literal choices the window would refuse (GUI
// finding F6: check_canvas said ok while the window showed `Card variant "column"`), and unknown
// @functions, which the window evaluates to null (milestone 26 GUI finding G2).
func componentProblems(stmts []olStmt) []string {
	var problems []string
	for _, s := range stmts {
		for i, t := range s.expr {
			if t.kind == '@' && i+1 < len(s.expr) && s.expr[i+1].text == "(" && !slices.Contains(openuiCalls, t.text[1:]) {
				problems = append(problems, fmt.Sprintf("line %d: %s is not a built-in function, so it shows nothing; use one of @%s", t.line, t.text, strings.Join(openuiCalls, ", @")))
				continue
			}
			if t.kind != 'i' || i+1 >= len(s.expr) || s.expr[i+1].text != "(" || t.text == "Query" || t.text == "Mutation" {
				continue
			}
			props, ok := openuiComponents[t.text]
			if !ok {
				msg := fmt.Sprintf("line %d: %s is not a component; use one of the guide's components", t.line, t.text)
				if near := nearComponent(t.text); near != "" {
					msg += ", such as " + near
				}
				problems = append(problems, msg)
				continue
			}
			for j, a := range olArgs(s.expr[i:]) {
				if j >= len(props) || len(a) != 1 || a[0].kind != 's' {
					continue
				}
				var name string
				var choices []string
				_ = json.Unmarshal(props[j][0], &name)
				_ = json.Unmarshal(props[j][1], &choices)
				if len(choices) == 0 || slices.Contains(choices, a[0].text) {
					continue
				}
				problems = append(problems, fmt.Sprintf("line %d: %s's %s is %q; it must be one of \"%s\"", a[0].line, t.text, name, a[0].text, strings.Join(choices, `", "`)))
			}
		}
	}
	return problems
}

// nearComponent is a component whose name contains the unknown one or is contained in it.
func nearComponent(name string) string {
	l := strings.ToLower(name)
	best := ""
	for k := range openuiComponents {
		kl := strings.ToLower(k)
		if (strings.Contains(l, kl) || strings.Contains(kl, l)) && len(k) > len(best) {
			best = k
		}
	}
	return best
}

// ---- check_canvas ----

func (c *canvasTools) check(raw json.RawMessage) (string, error) {
	var a canvasArgs
	if err := decodeCanvasArgs(raw, &a); err != nil {
		return "", err
	}
	_, dir, err := c.find(a.Canvas, a.Layer)
	if err != nil {
		return "", err
	}
	cdir := filepath.Join(dir, a.Canvas)
	if err := noLinks(dir, a.Canvas); err != nil {
		return "", err
	}
	var problems []string
	var outputs []string
	add := func(format string, v ...any) { problems = append(problems, fmt.Sprintf(format, v...)) }

	listed := []string{}
	if main, err := os.ReadFile(filepath.Join(cdir, canvasMain)); err != nil {
		add("%s is missing: write it with kind: app and tools: [...] in its frontmatter", canvasMain)
	} else {
		_, _, kind := canvasFront(string(main))
		if kind != "app" {
			add("%s: the frontmatter needs kind: app", canvasMain)
		}
		tools, ok := canvasToolList(string(main))
		if !ok {
			add("%s: the frontmatter needs tools: [...] with every tool the app calls", canvasMain)
		}
		listed = tools
		for _, t := range tools {
			if msg := c.toolProblem(t, cdir); msg != "" {
				add("%s tools: %s", canvasMain, msg)
			}
		}
	}
	src, err := os.ReadFile(filepath.Join(cdir, canvasAppFile))
	if err != nil {
		add("%s is missing: write it with a Query of your script; check_canvas then runs the script and shows its real output (never run it with shell)", canvasAppFile)
		return checkAnswer(problems, nil), nil
	}
	prog := analyzeOpenUI(string(src))
	for _, msg := range prog.problems {
		add("%s %s", canvasAppFile, msg)
	}
	inList := map[string]bool{}
	for _, t := range listed {
		inList[t] = true
	}
	used := []string{}
	for t := range prog.tools {
		used = append(used, t)
	}
	sort.Strings(used)
	for _, t := range used {
		if !inList[t] {
			add("%s uses %s, which %s's tools list does not name: add it there", canvasAppFile, t, canvasMain)
		}
	}
	// Run each Query of the canvas's own tools once (never a tool a Mutation uses).
	type ran struct {
		out any
		err string
	}
	runs := map[string]ran{}
	for _, q := range prog.queries {
		group, name, _ := strings.Cut(q.tool, "/")
		if group != canvasToolGroup || prog.mutations[q.tool] {
			continue
		}
		if q.argErr != "" {
			add("%s line %d: %s: the Query arguments must be plain values (%s)", canvasAppFile, q.line, q.id, q.argErr)
			continue
		}
		argsJSON, _ := json.Marshal(q.args)
		key := q.tool + " " + string(argsJSON)
		r, done := runs[key]
		if !done {
			r = c.runCanvasTool(cdir, name, argsJSON)
			runs[key] = r
			if r.err != "" {
				add("%s failed: %s", q.tool, r.err)
			} else {
				outputs = append(outputs, fmt.Sprintf("%s %s printed:\n%s", q.tool, argsJSON, cutText(jsonText(r.out), checkOutputLimit)))
			}
		}
		if r.err != "" {
			continue
		}
		obj, ok := r.out.(map[string]any)
		if !ok {
			add("%s did not print one JSON object (it printed %s); print a single {…} with the keys the app reads", q.tool, oneLine(jsonText(r.out), 120))
			continue
		}
		keys := []string{}
		for k := range prog.reads[q.id] {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if _, ok := obj[k]; !ok {
				add("%s line %d reads %s.%s, but %s printed no key %q (its keys: %s)", canvasAppFile, prog.reads[q.id][k], q.id, k, q.tool, k, strings.Join(sortedKeys(obj), ", "))
			}
		}
	}
	return checkAnswer(problems, outputs), nil
}

func (c *canvasTools) runCanvasTool(cdir, name string, args []byte) (r struct {
	out any
	err string
}) {
	if c.Runner == nil {
		r.err = "this agent cannot run scripts (DAD did not pass its tool settings)"
		return
	}
	path, raw, err := readCanvasTool(cdir, name)
	if err != nil {
		r.err = err.Error()
		return
	}
	spec, err := parseToolScript(string(raw))
	if err != nil {
		r.err = fmt.Sprintf("tools/%s.py: %v", name, err)
		return
	}
	text, err := c.Runner.run(path, c.Cwd, spec, args)
	if err != nil {
		r.err = err.Error()
		return
	}
	r.out = toolOutput(text)
	return
}

// toolOutput is JSON when the text is JSON, else the text (as the window's toolResult).
func toolOutput(text string) any {
	t := strings.TrimSpace(text)
	if strings.HasPrefix(t, "{") || strings.HasPrefix(t, "[") {
		var v any
		if json.Unmarshal([]byte(t), &v) == nil {
			return v
		}
	}
	return text
}

func jsonText(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func cutText(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "\n[cut]"
}

func sortedKeys(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func checkAnswer(problems, outputs []string) string {
	if len(problems) == 0 {
		s := "ok: the canvas is complete."
		if len(outputs) > 0 {
			s += "\n\n" + strings.Join(outputs, "\n\n")
		}
		return s
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%d problem(s); fix them with write_canvas_file (the whole file) and run check_canvas again:\n", len(problems))
	for i, p := range problems {
		fmt.Fprintf(&b, "%d. %s\n", i+1, p)
	}
	// The real output helps fix the keys (GUI finding F1).
	if len(outputs) > 0 {
		b.WriteString("\n" + strings.Join(outputs, "\n\n") + "\n")
	}
	return b.String()
}
