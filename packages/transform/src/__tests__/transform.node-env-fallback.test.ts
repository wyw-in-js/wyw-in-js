import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import type { PluginOptions } from '../types';

type Strategy = 'execute' | 'hybrid' | 'static';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const styledProcessorFile = join(
  __dirname,
  '__fixtures__',
  'test-styled-processor.js'
);

const resolveImport = async (what: string, importer: string) => {
  if (what === 'test-css-processor') {
    return processorFile;
  }

  if (what === 'test-styled-processor') {
    return styledProcessorFile;
  }

  const file = `${resolve(dirname(importer), what)}.ts`;
  return existsSync(file) ? file : null;
};

const setNodeEnv = (value: string | undefined) => {
  if (value === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = value;
  }
};

describe('process.env.NODE_ENV that static resolution counts as not set', () => {
  const original = process.env.NODE_ENV;
  let root: string;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'wyw-node-env-')));
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    setNodeEnv(original);
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  /** Where the warnings point and which expression they name. */
  const warnings = () =>
    warn.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes('NODE_ENV'))
      .map((message) => {
        const [, file, source] = message.match(
          /^\[wyw-in-js\] (.*?): `([^]*?)` is computed as if/
        )!;
        return `${file.replace(`${root}/`, '')} ${source}`;
      });

  const write = (files: Record<string, string>) =>
    Object.entries(files).forEach(([name, code]) =>
      writeFileSync(join(root, name), code)
    );

  /** The CSS value of every file that has a style. */
  const build = async (
    strategy: Strategy,
    names: string[],
    cache = new TransformCacheCollection()
  ) => {
    const values: Array<string | undefined> = [];
    try {
      for (const name of names) {
        const filename = join(root, name);
        // eslint-disable-next-line no-await-in-loop
        const { cssText = '' } = await transform(
          {
            cache,
            options: {
              filename,
              root,
              pluginOptions: {
                configFile: false,
                eval: { strategy },
                tagResolver: (source: string, tag: string) => {
                  if (source === 'test-css-processor' && tag === 'css') {
                    return processorFile;
                  }

                  return source === 'test-styled-processor' && tag === 'styled'
                    ? styledProcessorFile
                    : null;
                },
              } as Partial<PluginOptions> as PluginOptions,
            },
          },
          readFileSync(filename, 'utf8'),
          resolveImport
        );
        values.push(cssText.match(/--value:\s*([^;}]*)/)?.[1].trim());
      }
    } finally {
      disposeEvalBroker(cache);
    }
    return values;
  };

  const style = (value: string, before = '') =>
    [
      "import { css } from 'test-css-processor';",
      before,
      `export const className = css\`--value: \${${value}};\`;`,
    ].join('\n');

  const isProduction = "process.env.NODE_ENV === 'production'";
  const color = `${isProduction} ? 'red' : 'blue'`;

  describe.each<Strategy>(['hybrid', 'static'])('with %s', (strategy) => {
    it.each<[string, string, string, string, string]>([
      ['a comparison', color, '', 'blue', `3:41 ${isProduction}`],
      [
        'typeof',
        'typeof process.env.NODE_ENV',
        '',
        'undefined',
        '3:41 typeof process.env.NODE_ENV',
      ],
      [
        'the left side of ??',
        "process.env.NODE_ENV ?? 'none'",
        '',
        'none',
        "3:41 process.env.NODE_ENV ?? 'none'",
      ],
      [
        'the left side of ||',
        "process.env.NODE_ENV || 'none'",
        '',
        'none',
        "3:41 process.env.NODE_ENV || 'none'",
      ],
      [
        'the left side of &&',
        "(process.env.NODE_ENV && 'some') || 'none'",
        '',
        'none',
        "3:42 process.env.NODE_ENV && 'some'",
      ],
      [
        'a variable of a function',
        'pick()',
        "const pick = () => { const mode = process.env.NODE_ENV; return mode === 'production' ? 'red' : 'blue'; };",
        'blue',
        "2:64 mode === 'production'",
      ],
      [
        'a variable of the module',
        'color',
        `const color = ${color};`,
        'blue',
        `2:15 ${isProduction}`,
      ],
      [
        'a computed key',
        "process.env[KEY] === 'production' ? 'red' : 'blue'",
        "const KEY = 'NODE_ENV';",
        'blue',
        "3:41 process.env[KEY] === 'production'",
      ],
      [
        'the right side of a comparison',
        "'production' === process.env.NODE_ENV ? 'red' : 'blue'",
        '',
        'blue',
        "3:41 'production' === process.env.NODE_ENV",
      ],
      [
        'a variable that a call reads too',
        'color',
        `const color = ${color}; const twice = (value) => value + value; const both = twice(color);`,
        'blue',
        `2:15 ${isProduction}`,
      ],
    ])(
      'reports %s and keeps its value',
      async (_, value, before, expected, place) => {
        setNodeEnv('production');
        write({ 'entry.ts': style(value, before) });

        expect(await build(strategy, ['entry.ts'])).toEqual([expected]);
        expect(warnings()).toEqual([`entry.ts:${place}`]);
      }
    );

    it('reports a read next to imported values', async () => {
      setNodeEnv('production');
      write({
        'colors.ts': "export const red = 'red'; export const blue = 'blue';",
        'direct.ts': style(
          `${isProduction} ? red : blue`,
          "import { red, blue } from './colors';"
        ),
        'later.ts': style(
          `\`\${blue} \${${color}}\``,
          "import { blue } from './colors';"
        ),
      });

      expect(await build(strategy, ['direct.ts', 'later.ts'])).toEqual([
        'blue',
        'blue blue',
      ]);
      // The place is the start of the interpolation, the text is the read.
      expect(warnings()).toEqual([
        `direct.ts:3:41 ${isProduction}`,
        `later.ts:3:41 ${isProduction}`,
      ]);
    });

    it('reports a read in a local object next to imported values', async () => {
      setNodeEnv('production');
      write({
        'colors.ts': "export const red = 'red'; export const blue = 'blue';",
        'direct.ts': style(
          'flags.isProduction ? red : blue',
          `import { red, blue } from './colors'; const flags = { isProduction: ${isProduction} };`
        ),
        'variable.ts': style(
          'color',
          `import { red, blue } from './colors'; const flags = { isProduction: ${isProduction} }; const color = flags.isProduction ? red : blue;`
        ),
      });

      expect(await build(strategy, ['direct.ts', 'variable.ts'])).toEqual([
        'blue',
        'blue',
      ]);
      expect(warnings()).toEqual([
        `direct.ts:2:69 ${isProduction}`,
        `variable.ts:2:69 ${isProduction}`,
      ]);
    });

    it('reports a read in a local object that a function of the page uses', async () => {
      setNodeEnv('production');
      write({
        'entry.ts': [
          "import { styled } from 'test-styled-processor';",
          `const flags = { isProduction: ${isProduction} };`,
          'export const Box = styled.div`color: ${(props) => flags.isProduction && props.color};`;',
        ].join('\n'),
      });

      await build(strategy, ['entry.ts']);
      expect(warnings()).toEqual([`entry.ts:2:31 ${isProduction}`]);
    });

    it('reports a read next to styles of an imported file', async () => {
      setNodeEnv('production');
      const theme = [
        "import { css } from 'test-css-processor';",
        "import { styled } from 'test-styled-processor';",
        'export const Root = styled.div`color: red;`;',
        'export const Debug = styled.div`color: blue;`;',
      ];
      write({
        'assign.ts': [
          ...theme,
          `export const Card = Object.assign(Root, { Icon: ${isProduction} ? Root : Debug });`,
        ].join('\n'),
        'object.ts': [
          ...theme,
          `export const theme = { Root: styled.div\`color: red;\`, color: ${color} };`,
        ].join('\n'),
        'pick.ts': [
          "import { Debug, Root } from './assign';",
          `export const Card = Object.assign(${isProduction} ? Root : Debug, { size: 1 });`,
        ].join('\n'),
        'repeated.ts': [
          ...theme,
          `export const theme = { Root: styled.div\`color: red;\`, color: ${color}, other: ${color} };`,
        ].join('\n'),
        'useAssign.ts': style(
          'Card.Icon.displayName',
          "import { Card } from './assign';"
        ),
        'useObject.ts': style(
          'theme.color',
          "import { theme } from './object';"
        ),
        'usePick.ts': style(
          'Card.displayName',
          "import { Card } from './pick';"
        ),
        'useVariable.ts': style(
          'Card.displayName',
          "import { Card } from './variable';"
        ),
        'variable.ts': [
          ...theme,
          `const isProd = ${isProduction};`,
          `export const other = ${isProduction} ? 1 : 2;`,
          'export const Card = isProd ? Root : Debug;',
        ].join('\n'),
        'useRepeated.ts': style(
          'theme.color',
          "import { theme } from './repeated';"
        ),
      });

      expect(
        await build(strategy, ['useAssign.ts', 'useObject.ts', 'usePick.ts'])
      ).toEqual(['Debug', 'blue', 'Debug']);
      expect(warnings()).toEqual([
        `assign.ts:5:49 ${isProduction}`,
        `object.ts:5:62 ${isProduction}`,
        `pick.ts:2:35 ${isProduction}`,
      ]);

      // Processors rewrite the file before its value is computed. A read that
      // the file has twice cannot be told apart then.
      warn.mockClear();
      expect(await build(strategy, ['useRepeated.ts'])).toEqual(['blue']);
      expect(warnings()).toEqual([`repeated.ts ${isProduction}`]);

      // A read that has its place already is not reported again without one.
      warn.mockClear();
      expect(await build(strategy, ['useVariable.ts'])).toEqual(['Debug']);
      expect(warnings()).toEqual([`variable.ts:5:16 ${isProduction}`]);
    });

    it('reports a read of an imported file once, there', async () => {
      setNodeEnv('production');
      write({
        'barrel.ts': "export * from './theme';",
        'first.ts': style('color', "import { color } from './theme';"),
        'function.ts': style(
          'getColor()',
          "import { getColor } from './theme';"
        ),
        'second.ts': style('color', "import { color } from './barrel';"),
        'theme.ts': dedent`
          const mode = ${color};
          export const color = mode;
          export const getColor = () => ${color};
        `,
      });

      expect(await build(strategy, ['first.ts', 'second.ts'])).toEqual([
        'blue',
        'blue',
      ]);
      expect(warnings()).toEqual([`theme.ts:1:14 ${isProduction}`]);

      expect(await build(strategy, ['function.ts'])).toEqual(['blue']);
      expect(warnings()).toEqual([
        `theme.ts:1:14 ${isProduction}`,
        `theme.ts:3:31 ${isProduction}`,
      ]);
    });

    it('is silent about an export that no style uses', async () => {
      setNodeEnv('production');
      write({
        'entry.ts': style('size', "import { size } from './theme';"),
        'theme.ts': `export const color = ${color};\nexport const size = '1px';`,
      });

      expect(await build(strategy, ['entry.ts'])).toEqual(['1px']);
      expect(warnings()).toEqual([]);
    });

    it('reports a place once when the file is transformed again', async () => {
      setNodeEnv('production');
      write({ 'entry.ts': style(color) });
      const cache = new TransformCacheCollection();

      await build(strategy, ['entry.ts', 'entry.ts'], cache);
      await build(strategy, ['entry.ts']);

      expect(warnings()).toEqual([`entry.ts:3:41 ${isProduction}`]);
    });

    it.each<[string, string | undefined, string, string, string]>([
      ['a comparison with another value', 'development', color, '', 'blue'],
      [
        'a value equal to the fallback',
        'development',
        "process.env.NODE_ENV || 'development'",
        '',
        'development',
      ],
      ['NODE_ENV that is not set', undefined, color, '', 'blue'],
      [
        'typeof when it is not set',
        undefined,
        'typeof process.env.NODE_ENV',
        '',
        'undefined',
      ],
      [
        'another variable',
        'production',
        "process.env.THEME === 'production' ? 'red' : 'blue'",
        '',
        'blue',
      ],
      [
        'a local `process`',
        'production',
        color,
        "const process = { env: { NODE_ENV: 'production' } };",
        'red',
      ],
      [
        'a branch that is not taken',
        'production',
        `on ? 'red' : ${color}`,
        'const on = true;',
        'red',
      ],
    ])('is silent about %s', async (_, nodeEnv, value, before, expected) => {
      setNodeEnv(nodeEnv);
      write({ 'entry.ts': style(value, before) });

      expect(await build(strategy, ['entry.ts'])).toEqual([expected]);
      expect(warnings()).toEqual([]);
    });
  });

  it.each<[string, Strategy, string, string]>([
    ['execute reads it', 'execute', color, ''],
    [
      'the text of the warning is followed',
      'hybrid',
      "String(process.env.NODE_ENV) === 'production' ? 'red' : 'blue'",
      '',
    ],
    [
      'the evaluator computes the value',
      'hybrid',
      'join(color)',
      `const join = (value) => [value].join('');\nconst color = ${color};`,
    ],
  ])(
    'is silent about the real value: %s',
    async (_, strategy, value, before) => {
      setNodeEnv('production');
      write({
        'entry.ts': style(value, before),
        'importer.ts': style('value', "import { value } from './theme';"),
        'theme.ts': `${before}\nexport const value = ${value};`,
      });

      expect(await build(strategy, ['entry.ts', 'importer.ts'])).toEqual([
        'red',
        'red',
      ]);
      expect(warnings()).toEqual([]);
    }
  );

  // Its value is pasted into the code that the evaluator runs.
  it('reports a read in a local object that the evaluator gets', async () => {
    setNodeEnv('production');
    write({
      'entry.ts': style(
        "[theme.color, 'x'].join('-')",
        `const theme = { color: ${color} };`
      ),
    });

    expect(await build('hybrid', ['entry.ts'])).toEqual(['blue-x']);
    expect(warnings()).toEqual([`entry.ts:2:24 ${isProduction}`]);
  });

  it('says what it is, what will change and what to write', async () => {
    setNodeEnv('production');
    write({ 'entry.ts': style(color) });
    await build('hybrid', ['entry.ts']);

    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      `[wyw-in-js] ${root}/entry.ts:3:41: \`${isProduction}\` is computed as if \`process.env.NODE_ENV\` were not set. ` +
        'It is "production" in this build, which gives another result. ' +
        'eval.strategy "execute" reads the real value, and wyw-in-js 3.0 will read it with every strategy, so styles that use this expression can change or stop the build. ' +
        'To read the real value now, set eval.strategy to "execute" or, with "hybrid", write a comparison with `String(process.env.NODE_ENV)`, ' +
        "for example `String(process.env.NODE_ENV) === 'production'`.",
    ]);
  });
});
