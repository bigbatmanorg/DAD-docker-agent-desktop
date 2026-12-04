# App canvas (openui-lang with tools)

An app canvas is a small app the user opens on DAD's Canvas screen, outside any chat. It is one canvas folder, and every file in it is written with write_canvas_file:

1. `tools/<name>.py`: the backend, a Python script. The app calls it as `canvas/<name>`.
2. `app.openui`: the interface, one openui-lang program without a fence, starting with `root = Stack(...)`.
3. `CANVAS.md`: frontmatter with `kind: app` and `tools: [...]`, then a short description (shown under "About").

## The one rule

The script prints ONE JSON object. The app reads only the keys of that object: `data.key`, or `data.rows.field` for a list. Keep numbers as numbers (for bars, charts and conditions) and put text to show in its own key ("25 of 31 GB"). Never type data into the app.

## Steps

1. Write `tools/<name>.py`. Use Python's standard library (add a `# /// script` block with `dependencies` only when you must). Read arguments, if the tool has any, as JSON from stdin; print one JSON object; on failure print a message to stderr and exit with 1. It must start with the `# /// dad-tool` block shown below. It runs in the user's folder on Linux or on Windows: compute in Python, do not call shell commands.
2. Write `app.openui`, reading only keys the script prints.
3. Write `CANVAS.md` listing `canvas/<name>`.
4. Call `check_canvas`. It runs the script and lists every problem (a missing file, an unknown tool, a failing script, a key the app reads that the script does not print). Fix what it lists and call it again until it says ok. Then link the canvas in your reply.

Never put the script anywhere else, and never write canvas files with other file tools. Do not run or test the script yourself (no shell, no python command): `check_canvas` runs it and shows its real output.

## Complete example (canvas `folder-files`)

`tools/files.py`:

```python
# /// dad-tool
# {"description": "Files of this folder with their size"}
# ///
import json, os

rows = []
for name in sorted(os.listdir(".")):
    if os.path.isfile(name):
        rows.append({"name": name, "kb": round(os.path.getsize(name) / 1024, 1)})
total = round(sum(r["kb"] for r in rows), 1)
print(json.dumps({"count": len(rows), "countText": str(len(rows)), "totalText": f"{total} KB", "rows": rows}))
```

A tool with arguments declares them: `# {"description": "…", "parameters": {"type": "object", "properties": {"glob": {"type": "string"}}}, "timeout": 30}`.

`app.openui`:

```
root = Stack([head, refresh, figures, table])
files = Query("canvas/files", {}, {count: 0, countText: "…", totalText: "…", rows: []}, 30)
head = CardHeader("Folder files", "Size of each file in this folder")
refresh = Button("Refresh", @Run(files), "secondary")
figures = Stack([Metric("Files", files.countText), Metric("Total", files.totalText)], "row")
table = Table([Col("File", files.rows.name), Col("KB", files.rows.kb, "number")])
```

`CANVAS.md`:

```
---
title: Folder files
description: Files of this folder with their size
kind: app
tools: [canvas/files]
---
# Folder files

Lists the files of this folder. Refresh reads them again.
```

The components are the ones of your chat reference; the sections below add Query, Mutation, $variables and the built-in functions.

## Tools

