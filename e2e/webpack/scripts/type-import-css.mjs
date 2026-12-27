import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// wyw gets the TypeScript source, and the loader after it removes the types. A
// class that is used in styles only is no longer imported after wyw. The types
// from the same import do not load the file, so its CSS must stay imported.

const typescriptLoader = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'typescript-loader.cjs'
);

const cssImport = "import { css } from '@wyw-in-js/template-tag-syntax';";

const styled = (name, color) =>
  [
    cssImport,
    '',
    `export type ${name}Props = { wide?: boolean };`,
    `export const ${name} = css\`color: ${color};\`;`,
    '',
  ].join('\n');

const files = {
  'marked.ts': styled('marked', 'red'),
  'unmarked.ts': styled('unmarked', 'blue'),
  'index.ts': [
    cssImport,
    "import { marked, type markedProps } from './marked';",
    "import { unmarked, unmarkedProps } from './unmarked';",
    '',
    'export const isWide = (props: markedProps & unmarkedProps) => props.wide;',
    'export const page = css`& .${marked}, & .${unmarked} { margin: 0; }`;',
    '',
  ].join('\n'),
};

export async function assertTypeImportCss(pkgDir, bundler, bundlerName) {
  const dir = await fs.mkdtemp(path.join(pkgDir, 'type-import-css-'));
  const outputPath = path.join(dir, 'dist');

  try {
    await Promise.all(
      Object.entries(files).map(([file, content]) =>
        fs.writeFile(path.join(dir, file), content)
      )
    );

    const compiler = bundler({
      mode: 'development',
      context: pkgDir,
      entry: path.join(dir, 'index.ts'),
      devtool: false,
      cache: false,
      output: { path: outputPath, filename: 'bundle.js' },
      module: {
        rules: [
          {
            test: /\.ts$/,
            use: [typescriptLoader, '@wyw-in-js/webpack-loader'],
          },
          {
            test: /\.wyw-in-js\.css$/,
            type: 'asset/resource',
            generator: { filename: '[name][ext]' },
          },
        ],
      },
      resolve: { extensions: ['.ts', '.js'] },
    });
    await new Promise((resolve, reject) => {
      compiler.run((error, stats) => {
        const buildError =
          error ??
          (stats.hasErrors()
            ? new Error(stats.toString({ all: false, errors: true }))
            : null);
        compiler.close((closeError) => {
          if (buildError ?? closeError) {
            reject(buildError ?? closeError);
          } else {
            resolve();
          }
        });
      });
    });

    const emitted = (await fs.readdir(outputPath))
      .filter((file) => file.endsWith('.css'))
      .map((file) => file.split('.')[0])
      .sort();
    const expected = ['index', 'marked', 'unmarked'];
    if (emitted.join() !== expected.join()) {
      throw new Error(
        `${bundlerName} expected the CSS of ${expected}, emitted that of ${emitted}`
      );
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
