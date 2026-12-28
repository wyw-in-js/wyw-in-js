import { readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import type { EvalStrategy, PluginOptions } from '../types';

import { withProject } from './__utils__/project';

const getProcessor = (tag: string) =>
  join(__dirname, '__fixtures__', `test-${tag}-processor.js`);

const run = (
  strategy: EvalStrategy,
  lines: string[],
  { entry = 'entry.ts', pragmas = [] as string[] } = {}
) =>
  withProject(
    {
      [entry]: [
        ...pragmas,
        "import { css, styled } from 'test-processors';",
        "import { last, theme, ui } from './theme';",
        ...lines,
      ].join('\n'),
      'theme.ts': [
        'export const theme = {',
        "  color: 'red',",
        "  deep: { color: 'blue' },",
        "  get: () => 'green',",
        '};',
        'export const ui = { Button: () => null };',
        "export const last = 'last';",
      ].join('\n'),
    },
    async (project) => {
      const cache = new TransformCacheCollection();
      const filename = project.path(entry);

      try {
        const { cssText } = await transform(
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
              ? resolve(dirname(importer), `${what}.ts`)
              : getProcessor('css')
        );

        return cssText ?? '';
      } finally {
        disposeEvalBroker(cache);
      }
    }
  );

describe.each<EvalStrategy>(['hybrid', 'execute'])(
  'a style with an optional chain and %s evaluation',
  (strategy) => {
    it.each([
      [
        'a chain before a value',
        'a: ${theme?.color}; b: ${last};',
        '{a:red;b:last;}',
      ],
      [
        'a chain between two values',
        'a: ${last}; b: ${theme?.color}; c: ${last};',
        '{a:last;b:red;c:last;}',
      ],
      [
        'two chains with a value after each',
        'a: ${theme?.color}; b: ${last}; c: ${theme?.deep.color}; d: ${last};',
        '{a:red;b:last;c:blue;d:last;}',
      ],
      [
        'a chain with two optional members',
        'a: ${theme?.deep?.color}; b: ${last};',
        '{a:blue;b:last;}',
      ],
      [
        'an optional call',
        'a: ${theme.get?.()}; b: ${last};',
        '{a:green;b:last;}',
      ],
      [
        'a chain on a local constant',
        'a: ${local?.color}; b: ${last};',
        '{a:pink;b:last;}',
      ],
      [
        'a chain in the last place',
        'a: ${last}; b: ${theme?.color};',
        '{a:last;b:red;}',
      ],
      [
        'a chain with a fallback',
        "a: ${theme?.color ?? 'x'}; b: ${last};",
        '{a:red;b:last;}',
      ],
    ])('gives each place its own value: %s', async (_, style, expected) => {
      const cssText = await run(strategy, [
        "const local = { color: 'pink' };",
        `export const className = css\`${style}\`;`,
      ]);

      expect(cssText.replace(/\s/g, '')).toContain(expected);
    });

    it('keeps the values after a chain in a processor call', async () => {
      const cssText = await run(strategy, [
        'export const Box = styled(ui?.Button)`a: ${last}; b: ${theme.color};`;',
      ]);

      expect(cssText.replace(/\s/g, '')).toContain('{a:last;b:red;}');
    });

    it('keeps the values of a later style of the file', async () => {
      const cssText = await run(strategy, [
        'export const first = css`a: ${theme?.color};`;',
        'export const second = css`b: ${last};`;',
      ]);

      expect(cssText.replace(/\s/g, '')).toMatch(/\{a:red;\}.*\{b:last;\}/);
    });

    it('keeps the values of a later style when a class holds the first', async () => {
      const cssText = await run(strategy, [
        'const double = (value: number) => value * 2;',
        'const decorate = (_: string) => (_target: object, _key: string) => {};',
        'export class Holder {',
        '  static first = css`a: ${theme?.deep?.color}; b: ${double(2)};`;',
        '  @decorate(css`c: ${last};`) method() {}',
        '}',
      ]);

      expect(cssText.replace(/\s/g, '')).toMatch(
        /\{a:blue;b:4;\}.*\{c:last;\}/
      );
    });

    // The test processor writes `var(--…)` only for a value that is a function.
    it('keeps a style function after a chain', async () => {
      const cssText = await run(strategy, [
        'export const Box = styled.div`a: ${theme?.color}; b: ${last}; c: ${(props) => props.c};`;',
      ]);

      expect(cssText.replace(/\s/g, '')).toMatch(
        /\{a:red;b:last;c:var\(--[\w-]+\);\}/
      );
    });

    // `<b />` compiles to `String('b', null)`, so the test needs no JSX runtime.
    it('keeps the values after self-closing JSX', async () => {
      const cssText = await run(
        strategy,
        ['export const className = css`a: ${<b />}; b: ${last};`;'],
        {
          entry: 'entry.tsx',
          pragmas: ['/** @jsxRuntime classic */', '/** @jsx String */'],
        }
      );

      expect(cssText.replace(/\s/g, '')).toContain('{a:b;b:last;}');
    });
  }
);

// A TypeScript file gives such a literal and its only text the same position.
it.each<EvalStrategy>(['hybrid', 'execute', 'static'])(
  'keeps the values after a template literal without values with %s evaluation',
  async (strategy) => {
    const cssText = await run(strategy, [
      'export const className = css`a: ${`x`}; b: ${last};`;',
    ]);

    expect(cssText.replace(/\s/g, '')).toContain('{a:x;b:last;}');
  }
);
