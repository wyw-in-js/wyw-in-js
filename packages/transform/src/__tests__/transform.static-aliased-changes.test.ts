import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

import { withProject } from './__utils__/project';

// A file may change its exported object through another name: an alias, an
// element of a list, a parameter. In 2.x `hybrid`, the default, and `static` use
// the declared value, as before, and say so; `execute` gives the final one.

const fixture = (name: string) => join(__dirname, '__fixtures__', name);
const processors: Record<string, string> = {
  'test-css-processor': fixture('test-css-processor.js'),
  'test-styled-processor': fixture('test-styled-processor.js'),
};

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

const run = async (
  values: string,
  strategy?: Strategy,
  style: string = entry,
  files: Record<string, string> = {}
) => {
  let variables: Record<string, string> = {};
  await withProject(
    { 'entry.js': style, 'values.js': values, ...files },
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
                tagResolver: (source) => processors[source] ?? null,
                ...(strategy ? { eval: { strategy } } : {}),
              },
            },
          },
          readFileSync(filename, 'utf8'),
          async (what, importer) => {
            if (what === 'mini-merge') {
              return library;
            }

            return processors[what] ?? `${resolve(dirname(importer), what)}.js`;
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
    'gives the final value of an object changed through %s under execute',
    async (_, values, expected) => {
      expect(await run(values, 'execute')).toEqual(expected);
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it.each(changedCases)(
    'keeps the declared value and warns about %s under hybrid and static',
    async (_, values) => {
      expect(await run(values)).toEqual(DECLARED);
      expect(warnings()).toHaveLength(1);
      expect(await run(values, 'static')).toEqual(DECLARED);
      expect(warnings()).toHaveLength(2);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not run the file, so a change that cannot run stops no build',
    async () => {
      const values = `${O}\nif (o.a) {\n  document.title = register(o);\n  register(o);\n}`;
      await expect(run(values, 'execute')).rejects.toThrow();
      expect(await run(values)).toEqual(DECLARED);
      expect(warnings()).toHaveLength(1);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'names the place and the value in the warning',
    async () => {
      await run(`${O}\nconst q = o;\n\nif (q) {\n  q.a = 7;\n}`);
      const [warning] = warnings();
      expect(warning).toMatch(/[\\/]values\.js:5:3: this code may change `o`/);
      expect(warning).toContain('The styles use the declared value');
      expect(warning).toContain('for example `{ ...o }`');
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'warns about an object that another export is made of',
    async () => {
      const values = dedent`
        const base = { a: 5 };
        export const o = { a: base.a, n: base };
        const q = base;
        q.a = 7;
      `;
      expect(await run(values)).toEqual(DECLARED);
      expect(warnings()).toEqual([
        expect.stringContaining('this code may change `base`'),
      ]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'warns once for each object that one place changes',
    async () => {
      const values = `${O}\nexport const p = { a: 5 };\nfor (const q of [o, p]) q.a = 7;`;
      const style = dedent`
        import { css } from 'test-css-processor';
        import { o, p } from './values';

        export const c = css\`--a: ${'${o.a}'}; --p: ${'${p.a}'};\`;
        export const d = css\`--a: ${'${o.a}'}; --n: ${'${o.n.a}'};\`;
      `;
      expect(await run(values, 'hybrid', style)).toEqual({
        ...DECLARED,
        p: '5',
      });
      expect(warnings()).toEqual([
        expect.stringContaining('may change `o`'),
        expect.stringContaining('may change `p`'),
      ]);
    },
    EVAL_TEST_TIMEOUT
  );

  it.each([
    ['a function', 'export const get = () => o;', '${get().a}'],
    [
      'an object that holds a component',
      "import { styled } from 'test-styled-processor';\nexport const get = { o, Box: styled.a`color: red;` };",
      '${get.o.a}',
    ],
  ])(
    'warns when the object comes from %s',
    async (_, exported, read) => {
      const values = `const o = { a: 5 };\n${exported}\nif (o.a) {\n  o.a = 7;\n}`;
      const style = `import { css } from 'test-css-processor';\nimport { get } from './values';\nexport const c = css\`--a: ${read};\`;`;
      expect(await run(values, 'execute', style)).toEqual({ a: '7' });
      expect(await run(values, 'hybrid', style)).toEqual({ a: '5' });
      expect(warnings()).toEqual([
        expect.stringMatching(/values\.js:\d+:3: this code may change `o`/),
      ]);
    },
    EVAL_TEST_TIMEOUT
  );

  it.each([
    'Object.assign(Box, { Icon });',
    "if (Icon) {\n  Box.displayName = 'Box';\n}",
    'const q = Box;\nq.defaultProps = {};',
    'const parts = { Box, Icon };\nfor (const q of [Box]) q.parts = parts;',
  ])(
    'does not warn about members that a component gets later: %s',
    async (change) => {
      const box = `import { styled } from 'test-styled-processor';\nconst Icon = styled.b\`--b: 1;\`;\nexport const Box = styled.a\`--b: 2;\`;\n${change}`;
      const style = dedent`
        import { css } from 'test-css-processor';
        import { styled } from 'test-styled-processor';
        import { Box } from './box';

        export const c = css\`${'${Box}'} { --a: 1; }\`;
        export const Card = styled(Box)\`--c: 1;\`;
      `;
      const files = { 'box.js': box };
      const expected = await run('', 'execute', style, files);
      expect(await run('', 'hybrid', style, files)).toEqual(expected);
      expect(await run('', 'static', style, files)).toEqual(expected);
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'warns about a component that the file replaces in a block',
    async () => {
      const box = `import { styled } from 'test-styled-processor';\nexport let Box = styled.a\`--b: 1;\`;\nif (Box) {\n  Box.displayName = 'Box';\n}`;
      const style = dedent`
        import { css } from 'test-css-processor';
        import { Box } from './box';

        export const c = css\`${'${Box}'} { --a: 1; }\`;
      `;
      await run('', 'hybrid', style, { 'box.js': box });
      expect(warnings()).toEqual([]);
      await run('', 'hybrid', style, {
        'box.js': `${box}\nconst Other = styled.b\`--b: 2;\`;\nif (Box) {\n  Box = Other;\n}`,
      });
      expect(warnings()).toEqual([
        expect.stringMatching(/box\.js:8:3: this code may change `Box`/),
      ]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not warn about a value that only a member of a component gets',
    async () => {
      const box = `import { styled } from 'test-styled-processor';\nimport { o } from './values';\nexport const Box = Object.assign(styled.a\`--b: 2;\`, { width: o.a });`;
      const style = dedent`
        import { styled } from 'test-styled-processor';
        import { Box } from './box';

        export const Card = styled(Box)\`--c: 1;\`;
      `;
      const values = `${O}\nconst q = o;\nq.a = 7;`;
      await run(values, 'hybrid', style, { 'box.js': box });
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not warn where the build computes the final value',
    async () => {
      // The call cannot be read statically, so the expression is evaluated.
      const style = dedent`
        import { css } from 'test-css-processor';
        import { o } from './values';

        export const c = css\`--a: ${'${[o.a].concat(1).join("-")}'};\`;
      `;
      expect(
        await run(`${O}\nconst q = o;\nq.a = 7;`, 'hybrid', style)
      ).toEqual({ a: '7-1' });
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not warn about a value that only another file with styles uses',
    async () => {
      const style = dedent`
        import { css } from 'test-css-processor';
        import { c } from './button';

        export const d = css\`--d: ${'${c}'};\`;
      `;
      const button = entry.replace('${o.a}', '${[o.a].concat(1).join("-")}');
      await run(`${O}\nconst q = o;\nq.a = 7;`, 'hybrid', style, {
        'button.js': button,
      });
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not warn about an object that the file with the style only passes on',
    async () => {
      const style = dedent`
        import { css } from 'test-css-processor';
        import { read } from './read';
        import { o, sizes } from './values';

        read(o.a);
        export const c = css\`--a: ${'${sizes.a}'};\`;
      `;
      const values = `${O}\nexport const sizes = { a: 1 };\nif (o.a) {\n  o.a = 7;\n}`;
      expect(
        await run(values, 'hybrid', style, {
          'read.js': 'export const read = (value) => value;',
        })
      ).toEqual({ a: '1' });
      expect(warnings()).toEqual([]);
    },
    EVAL_TEST_TIMEOUT
  );

  it(
    'does not warn about values that the file only reads',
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
