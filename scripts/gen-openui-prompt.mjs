// Writes resources/agents/_dad/openui-lang.md from the component registry (roadmap milestone 14,
// docs/GENERATIVE-UI.md section 8). Run after changing src/openui/registry.ts or prompt.ts:
//   npm run gen:openui
// `npm test` fails while the committed file differs from a fresh generation.
// Node 22.18 or later loads the TypeScript modules directly (type stripping).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { openuiPrompt, estimateTokens } = await import('../src/openui/prompt.ts');
const out = fileURLToPath(new URL('../resources/agents/_dad/openui-lang.md', import.meta.url));
const text = openuiPrompt();
writeFileSync(out, text);
console.log(`wrote ${out}: ${text.length} characters, about ${estimateTokens(text)} tokens`);
