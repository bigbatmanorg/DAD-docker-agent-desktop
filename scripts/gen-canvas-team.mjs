// Writes the canvas agent team (roadmap milestone 26) into both built-in agent files from
// src/runtime/canvas-team.ts. Run after changing that file:
//   npm run gen:agents
// `npm test` fails while a committed file differs from a fresh generation.
// Node 22.18 or later loads the TypeScript module directly (type stripping).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { withCanvasTeam } = await import('../src/runtime/canvas-team.ts');
for (const name of ['assistant.yaml', 'team.yaml']) {
  const path = fileURLToPath(new URL(`../resources/agents/${name}`, import.meta.url));
  const text = readFileSync(path, 'utf8');
  const next = withCanvasTeam(text);
  if (next !== text) writeFileSync(path, next);
  console.log(`${next === text ? 'unchanged' : 'wrote'} ${path}`);
}
