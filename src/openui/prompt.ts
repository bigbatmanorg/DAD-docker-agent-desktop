// The openui-lang reference for the built-in agents (roadmap milestone 14, docs/GENERATIVE-UI.md
// section 8): generated from the registry by `npm run gen:openui` into
// resources/agents/_dad/openui-lang.md. A unit test regenerates it and fails when the committed
// file differs, so the components the model is told about are exactly the ones DAD renders.
//
// OpenUI's `inlineMode` is not used: its text is about editing an existing dashboard and says
// questions get text only, which contradicts DAD's presentation policy (presentation.md). The
// fence rules are in DAD's preamble instead.
import { specLibrary } from './registry.ts';

const F = '```';

export const PREAMBLE = `# Interfaces in replies (openui-lang)

DAD renders openui-lang interfaces in your replies. Put each one in its own fence: a line that is exactly ${F}openui-lang, the program, and a line that is exactly ${F}. Text outside the fences is Markdown, so a reply can mix short Markdown with one or more blocks. Each block is a complete program that starts with \`root = Stack(...)\` and defines every name it uses; blocks do not share names. To show source without rendering it, use an ${F}openui-example fence.`;

/** DAD's examples: a whole reply, Markdown around a block, as the model should write it. */
export const EXAMPLES = [
  `A status report (Markdown, then a block):

Checked db1 just now; the disk needs attention.

${F}openui-lang
root = Stack([head, kpis, f1])
head = CardHeader("Server db1", "Checked 12:04")
kpis = Stack([cpu, disk], "row")
cpu = Metric("CPU", "42", "%", null, "good")
disk = Metric("Disk", "91", "%", "+12%", "bad")
f1 = Finding("high", "Disk almost full", "/var/lib/postgres", "Free space is below 10%.")
${F}`,
  `A comparison (a table and a chart in one block):

${F}openui-lang
root = Stack([tbl, chart])
tbl = Table([Col("Library", names), Col("Size (KB)", sizes, "number"), Col("License", licenses)])
names = ["alpha", "beta", "gamma"]
sizes = [12, 48, 7]
licenses = ["MIT", "Apache-2.0", "MIT"]
chart = BarChart(names, [Series("Size (KB)", sizes)])
${F}`,
  `Asking for input (a form; its values come back as the user's next message):

${F}openui-lang
root = Stack([form])
form = Form("backup", btns, [fName, fFreq])
fName = FormControl("Job name", Input("name", "nightly", "text", {required: true}))
fFreq = FormControl("Frequency", Select("freq", [SelectItem("daily", "Daily"), SelectItem("weekly", "Weekly")]))
btns = Buttons([Button("Create job", @ToAssistant("Create the backup job"), "primary")])
${F}`,
];

export const RULES = [
  'Use only the components and the two actions listed above. There is no Image, Query, Mutation, @Run, @Set or @Reset, and no $variables.',
  'Arguments are positional: write them in the order of the signature, never more than it lists; write null for an optional argument you skip before a later one.',
  'Blocks are for presenting; they cannot run tools, open files or change anything. Use your tools for that, as usual.',
];

/** The generated reference (openui-lang.md). Deterministic for one registry. */
export function openuiPrompt(): string {
  return `${specLibrary.prompt({ preamble: PREAMBLE, examples: EXAMPLES, additionalRules: RULES }).trimEnd()}\n`;
}

const APP_PREAMBLE = `# App canvases (openui-lang with tools)

An app canvas is a small app the user opens on DAD's Canvases screen, outside any chat. Build it with write_canvas_file, two files in one canvas:

1. \`CANVAS.md\`: frontmatter, then a short description of the app (shown under "About"):

\`\`\`
---
title: Word counts
description: Words per Markdown file of this folder
kind: app
tools: [text/word_count]
---
# Word counts
...
\`\`\`

2. \`app.openui\`: one openui-lang program, without a fence, starting with \`root = Stack(...)\`. The components are the ones of your chat reference; this guide adds Query, Mutation, $variables and the built-in functions.

Tools: \`tools\` lists every tool the program calls, as \`<group>/<tool>\` (the user's script tools; your tools of a group named that way) or \`web/web_search\` (arguments {query}; returns {results: [{title, url, content}]}). Write each tool name in Query and Mutation as a string literal. The app sends the arguments as JSON; the tool's output is parsed as JSON when it is JSON, otherwise it is a string, so tools that feed tables should print JSON. Use Query to read and Mutation to change. When the user first opens the app, DAD asks them to allow its tools; every Mutation asks again unless they allowed changes. Refresh intervals below 10 seconds act as 10 seconds. @ToAssistant opens a chat about the canvas.`;

const APP_SECTIONS = ['## Built-in Functions', '## Query — Live Data Fetching', '## Mutation — Write Operations', '## Action — Button Behavior'];

/** The guide `app_canvas_guide` returns (bridge/canvasapp.md, roadmap 0.8 milestone 21): only the tool sections of OpenUI's prompt. */
export function openuiAppsPrompt(): string {
  const full = specLibrary.prompt({ toolCalls: true });
  const sections = full.split(/\n(?=## )/).filter((s) => APP_SECTIONS.some((h) => s.startsWith(h)));
  if (sections.length !== APP_SECTIONS.length) throw new Error('the OpenUI prompt has changed: update APP_SECTIONS');
  return `${APP_PREAMBLE}\n\n${sections.map((s) => s.trimEnd()).join('\n\n')}\n`;
}

/** Rough token estimate used for the budget (spec section 6): one token per four characters. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);
