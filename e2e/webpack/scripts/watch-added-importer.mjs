import { runWatchScenario } from './watch-importer-first.mjs';

// One rebuild brings an edit of a module and a new styled module that imports
// it through a barrel. The new module can be the first to read the edited
// file, and the styled module that already imported it must still follow.

const cssImport = "import { css } from '@wyw-in-js/template-tag-syntax';";

const leaf = (color) => `export const tone = (() => '${color}')();\n`;

const scenario = {
  name: 'a new importer of an edited module',
  files: {
    'leaf.js': leaf('blue'),
    'barrel.js': "export * from './leaf';\n",
    'a.js': [
      cssImport,
      "import { tone } from './leaf';",
      '',
      'export const first = css`color: ${tone};`;',
      '',
    ].join('\n'),
    'index.js': "import './a';\n",
  },
  cold: { a: ['color:blue;'] },
  edits: [
    {
      files: {
        'leaf.js': leaf('red'),
        'b.js': [
          cssImport,
          "import { tone } from './barrel';",
          '',
          'export const added = css`background: ${tone};`;',
          '',
        ].join('\n'),
        'index.js': "import './b';\nimport './a';\n",
      },
      css: { a: ['color:red;'], b: ['background:red;'] },
    },
    {
      files: { 'leaf.js': leaf('green') },
      css: { a: ['color:green;'], b: ['background:green;'] },
    },
  ],
};

export const assertWatchAddedImporter = (pkgDir, bundler, bundlerName) =>
  runWatchScenario(pkgDir, bundler, bundlerName, scenario);
