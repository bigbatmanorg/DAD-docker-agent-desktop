// Writes resources/agents/_dad/openui-lang.md from the component registry (roadmap milestone 14,
// docs/GENERATIVE-UI.md section 8). Run after changing src/openui/registry.ts or prompt.ts:
//   npm run gen:openui
// `npm test` fails while the committed file differs from a fresh generation.
// Node 22.18 or later loads the TypeScript modules directly (type stripping).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { openuiPrompt, openuiAppsPrompt, estimateTokens } = await import('../src/openui/prompt.ts');
// The app canvas guide (milestone 21) is embedded in dad-bridge and returned by app_canvas_guide.
for (const [file, text] of [['../resources/agents/_dad/openui-lang.md', openuiPrompt()], ['../bridge/canvasapp.md', openuiAppsPrompt()]]) {
  const out = fileURLToPath(new URL(file, import.meta.url));
  writeFileSync(out, text);
  console.log(`wrote ${out}: ${text.length} characters, about ${estimateTokens(text)} tokens`);
}
