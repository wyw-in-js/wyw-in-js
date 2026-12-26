/* eslint-env jest */
import { join } from 'path';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const lines = (...source: string[]): string => source.join('\n');

const cssImport = `import { css } from 'test-css-processor';`;
const functionSize = `function size() { return '4px'; }`;
const arrowSize = `const size = () => '4px';`;
const cssOfSize = 'export const cls = css`width: ${size()};`;';
const setup = lines('function setup() { start(); }', 'setup();');

describe.each(['execute', 'hybrid', 'static'] as const)(
  'annotation comments of removed statements (%s strategy)',
  (strategy) => {
    let cache: TransformCacheCollection;

    beforeEach(() => {
      cache = new TransformCacheCollection();
    });

    afterEach(() => {
      disposeEvalBroker(cache);
    });

    // Returns the output without the import and the class name.
    const run = async (...source: string[]): Promise<string> => {
      const { code } = await transform(
        {
          cache,
          options: {
            filename: join(__dirname, 'annotation-comments.js'),
            root: __dirname,
            pluginOptions: {
              configFile: false,
              eval: { strategy },
              tagResolver: (from: string, tag: string) =>
                from === 'test-css-processor' && tag === 'css'
                  ? processorFile
                  : null,
            },
          },
        },
        lines(cssImport, ...source, ''),
        async () => processorFile
      );
      return code.replace(/\n*export const cls = .*$/, '');
    };

    it.each([
      ['a function', lines('/* @__NO_SIDE_EFFECTS__ */', functionSize)],
      ['a constant', lines('/*#__NO_SIDE_EFFECTS__*/', arrowSize)],
      ['a line comment', lines('// @__NO_SIDE_EFFECTS__', functionSize)],
      ['the same line', `/* @__NO_SIDE_EFFECTS__ */ ${functionSize}`],
      [
        'a doc comment',
        lines('/**', ' * @__NO_SIDE_EFFECTS__', ' */', functionSize),
      ],
      [
        'empty lines',
        lines('/* @__NO_SIDE_EFFECTS__ */', '', '', functionSize, ''),
      ],
      [
        'functions that use each other',
        lines(
          '/* @__NO_SIDE_EFFECTS__ */',
          'const unit = () => "px";',
          '/* @__NO_SIDE_EFFECTS__ */',
          'const size = () => 4 + unit();'
        ),
      ],
    ])('removes the annotation of %s', async (_, declaration) => {
      expect(await run(declaration, setup, cssOfSize)).toBe(setup);
    });

    it('removes a pure annotation in front of a removed constant', async () => {
      expect(
        await run(
          'function setup() { start(); }',
          '/* @__PURE__ */',
          `const size = () => '4px';`,
          'setup();',
          cssOfSize
        )
      ).toBe(setup);
    });

    it('keeps the other comments around the annotation', async () => {
      expect(
        await run(
          '/** The size. */',
          '/* @__NO_SIDE_EFFECTS__ */',
          '// in pixels',
          functionSize,
          setup,
          cssOfSize
        )
      ).toBe(lines('/** The size. */', '', '// in pixels', setup));
    });

    it('keeps the line break after a statement in front of the annotation', async () => {
      expect(
        await run(
          'export const first = 1 // @__NO_SIDE_EFFECTS__',
          functionSize,
          setup,
          cssOfSize
        )
      ).toBe(lines('export const first = 1;', setup));
    });

    it('removes the annotation inside a function', async () => {
      expect(
        await run(
          'export function render() {',
          '  /* @__NO_SIDE_EFFECTS__ */',
          `  ${arrowSize}`,
          '  const setup = () => { start(); };',
          '  setup();',
          '  return css`width: ${size()};`;',
          '}'
        )
      ).toMatch(
        /^export function render\(\) \{\n {2}const setup = \(\) => \{ start\(\); \};\n/
      );
    });

    it('keeps the annotation of a function that stays', async () => {
      expect(
        await run(arrowSize, '/* @__NO_SIDE_EFFECTS__ */', setup, cssOfSize)
      ).toBe(lines('/* @__NO_SIDE_EFFECTS__ */', '', setup));
    });

    it('keeps the annotation of a function with a style inside', async () => {
      expect(
        await run(
          '/* @__NO_SIDE_EFFECTS__ */',
          functionSize,
          '/* @__NO_SIDE_EFFECTS__ */',
          'export function render() {',
          '  return css`width: ${size()};`;',
          '}'
        )
      ).toMatch(
        /^\/\* @__NO_SIDE_EFFECTS__ \*\/\n\nexport function render\(\) \{/
      );
    });
  }
);
