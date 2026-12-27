import { readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import type { EvalStrategy, PluginOptions } from '../types';

import { withProject } from './__utils__/project';

const processors: Record<string, string> = {
  classes: 'test-class-map-processor.js',
  css: 'test-css-processor.js',
  styled: 'test-styled-processor.js',
};
const getProcessor = (tag: string) =>
  join(__dirname, '__fixtures__', processors[tag]);

const run = (
  lines: string[],
  {
    entry = 'entry.js',
    files = {} as Record<string, string>,
    strategy = 'hybrid' as EvalStrategy,
  } = {}
) =>
  withProject(
    {
      ...files,
      [entry]: [
        "import { classes, css, styled } from 'test-processors';",
        "import { Base, calls, call } from './base.js';",
        ...lines,
      ].join('\n'),
      'base.js': [
        'export const Base = () => null;',
        'export const calls = [];',
        'export const call = (...args) => calls.push(args);',
      ].join('\n'),
    },
    async (project) => {
      const cache = new TransformCacheCollection();
      const filename = project.path(entry);

      try {
        const { code, cssText } = await transform(
          {
            cache,
            options: {
              filename,
              root: project.root,
              pluginOptions: {
                configFile: false,
                eval: { strategy },
                tagResolver: (source: string, tag: string) =>
                  source === 'test-processors' ? getProcessor(tag) : null,
              } as Partial<PluginOptions> as PluginOptions,
            },
          },
          readFileSync(filename, 'utf8'),
          async (what: string, importer: string) =>
            what.startsWith('.')
              ? resolve(dirname(importer), what)
              : getProcessor('css')
        );

        return { code, cssText: cssText ?? '' };
      } finally {
        disposeEvalBroker(cache);
      }
    }
  );

const box = 'styled(Base)`color: red;`';

describe('a processor call replaced by an object', () => {
  describe.each<EvalStrategy>(['hybrid', 'execute', 'static'])(
    'with %s evaluation',
    (strategy) => {
      it.each([
        ['the body of an arrow function', `export const f = () => ${box};`],
        ['a body in parentheses', `export const f = () => (\n  ${box}\n);`],
        ['a body after a comment', `export const f = () => /* a */ ${box};`],
        ['the start of a body', `export const f = (a) => ${box} || a;`],
        ['a body that reads a member', `export const f = () => ${box}.name;`],
        ['a class field', `export class A { f = () => ${box}; }`],
        ['a default export', `export default () => ${box};`],
        ['a statement', `${box};`],
        ['a statement in parentheses', `(${box});`],
        ['a statement after a comment', `/* a */ ${box};`],
        ['a statement that reads a member', `${box}.name;`],
        ['the start of a sequence', `${box}, 1;`],
        ['the test of a condition', `${box} ? 1 : 2;`],
        ['the branches of an if', `if (Base) ${box};\nelse ${box};`],
        ['a statement in a function', `export function f() { ${box}; }`],
      ])('builds as %s', async (_, line) => {
        const { cssText } = await run([line], { strategy });

        expect(cssText).toContain('color:red');
      });
    }
  );

  it('builds before a type assertion', async () => {
    const { cssText } = await run(
      [`export const f = () => ${box} as unknown;`, `${box} as unknown;`],
      { entry: 'entry.ts' }
    );

    expect(cssText.match(/color:red/g)).toHaveLength(2);
  });

  it('does not become an argument of the line before', async () => {
    const { cssText } = await run([
      'const last = call',
      box,
      'export const className = css`content: "${calls.length}";`',
      'export default last',
    ]);

    expect(cssText).toContain('content:"0"');
  });

  it.each([
    [
      'the body of an arrow function',
      `export const f = () => (call(1), ${box});`,
    ],
    ['a statement', `call(1), ${box};`],
  ])('does not lose silently what stands before it in %s', async (_, line) => {
    await expect(
      run([line, 'export const className = css`content: "${calls.length}";`'])
    ).rejects.toThrow('Expected a semicolon');
  });

  it.each<[string, EvalStrategy]>([
    ['0', 'static'],
    ["window.track('x')", 'hybrid'],
    ["window.track('x')", 'execute'],
    ["window.track('x')", 'static'],
  ])(
    'gives its class to a style after %s and a comma, %s',
    async (before, strategy) => {
      const { cssText } = await run(
        [
          `import { inner } from './inner.js';`,
          'export const className = css`.${inner} { top: 0; }`;',
        ],
        {
          files: {
            'inner.js': `import { css } from 'test-processors';\nexport const inner = (${before}, css\`color: red;\`);`,
          },
          strategy,
        }
      );

      expect(cssText).toContain('top:0');
    }
  );

  it('is returned from an arrow function at run time', async () => {
    const { code } = await run([
      'export const f = () => classes`color: red;`;',
    ]);
    const [, returned] = code.match(/export const f = \(\) => ([^;]*);/) ?? [];

    expect(returned).toMatch(/^\(\{\s*root: "\w+"\s*\}\)$/);
  });

  it.each([
    ['a value', 'export const a = classes`color: red;`;', 'a = {'],
    [
      'a branch',
      'export const f = (a) => a ? classes`color: red;` : a;',
      '? {',
    ],
    ['a default export', 'export default classes`color: red;`;', 'default {'],
    [
      'a returned value',
      'export function f() { return classes`color: red;`; }',
      'return {',
    ],
    ['an argument', 'call(classes`color: red;`);', 'call({'],
  ])('gets no parentheses as %s', async (_, line, expected) => {
    const { code } = await run([line]);

    expect(code).toContain(expected);
  });
});
