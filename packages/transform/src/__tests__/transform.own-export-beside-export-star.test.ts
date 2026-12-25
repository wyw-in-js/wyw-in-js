/**
 * An explicit export of a module hides the same name that an `export *` of the
 * module brings, and a name that two `export *` bring from different modules
 * is not exported at all. Both hold when the `export *` reads a barrel and is
 * replaced with explicit re-exports of its leaf modules.
 *
 * The sources are JavaScript: the parser reports a duplicated export for `.js`
 * and not for `.ts`. The expected values are what Node gives for the same files.
 */
import fs from 'node:fs';
import path from 'node:path';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

import { createProject } from './__utils__/project';

type Files = Record<string, string>;
type Strategy = 'execute' | 'hybrid';

const processorFile = path.resolve(
  __dirname,
  '__fixtures__',
  'test-css-processor.js'
);

/** An export whose value only evaluation can tell. */
const value = (name: string, px: number) =>
  `export const ${name} = ['${px}px'].join('');\n`;
const star = (source: string) => `export * from '${source}';\n`;

const project = (files: Files) => {
  const {
    path: file,
    remove,
    root,
  } = createProject(
    { 'package.json': '{"type":"module"}', ...files },
    { prefix: 'wyw-own-export-star-' }
  );
  const cache = new TransformCacheCollection();

  return {
    dispose: () => {
      disposeEvalBroker(cache);
      remove();
    },
    /** Transforms a module whose only rule reads `expressions`. */
    read: async (
      importStatement: string,
      expressions: Record<string, string>,
      strategy: Strategy,
      extension = 'js'
    ) => {
      const filename = file(`entry.${extension}`);
      const declarations = Object.entries(expressions)
        .map(([name, expression]) => `--${name}: \${${expression}};`)
        .join(' ');
      const code = [
        "import { css } from 'test-css-processor';",
        importStatement,
        `export const className = css\`${declarations}\`;`,
        '',
      ].join('\n');
      fs.writeFileSync(filename, code);

      const result = await transform(
        {
          cache,
          options: {
            filename,
            root,
            pluginOptions: {
              configFile: false,
              babelOptions: { babelrc: false, configFile: false },
              eval: { strategy },
              tagResolver: (source: string, tag: string) =>
                source === 'test-css-processor' && tag === 'css'
                  ? processorFile
                  : null,
            },
          },
        },
        code,
        async (what, importer) =>
          what === 'test-css-processor'
            ? processorFile
            : path.resolve(path.dirname(importer), what)
      );

      return {
        dependencies: (result.dependencies ?? [])
          .filter((dependency) => dependency !== 'test-css-processor')
          .map((dependency) =>
            path.relative(root, path.resolve(root, dependency))
          )
          .sort(),
        values: Object.fromEntries(
          [...(result.cssText ?? '').matchAll(/--(\w+):\s*([^;}]*)/g)].map(
            (match) => [match[1], match[2]]
          )
        ),
      };
    },
  };
};

const namedImport = (names: string[], from: string) =>
  `import { ${names
    .map((name) => (name === 'default' ? 'default as main' : name))
    .join(', ')} } from '${from}';`;

/** How the entry reaches the exports of the module `m`. */
const readers = {
  directly: (names: string[], extension: string) => ({
    importStatement: namedImport(names, `./m.${extension}`),
    prefix: '',
  }),
  'through a barrel above it': (names: string[], extension: string) => ({
    importStatement: namedImport(names, `./top.${extension}`),
    prefix: '',
  }),
  'as a namespace': (_names: string[], extension: string) => ({
    importStatement: `import * as m from './m.${extension}';`,
    prefix: 'm.',
  }),
};

interface Shape {
  expected: Record<string, string>;
  extension?: 'ts';
  files: Files;
}

const leaf = value('p', 2) + value('r', 3);
const guards: Record<string, Shape> = {
  'an own const over a leaf': {
    files: { 'leaf.js': leaf, 'm.js': value('p', 1) + star('./leaf.js') },
    expected: { p: '1px', r: '3px' },
  },
  'an own default over a barrel': {
    files: {
      'leaf.js': `${leaf}export default ['9px'].join('');\n`,
      'barrel.js': star('./leaf.js'),
      'm.js': `export default ['1px'].join('');\n${star('./barrel.js')}`,
    },
    expected: { default: '1px', p: '2px', r: '3px' },
  },
  'an own const over a barrel in TypeScript': {
    files: {
      'leaf.ts': leaf,
      'barrel.ts': star('./leaf.ts'),
      'm.ts': value('p', 1) + star('./barrel.ts'),
    },
    expected: { p: '1px', r: '3px' },
    extension: 'ts',
  },
};

const readShape = async (
  { expected, extension = 'js', files }: Shape,
  strategy: Strategy,
  reader: keyof typeof readers
) => {
  const { dispose, read } = project({
    [`top.${extension}`]:
      star(`./m.${extension}`) +
      ('default' in expected
        ? `export { default } from './m.${extension}';\n`
        : ''),
    ...files,
  });
  try {
    const names = Object.keys(expected);
    const { importStatement, prefix } = readers[reader](names, extension);
    const local = (name: string) =>
      name === 'default' && prefix === '' ? 'main' : `${prefix}${name}`;

    return await read(
      importStatement,
      Object.fromEntries(names.map((name) => [name, local(name)])),
      strategy,
      extension
    );
  } finally {
    dispose();
  }
};

const rows = (shapes: Record<string, Shape>) =>
  Object.keys(shapes).flatMap((name) =>
    (Object.keys(readers) as (keyof typeof readers)[]).map(
      (reader) => [name, reader] as const
    )
  );

describe.each(['hybrid', 'execute'] as const)(
  'explicit exports beside `export *` (%s)',
  (strategy) => {
    it.each(rows(guards))('keeps %s, read %s', async (name, reader) => {
      const shape = guards[name];
      const { values } = await readShape(shape, strategy, reader);
      expect(values).toEqual(shape.expected);
    });

    it('keeps the value and the dependencies when the hidden name comes from a string-named export', async () => {
      const { dependencies, values } = await readShape(
        {
          files: {
            'leaf.js': `const a = ['2px'].join('');\nexport { a as 'a-b' };\n${value(
              'r',
              3
            )}`,
            'barrel.js': "export { 'a-b' as p, r } from './leaf.js';\n",
            'm.js': value('p', 1) + star('./barrel.js'),
          },
          expected: { p: '1px', r: '3px' },
        },
        strategy,
        'directly'
      );
      expect(values).toEqual({ p: '1px', r: '3px' });
      expect(dependencies).toEqual(['barrel.js', 'leaf.js', 'm.js']);
    });
  }
);