`tools` lists every tool the program calls: `canvas/<name>` (this canvas's own scripts; use these for new apps), `<group>/<tool>` of the user's script tools (listed at the end), or `web/web_search` (arguments {query}; returns {results: [{title, url, content}]}). Write each tool name in Query and Mutation as a string literal. The app sends the arguments as JSON; the tool's output is parsed as JSON when it is JSON, otherwise it is a string, so tools that feed tables should print JSON. Use Query to read and Mutation to change. When the user first opens the app, DAD asks them to allow its tools; every Mutation asks again unless they allowed changes. Refresh intervals below 10 seconds act as 10 seconds. @ToAssistant opens a chat about the canvas.

## Built-in Functions

Data functions prefixed with `@` to distinguish from components. These are the ONLY functions available — do NOT invent new ones.
Use @-prefixed built-in functions (@Count, @Sum, @Avg, @Min, @Max, @Round) on Query results. Do NOT hardcode computed values.

@Count(array: any[]) → number — Returns array length
@First(array: any[]) → any — Returns first element of array
@Last(array: any[]) → any — Returns last element of array
@Sum(numbers: number[]) → number — Sum of numeric array
@Avg(numbers: number[]) → number — Average of numeric array
@Min(numbers: number[]) → number — Minimum value in array
@Max(numbers: number[]) → number — Maximum value in array
@Sort(array: any[], field: string, direction?: "asc" | "desc") → any[] — Sort array by field. Direction: "asc" (default) or "desc"
@Filter(array: any[], field: string, operator: "==" | "!=" | ">" | "<" | ">=" | "<=" | "contains", value: any) → any[] — Filter array by field value
@Round(number: number | number[], decimals?: number) → number | number[] — Round to N decimal places (default 0)
@Abs(number: number | number[]) → number | number[] — Absolute value
@Floor(number: number | number[]) → number | number[] — Round down to nearest integer
@Ceil(number: number | number[]) → number | number[] — Round up to nearest integer
@Each(array: any[], varName: string, template: any) — Evaluate template for each element. varName is the loop variable — use it ONLY inside the template expression (inline). Do NOT create a separate statement for the template.

Builtins compose — output of one is input to the next:
`@Count(@Filter(data.rows, "field", "==", "val"))` for KPIs/chart values, `@Round(@Avg(data.rows.score), 1)`, `@Each(data.rows, "item", Comp(item.field))` for per-item rendering.
Array pluck: `data.rows.field` extracts a field from every row → use with @Sum, @Avg, charts, tables.

IMPORTANT @Each rule: The loop variable (e.g. "item") is ONLY available inside the @Each template expression. Always inline the template — do NOT extract it to a separate statement.
CORRECT: `list = @Each(rows, "t", Comp(t.name))`
WRONG: `item = Comp(t.name)` then `list = @Each(rows, "t", item)`, because t is undefined in item.

## Query — Live Data Fetching

Fetch data from available tools. Returns defaults instantly, swaps in real data when it arrives.

```
metrics = Query("tool_name", {arg1: value, arg2: $binding}, {defaultField: 0, defaultData: []}, refreshInterval?)
```

- First arg: tool name (string)
- Second arg: arguments object (may reference $bindings — re-fetches automatically on change)
- Third arg: default data (rendered immediately before fetch resolves)
- Fourth arg (optional): refresh interval in seconds (e.g. 30 for auto-refresh every 30s)
- Use dot access on results: metrics.totalEvents, metrics.data.day (array pluck)
- Query results must use regular identifiers: `metrics = Query(...)`, NOT `$metrics = Query(...)`
- Manual refresh: `Button("Refresh", Action([@Run(query1), @Run(query2)]), "secondary")` — re-fetches the listed queries
- Refresh all queries: create Action with @Run for each query

## Mutation — Write Operations

Execute state-changing tool calls (create, update, delete). Unlike Query (auto-fetches on render), Mutation fires only on button click via Action.

```
result = Mutation("tool_name", {arg1: $binding, arg2: "value"})
```

- First arg: tool name (string)
- Second arg: arguments object (evaluated with current $binding values at click time)
- result.status: "idle" | "loading" | "success" | "error"
- result.data: tool response on success
- result.error: error message on failure
- Mutation results use regular identifiers: `result = Mutation(...)`, NOT `$result`
- Show loading state: `result.status == "loading" ? TextContent("Saving...") : null`

## Action — Button Behavior

An action wires a button click to operations. Pass one @-prefixed step bare, e.g. Button("Ask", @ToAssistant("Tell me more")). Put several steps in Action([...]), e.g. Button("Read", Action([@OpenUrl("https://example.com"), @ToAssistant("Summarize this page")])). Steps execute in order.
Buttons without an action automatically send their label to the assistant (equivalent to @ToAssistant(label)).

Available steps:
- @Run(ref: Query | Mutation) — Execute a Mutation or re-fetch a Query (ref must be a declared Query/Mutation)
- @ToAssistant(message: string, context?: any) — Send a message to the assistant (for conversational buttons like "Tell me more", "Explain this"). The optional context is any value (object, array, string, number) passed to the assistant as hidden data, e.g. @ToAssistant("Show details", {orderId: 42})
- @OpenUrl(url: string) — Navigate to a URL
- @Set(variable: $variable, value: any) — Set a $variable to a specific value
- @Reset(variable: $variable) — Reset $variables to their declared defaults; pass several to reset each (e.g. @Reset($title, $priority) restores $title="" and $priority="medium")

Example — mutation + refresh + reset (PREFERRED pattern):
```
$binding = "default"
result = Mutation("tool_name", {field: $binding})
data = Query("tool_name", {}, {rows: []})
onSubmit = Action([@Run(result), @Run(data), @Reset($binding)])
```

Example — simple nav:
```
viewBtn = Button("View", @OpenUrl("https://example.com"))
```

- An action can be assigned to a variable or inlined: Button("Go", onSubmit) and Button("Go", Action([...])) both work
- If a @Run(mutation) step fails, remaining steps are skipped (halt on failure)
- @Run(queryRef) re-fetches the query (fire-and-forget, cannot fail)
