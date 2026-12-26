/* eslint-env jest */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { runInNewContext } from 'vm';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import { emitOxcCommonJS } from '../utils/oxcEmit';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

type Strategy = 'execute' | 'hybrid' | 'static';

const transformFiles = async (
  files: Record<string, string>,
  strategy: Strategy
) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wyw-separators-')));
  const cache = new TransformCacheCollection();
  Object.entries(files).forEach(([name, code]) =>
    writeFileSync(join(root, name), code)
  );

  try {
    const result = await transform(
      {
        cache,
        options: {
          filename: join(root, 'entry.js'),
          root,
          pluginOptions: {
            configFile: false,
            eval: { strategy },
            tagResolver: (source: string, tag: string) =>
              source === 'test-css-processor' && tag === 'css'
                ? processorFile
                : null,
          },
        },
      },
      files['entry.js'],
      async (what: string) =>
        what === 'test-css-processor' ? processorFile : join(root, what)
    );
    return { code: result.code, cssText: result.cssText };
  } finally {
    disposeEvalBroker(cache);
    rmSync(root, { force: true, recursive: true });
  }
};

const lines = (...source: string[]): string => source.join('\n');

// Runs the module and returns what it exports.
const run = (code: string): Record<string, unknown> => {
  const exports: Record<string, unknown> = {};
  runInNewContext(emitOxcCommonJS(code, 'entry.js').code, {
    exports,
    module: { exports },
  });
  return JSON.parse(JSON.stringify(exports));
};

const cssImport = `import { css } from 'test-css-processor'`;
const cssOfSize = 'export const cls = css`width: ${size}px;`';
const cssOfSizeCall = 'export const cls = css`width: ${size()}px;`';
const appendTwo = '[1, 2].forEach((item) => list.push(item))';

describe.each(['execute', 'hybrid', 'static'] as const)(
  'statements around a removed one in the output (%s strategy)',
  (strategy) => {
    it.each([
      [
        'an array after a variable',
        lines(
          'export const list = [4]',
          'const size = 4',
          `;${appendTwo}`,
          cssOfSize
        ),
        { list: [4, 1, 2] },
      ],
      [
        'a call after a variable',
        lines(
          'export const list = [4]',
          'const size = 4',
          ';(() => list.push(5))()',
          cssOfSize
        ),
        { list: [4, 5] },
      ],
      [
        'a call after a function',
        lines(
          'export const list = [4]',
          'function size() { return 4 }',
          '(() => list.push(5))()',
          cssOfSizeCall
        ),
        { list: [4, 5] },
      ],
      [
        'an array after a function with a semicolon',
        lines(
          'export const list = [4]',
          'function size() { return 4 };',
          appendTwo,
          cssOfSizeCall
        ),
        { list: [4, 1, 2] },
      ],
      [
        'an array after several removed statements and comments',
        lines(
          'export const list = [4] // list',
          '// base',
          'const base = 2',
          'const size = base * 2 // size',
          `;${appendTwo}`,
          cssOfSize
        ),
        { list: [4, 1, 2] },
      ],
      [
        'an array after an import',
        lines(
          'export const list = [4]',
          `import { size } from './size.js'`,
          `;${appendTwo}`,
          cssOfSize
        ),
        { list: [4, 1, 2] },
      ],
      [
        'a template literal',
        lines(
          'export const list = [4]',
          'export const count = list.length',
          'const size = 4',
          ';`${list.push(5)}`',
          cssOfSize
        ),
        { count: 1, list: [4, 5] },
      ],
      [
        'a regular expression',
        lines(
          'export const list = [4]',
          'const size = 4',
          ';/a/g.test("a") && list.push(5)',
          cssOfSize
        ),
        { list: [4, 5] },
      ],
      [
        'a unary plus',
        lines(
          'export const list = [4]',
          'export const count = list.length',
          'const size = 4',
          ';+list.push(5)',
          cssOfSize
        ),
        { count: 1, list: [4, 5] },
      ],
      [
        'an array behind a default export',
        lines(
          'const list = [4]',
          'export default list',
          'const size = 4',
          `;${appendTwo}`,
          cssOfSize
        ),
        { default: [4, 1, 2] },
      ],
      [
        'an array behind an if without a block',
        lines(
          'export const list = [4]',
          'if (list) list.push(0)',
          'const size = 4',
          `;${appendTwo}`,
          cssOfSize
        ),
        { list: [4, 0, 1, 2] },
      ],
      [
        'an array inside a function',
        lines(
          'export const list = [4]',
          'const add = () => {',
          '  const target = list',
          '  const size = 4',
          '  ;[1, 2].forEach((item) => target.push(item))',
          '  return css`width: ${size}px;`',
          '}',
          'add()'
        ),
        { list: [4, 1, 2] },
      ],
    ])('keeps %s apart from the statement before', async (_, body, want) => {
      const { code, cssText } = await transformFiles(
        {
          'entry.js': lines(cssImport, body, ''),
          'size.js': 'export const size = 4\n',
        },
        strategy
      );

      expect(cssText.replace(/\s/g, '')).toContain('width:4px');
      expect(code).not.toContain('size');
      expect(run(code)).toMatchObject(want);
    });

    it('keeps a directive', async () => {
      const { code } = await transformFiles(
        {
          'entry.js': lines(
            `'use client'`,
            cssImport,
            ';[1, 2].forEach(String)',
            'export const cls = css`width: 4px;`',
            ''
          ),
        },
        strategy
      );

      expect(code).toMatch(/^'use client';\n\[1, 2\]/);
    });

    it.each([
      ['a function', 'export function first() {}'],
      ['an arrow function', 'export default () => {}'],
      ['a block', 'if (list) {}'],
    ])('adds nothing after %s', async (_, first) => {
      const { code } = await transformFiles(
        {
          'entry.js': lines(
            cssImport,
            'export const list = [4]',
            first,
            'const size = 4',
            `;${appendTwo}`,
            cssOfSize,
            ''
          ),
        },
        strategy
      );

      expect(code).toContain(`${first}\n${appendTwo};`);
      expect(run(code)).toMatchObject({ list: [4, 1, 2] });
    });
  }
);

