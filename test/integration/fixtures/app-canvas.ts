// The app canvas of the milestone 21 integration tests (app-canvas.test.ts builds it through the
// model, app-canvas-view.test.ts runs it): its two files and the two uv script tools it uses.
export const MAIN = '---\ntitle: Word counts\ndescription: Words per Markdown file\nkind: app\ntools: [text/word_count, text/save_note]\n---\n# Word counts\n\nCounts the words of each Markdown file.\n';
export const APP = [
  'counts = Query("text/word_count", {}, {files: []})',
  'save = Mutation("text/save_note", {text: "counted"})',
  'tbl = Table([Col("File", counts.files.path), Col("Words", counts.files.words, "number")])',
  'root = Stack([TextContent("Files: " + @Count(counts.files)), tbl, Button("Save note", Action([@Run(save), @Run(counts)]))])',
].join('\n');
export const tool = (description: string, body: string[]) => ['# /// script', '# requires-python = ">=3.9"', '# dependencies = []', '# ///', '', '# /// dad-tool', `# {"description": "${description}"}`, '# ///', 'import json, sys, pathlib', 'args = json.load(sys.stdin)', ...body, ''].join('\n');
export const WORD_COUNT = tool('Words per Markdown file', ['print(json.dumps({"files": [{"path": p.name, "words": len(p.read_text(encoding="utf-8").split())} for p in sorted(pathlib.Path(".").glob("*.md"))]}))']);
export const SAVE_NOTE = tool('Save a note', ['pathlib.Path("note.txt").write_text(args["text"], encoding="utf-8")', 'print("saved")']);
