// Bundles src/main.tsx into resources/js/main.js (esbuild, IIFE).
//   node scripts/bundle.mjs            development: source map, not minified
//   node scripts/bundle.mjs --release  release: minified, no source map
// Both define process.env.NODE_ENV as "production", so React's production build is used and
// OpenUI's development-only devtools (react-lang loads them when NODE_ENV is "development") never
// enter a bundle (docs/GENERATIVE-UI.md section 13).
// zod's locale index re-exports about 45 languages (264 KB minified) that stay in the bundle because
// @openuidev/lang-core imports zod's namespace objects. DAD shows no zod messages, so the index is
// replaced by English only.
import { build } from 'esbuild';

const release = process.argv.includes('--release');

const zodEnglishOnly = {
  name: 'zod-english-only',
  setup(b) {
    b.onResolve({ filter: /[\\/]locales[\\/]index\.js$|^\.\.\/locales\/index\.js$/ }, (args) =>
      /[\\/]node_modules[\\/]zod[\\/]/.test(args.importer) ? { path: 'zod-locales', namespace: 'dad-zod' } : undefined,
    );
    b.onLoad({ filter: /.*/, namespace: 'dad-zod' }, () => ({
      contents: "export { default as en } from 'zod/v4/locales/en.js';",
      resolveDir: process.cwd(),
    }));
  },
};

await build({
  entryPoints: ['src/main.tsx'],
  outfile: 'resources/js/main.js',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: release,
  sourcemap: !release,
  plugins: [zodEnglishOnly],
  logLevel: 'warning',
});
