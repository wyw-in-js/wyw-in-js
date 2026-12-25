import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

import { withProject } from './__utils__/project';

// A file may change its exported object through another name: an alias, an
// element of a list, a parameter. The default `hybrid` strategy has to
// evaluate such a value; `static` keeps the declared one and says so.

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

// The first evaluation spawns the eval runner.
const EVAL_TEST_TIMEOUT = 30_000;

type Strategy = 'execute' | 'hybrid' | 'static';

const DECLARED = { a: '5', n: '5' };
const O = 'export const o = { a: 5, n: { a: 5 } };';

const entry = dedent`
  import { css } from 'test-css-processor';
  import { o } from './values';

  export const c = css\`--a: ${'${o.a}'}; --n: ${'${o.n.a}'};\`;
`;

const run = async (values: string, strategy?: Strategy) => {
  let variables: Record<string, string> = {};
  await withProject(
    { 'entry.js': entry, 'values.js': values },
    async (project) => {
      const cache = new TransformCacheCollection();
      const filename = project.path('entry.js');
      const library = project.path('node_modules/mini-merge/index.js');
      mkdirSync(dirname(library), { recursive: true });
      writeFileSync(
        library,
        'export const merge = (target, source) => Object.assign(target, source);'
      );
      try {
        const result = await transform(
          {
            cache,
            options: {
              filename,
              root: project.root,
              pluginOptions: {
                configFile: false,
                tagResolver: (source, tag) =>
                  source === 'test-css-processor' && tag === 'css'
                    ? processorFile
                    : null,
                ...(strategy ? { eval: { strategy } } : {}),
              },
            },
          },
          readFileSync(filename, 'utf8'),
          async (what, importer) => {
            if (what === 'test-css-processor') {
              return processorFile;
            }

            return what === 'mini-merge'
              ? library
              : `${resolve(dirname(importer), what)}.js`;
          }
        );
        variables = Object.fromEntries(
          Array.from(
            (result.cssText ?? '').matchAll(/--([\w-]+):([^;]*);/g),
            (match) => [match[1], match[2].trim()]
          )
        );
      } finally {
        disposeEvalBroker(cache);
      }
    }
  );
  return variables;
};

const changedCases: [
  name: string,
  values: string,
  expected: Record<string, string>,
][] = [
  ['an alias', `${O}\nconst q = o;\nq.a = 7;`, { a: '7', n: '5' }],
  [
    'a destructured member',
    `${O}\nconst { n } = o;\nn.a = 7;`,
    { a: '5', n: '7' },
  ],
  [
    'an element of a list',
    `${O}\nconst l = [o];\nl[0].a = 7;`,
    { a: '7', n: '5' },
  ],
  [
    'a for...of loop',
    `${O}\nfor (const q of [o, o.n]) q.a = 7;`,
    { a: '7', n: '7' },
  ],
  [
    'an alias in a block',
    `${O}\nif (o.a) {\n  const q = o;\n  q.a = 7;\n}`,
    { a: '7', n: '5' },
  ],
  [
    'a library call that gets an alias',
    `import { merge } from 'mini-merge';\n${O}\nconst q = o;\nmerge(q, { a: 7 });`,
    { a: '7', n: '5' },
  ],
  [
    'an alias in a called function',
    `${O}\nfunction init() {\n  const q = o;\n  q.a = 7;\n}\ninit();`,
    { a: '7', n: '5' },
  ],
  [
    'a function called in the initializer of another export',
    `${O}\nconst set = (t) => {\n  t.a = 7;\n  return t;\n};\nexport const p = set(o);`,
    { a: '7', n: '5' },
  ],
  [
    'an alias of an object exported later',
    `const o = { a: 5, n: { a: 5 } };\nconst q = o;\nq.a = 7;\nexport { o };`,
    { a: '7', n: '5' },
  ],
];

describe('an exported object that its file changes through another name', () => {
  const warn = jest.spyOn(console, 'warn');
  const warnings = () =>
    warn.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes('may change'));

  beforeEach(() => {
    warn.mockReset();
    warn.mockImplementation(() => {});
  });

  afterAll(() => {
    warn.mockRestore();
  });

  it.each(changedCases)(
    'evaluates a value changed through %s under the default strategy',
    async (_, values, expected) => {
      expect(await run(values)).toEqual(expected);
      expect(await run(values, 'execute')).toEqual(expected);
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it.each(changedCases)(
    'keeps the declared value and warns about %s under the static strategy',
    async (_, values) => {
      expect(await run(values, 'static')).toEqual(DECLARED);
      expect(warnings()).toHaveLength(1);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'evaluates a changed value of a file that has styles of its own',
    async () => {
      const values = dedent`
        import { css } from 'test-css-processor';
        ${O}
        const q = o;
        q.a = 7;
        export const own = css\`--own: 1;\`;
      `;
      expect(await run(values)).toEqual({ a: '7', n: '5' });
      expect(await run(values, 'static')).toEqual(DECLARED);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'names the place and the value in the warning',
    async () => {
      await run(`${O}\nconst q = o;\n\nif (q) {\n  q.a = 7;\n}`, 'static');
      const [warning] = warnings();
      expect(warning).toMatch(/[\\/]values\.js:5:3: this code may change `o`/);
      expect(warning).toContain('uses the value from the declaration');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not evaluate values that the file only reads',
    async () => {
      // A call that gives a value is taken to read its arguments, and nothing
      // of this file could be evaluated: `missing` does not exist.
      const values = dedent`
        import { toVariables } from './missing';
        ${O}
        const q = o;
        export const dark = { ...o };
        dark.a = 1;
        export const list = [o];
        list.push(q.a);
        export const variables = toVariables(o);
        export const sizes = Object.keys(q).map((key) => q[key]);
      `;
      expect(await run(values)).toEqual(DECLARED);
      expect(await run(values, 'static')).toEqual(DECLARED);
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'keeps failing the static strategy for an object its file changes by name',
    async () => {
      await expect(run(`${O}\no.a = 7;`, 'static')).rejects.toThrow(
        'could not be resolved at build time'
      );
    },
    EVAL_TEST_TIMEOUT
  );
});