describe.each(['execute', 'hybrid'] as const)(
  'statements around a removed one in an evaluated module (%s strategy)',
  (strategy) => {
    it.each([
      [
        'an unused variable',
        lines(
          'export const list = [4]',
          'export const unused = 4',
          `;${appendTwo}`
        ),
      ],
      [
        'an unused function',
        lines(
          'export const list = [4]',
          'function unused() { return 4 }',
          appendTwo
        ),
      ],
      [
        'two unused functions',
        lines(
          'export const list = [4]',
          'function first() { return 4 }',
          'function second() { return 4 }',
          appendTwo
        ),
      ],
      [
        'an unused import',
        lines(
          'export const list = [4]',
          `import { size } from './size.js'`,
          `;${appendTwo}`,
          'export const unused = size'
        ),
      ],
      [
        'an empty export',
        lines('export const list = [4]', 'export {}', `;${appendTwo}`),
      ],
      [
        'code that reads window',
        lines(
          'export const list = [4]',
          'window.started = true',
          `;${appendTwo}`
        ),
      ],
      [
        'a branch that reads window',
        lines(
          'export const list = [4]',
          `if (typeof window !== 'undefined') { window.started = true }`,
          appendTwo
        ),
      ],
      [
        'a class field that reads window',
        lines(
          `const name = 'started'`,
          'class Store {',
          '  static items = [4, 1, 2]',
          '  static width = window.innerWidth',
          '  ;[name] = true',
          '}',
          'export const list = Store.items'
        ),
      ],
      [
        'a class field in front of a generator',
        lines(
          'class Store {',
          '  static items = [4, 1, 2]',
          '  static width = window.innerWidth',
          '  ;*values() {}',
          '}',
          'export const list = Store.items'
        ),
      ],
    ])('reads the value next to %s', async (_, dependency) => {
      const { cssText } = await transformFiles(
        {
          'entry.js': lines(
            cssImport,
            `import { list } from './list.js'`,
            'export const cls = css`width: ${list.length}px;`',
            ''
          ),
          'list.js': `${dependency}\n`,
          'size.js': 'export const size = 4\n',
        },
        strategy
      );

      expect(cssText.replace(/\s/g, '')).toContain('width:3px');
    });

    it('reads a value of the entry next to an import that is known without evaluation', async () => {
      const { cssText } = await transformFiles(
        {
          'entry.js': lines(
            cssImport,
            'const list = [4]',
            `import { size } from './size.js'`,
            `;${appendTwo}`,
            'const count = () => { for (const item of list) if (item === 2) return list.length }',
            'export const cls = css`width: ${size}px; height: ${count()}px;`',
            ''
          ),
          'size.js': 'export const size = 4\n',
        },
        strategy
      );

      expect(cssText.replace(/\s/g, '')).toContain('width:4px;height:3px');
    });
  }
);
