import { runWatchScenario } from './watch-importer-first.mjs';

// The styled root reads a runtime value two modules away. The loader keeps
// one cache through the rebuilds of a watch, and every edit of that module,
// consecutive ones included, must reach the CSS of the root.

const cssImport = "import { css } from '@wyw-in-js/template-tag-syntax';";

const palette = (color) => `export const base = (() => '${color}')();\n`;

const scenario = {
  name: 'consecutive edits of a transitive runtime dependency',
  files: {
    'palette.js': palette('blue'),
    'theme.js': [
      "import { base } from './palette';",
      '',
      'export const accent = (() => `${base}-accent`)();',
      '',
    ].join('\n'),
    'index.js': [
      cssImport,
      "import { accent } from './theme';",
      '',
      'export const title = css`color: ${accent};`;',
      '',
    ].join('\n'),
  },
  cold: { index: ['color:blue-accent;'] },
  edits: ['red', 'green', 'teal', 'violet'].map((color) => ({
    files: { 'palette.js': palette(color) },
    css: { index: [`color:${color}-accent;`] },
  })),
};

export const assertWatchTransitiveDependency = (pkgDir, bundler, bundlerName) =>
  runWatchScenario(pkgDir, bundler, bundlerName, scenario);
