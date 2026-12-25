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
  const write = (changed: Files) =>
    Object.entries(changed).forEach(([name, code]) =>
      fs.writeFileSync(file(name), code)
    );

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
    write,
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
  /** What to append to an export to get its value: a call or a member. */
  suffixes?: Record<string, string>;
}

const leaf = value('p', 2) + value('r', 3);
const barrel = { 'leaf.js': leaf, 'barrel.js': star('./leaf.js') };
const twoSources = {
  'left.js': value('p', 4) + value('r', 3),
  'right.js': value('p', 5) + value('s', 6),
  'left-barrel.js': star('./left.js'),
  'right-barrel.js': star('./right.js'),
};
/** Keeps a module that only re-exports from being a barrel itself. */
const sideEffect = 'globalThis.ownExportBesideStar = true;\n';

const collisions: Record<string, Shape> = {
  'an own const over a barrel of `export *`': {
    files: { ...barrel, 'm.js': value('p', 1) + star('./barrel.js') },
    expected: { p: '1px', r: '3px' },
  },
  'an own const written after the `export *`': {
    files: { ...barrel, 'm.js': star('./barrel.js') + value('p', 1) },
    expected: { p: '1px', r: '3px' },
  },
  'an own const over a chain of two barrels': {
    files: {
      ...barrel,
      'outer.js': star('./barrel.js'),
      'm.js': value('p', 1) + star('./outer.js'),
    },
    expected: { p: '1px', r: '3px' },
  },
  'an own const over a barrel of named re-exports': {
    files: {
      'leaf.js': leaf,
      'barrel.js': "export { p, r } from './leaf.js';\n",
      'm.js': value('p', 1) + star('./barrel.js'),
    },
    expected: { p: '1px', r: '3px' },
  },
  'an own function': {
    files: {
      ...barrel,
      'm.js': `export function p() { return ['1px'].join(''); }\n${star(
        './barrel.js'
      )}`,
    },
    expected: { p: '1px', r: '3px' },
    suffixes: { p: '()' },
  },
  'an own class': {
    files: {
      ...barrel,
      'm.js': `export class p { static width = ['1px'].join(''); }\n${star(
        './barrel.js'
      )}`,
    },
    expected: { p: '1px', r: '3px' },
    suffixes: { p: '.width' },
  },
  'a named re-export beside an `export *` with the same name': {
    files: {
      ...barrel,
      'other.js': value('p', 7),
      'm.js': `${sideEffect}export { p } from './other.js';\n${star(
        './barrel.js'
      )}`,
    },
    expected: { p: '7px', r: '3px' },
  },
  '`export * as p` beside an `export *` that brings p': {
    files: {
      ...barrel,
      'other.js': value('z', 8),
      'm.js': `${sideEffect}export * as p from './other.js';\n${star(
        './barrel.js'
      )}`,
    },
    expected: { p: '8px', r: '3px' },
    suffixes: { p: '.z' },
  },
  'two barrels over one leaf': {
    files: {
      ...barrel,
      'second.js': star('./leaf.js'),
      'm.js': sideEffect + star('./barrel.js') + star('./second.js'),
    },
    expected: { p: '2px', r: '3px' },
  },
  'one leaf reached at two depths': {
    files: {
      ...barrel,
      'inner.js': star('./leaf.js'),
      'outer.js': star('./inner.js'),
      'm.js': sideEffect + star('./barrel.js') + star('./outer.js'),
    },
    expected: { p: '2px', r: '3px' },
  },
  'the other names of two barrels with different values of p': {
    files: {
      ...twoSources,
      'm.js': sideEffect + star('./left-barrel.js') + star('./right-barrel.js'),
    },
    expected: { r: '3px', s: '6px' },
  },
};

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
  { expected, extension = 'js', files, suffixes = {} }: Shape,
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
      Object.fromEntries(
        names.map((name) => [name, `${local(name)}${suffixes[name] ?? ''}`])
      ),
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

    it.each(rows(collisions))('builds %s, read %s', async (name, reader) => {
      const shape = collisions[name];
      const { values } = await readShape(shape, strategy, reader);
      expect(values).toEqual(shape.expected);
    });

    it('refuses a name that two barrels bring with different values, as Node does', async () => {
      const { dispose, read } = project({
        ...twoSources,
        'm.js':
          sideEffect + star('./left-barrel.js') + star('./right-barrel.js'),
      });
      try {
        await expect(
          read("import { p } from './m.js';", { p: 'p' }, strategy)
        ).rejects.toThrow('conflicting star exports');
        await expect(
          read("import * as m from './m.js';", { p: 'm.p' }, strategy)
        ).rejects.toThrow("evaluated to 'undefined'");
      } finally {
        dispose();
      }
    });

    it('follows edits of the hidden and the own export on one cache', async () => {
      const { dispose, read, write } = project({
        ...barrel,
        'm.js': value('p', 1) + star('./barrel.js'),
      });
      const values = async () =>
        (
          await read(
            "import { p, r } from './m.js';",
            { p: 'p', r: 'r' },
            strategy
          )
        ).values;
      try {
        expect(await values()).toEqual({ p: '1px', r: '3px' });

        write({ 'leaf.js': value('p', 22) + value('r', 33) });
        expect(await values()).toEqual({ p: '1px', r: '33px' });

        write({ 'm.js': value('p', 11) + star('./barrel.js') });
        expect(await values()).toEqual({ p: '11px', r: '33px' });

        write({ 'm.js': star('./barrel.js') });
        expect(await values()).toEqual({ p: '22px', r: '33px' });
      } finally {
        dispose();
      }
    });
  }
);
