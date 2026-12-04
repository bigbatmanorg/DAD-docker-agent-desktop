// Roadmap 0.8 milestone 20: canvas names, frontmatter (unknown keys kept), links inside a canvas,
// `canvas:` links, the runtime environment, the file tree and the listing.
import { describe, expect, test } from 'vitest';
import { canvasEnv, canvasJoin, canvasTree, headingSlug, isCanvasName, parseCanvasFront, parseCanvasHref, resolveCanvasLink } from '../src/runtime/canvases.ts';
import { listCanvases, useCanvasView, type CanvasIo } from '../src/stores/canvases.ts';

test('names', () => {
  for (const n of ['a', 'onboarding', 'q3-plan', '2026']) expect(isCanvasName(n)).toBe(true);
  for (const n of ['', '-a', 'A', 'a b', 'a_b', '../a', 'a'.repeat(65)]) expect(isCanvasName(n)).toBe(false);
});

test('frontmatter keeps unknown keys and handles CRLF and a BOM', () => {
  const f = parseCanvasFront('\ufeff---\r\ntitle: "Onboarding"\r\ndescription: How to start\r\nowner: me\r\n---\r\n# Hi\r\n');
  expect(f).toMatchObject({ title: 'Onboarding', description: 'How to start', kind: 'document', fields: { title: 'Onboarding', description: 'How to start', owner: 'me' } });
  expect(f.body).toBe('# Hi\r\n');
  expect(parseCanvasFront('---\nkind: app\n---\n').kind).toBe('app');
  expect(parseCanvasFront('# no front').body).toBe('# no front');
});

test('canvasJoin stays inside the canvas', () => {
  expect(canvasJoin('docs', 'setup.md')).toBe('docs/setup.md');
  expect(canvasJoin('docs', '../CANVAS.md')).toBe('CANVAS.md');
  expect(canvasJoin('docs', './a\\b.md')).toBe('docs/a/b.md');
  expect(canvasJoin('', '../x.md')).toBeNull();
  expect(canvasJoin('docs', '../../x.md')).toBeNull();
});

describe('resolveCanvasLink', () => {
  test.each([
    ['CANVAS.md', 'docs/setup.md', { kind: 'doc', path: 'docs/setup.md', anchor: null }],
    ['docs/setup.md', '../CANVAS.md#next-steps', { kind: 'doc', path: 'CANVAS.md', anchor: 'next-steps' }],
    ['docs/setup.md', 'install%20notes.md', { kind: 'doc', path: 'docs/install notes.md', anchor: null }],
    ['CANVAS.md', 'img/arch.png', { kind: 'file', path: 'img/arch.png' }],
    ['CANVAS.md', '#usage', { kind: 'anchor', anchor: 'usage' }],
    ['CANVAS.md', 'https://example.org/x', { kind: 'external', href: 'https://example.org/x' }],
    ['CANVAS.md', 'canvas:global/other/docs/a.md', { kind: 'canvas', layer: 'global', name: 'other', path: 'docs/a.md' }],
  ])('%s → %s', (from, href, want) => expect(resolveCanvasLink(from, href)).toEqual(want));
  test.each(['../other/CANVAS.md', 'docs/../../x.md', '/etc/passwd', 'C:\\x.md', 'file:///etc/passwd', 'javascript:alert(1)', '//host/share/x.md', 'canvas:global/Bad'])('refuses %s', (href) =>
    expect(resolveCanvasLink('CANVAS.md', href).kind).toBe('refused'));
});

test('canvas: hrefs', () => {
  expect(parseCanvasHref('canvas:project/onboarding')).toEqual({ layer: 'project', name: 'onboarding', path: null });
  expect(parseCanvasHref('canvas:global/a/../../b')).toBeNull();
  // Without a layer (models write this): found by name; a document without extension is its .md.
  expect(parseCanvasHref('canvas:onboarding/project-overview')).toEqual({ layer: null, name: 'onboarding', path: 'project-overview.md' });
  expect(parseCanvasHref('canvas:onboarding')).toEqual({ layer: null, name: 'onboarding', path: null });
  expect(parseCanvasHref('canvas:Bad/x')).toBeNull();
});

test('canvasEnv sets the project folder only when its agents are allowed', () => {
  const on = JSON.parse(canvasEnv('/h', '/p', 'allow').DAD_CANVAS_DIRS!);
  expect(on.global.replace(/\\/g, '/')).toBe('/h/canvases');
  expect(on.project.replace(/\\/g, '/')).toBe('/p/.dad/canvases');
  expect(JSON.parse(canvasEnv('/h', '/p', null).DAD_CANVAS_DIRS!).project).toBe('');
  expect(JSON.parse(canvasEnv('/h', '/p', 'deny').DAD_CANVAS_DIRS!).project).toBe('');
});

test('headingSlug', () => {
  expect(headingSlug('Next steps!')).toBe('next-steps');
  expect(headingSlug('Über uns 2')).toBe('über-uns-2');
});

test('canvasTree puts folders first and the main page on top', () => {
  const t = canvasTree(['b.md', 'CANVAS.md', 'docs/z.md', 'docs/a.md', 'a.md']);
  expect(t.map((n) => n.name)).toEqual(['docs', 'CANVAS.md', 'a.md', 'b.md']);
  expect(t[0]!.children!.map((n) => n.path)).toEqual(['docs/a.md', 'docs/z.md']);
});

test('listCanvases reads both the frontmatter and the files, newest first', async () => {
  const tree: Record<string, string[]> = {
    '/c': ['onboarding/', 'old/', 'Bad Name/', 'file.txt'],
    '/c/onboarding': ['CANVAS.md', 'docs/', '.canvas-x.tmp'],
    '/c/onboarding/docs': ['setup.md'],
    '/c/old': ['CANVAS.md'],
  };
  const io: CanvasIo = {
    list: async (d) => (tree[d.replace(/\\/g, '/')] ?? []).map((n) => ({ name: n.replace(/\/$/, ''), isDirectory: n.endsWith('/'), isFile: !n.endsWith('/') })),
    modifiedAt: async (p) => (p.replace(/\\/g, '/').includes('/old/') ? 1 : 5),
    readText: async (dir) => (dir.replace(/\\/g, '/').endsWith('onboarding') ? '---\ntitle: Onboarding\nteam: core\n---\n# x' : '# old'),
  };
  const list = await listCanvases(io, 'project', '/c');
  expect(list.map((c) => [c.name, c.title, c.files])).toEqual([
    ['onboarding', 'Onboarding', ['CANVAS.md', 'docs/setup.md']],
    ['old', 'old', ['CANVAS.md']],
  ]);
  expect(list[0]!.fields.team).toBe('core');
});

test('history: back and forward', () => {
  const v = useCanvasView.getState();
  const p = (path: string) => ({ layer: 'global' as const, name: 'a', path, anchor: null });
  v.go(p('CANVAS.md'), true);
  useCanvasView.getState().go(p('docs/a.md'));
  useCanvasView.getState().go(p('docs/b.md'));
  useCanvasView.getState().goBack();
  expect(useCanvasView.getState().place!.path).toBe('docs/a.md');
  useCanvasView.getState().goForward();
  expect(useCanvasView.getState().place!.path).toBe('docs/b.md');
  useCanvasView.getState().go(p('CANVAS.md'), true);
  expect(useCanvasView.getState().back).toEqual([]);
});
