import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const transformSource = async (code: string) => {
  const root = mkdtempSync(join(tmpdir(), 'wyw-preeval-local-scopes-'));
  const entryFile = join(root, 'entry.ts');
  const cache = new TransformCacheCollection();
  writeFileSync(entryFile, code);

  try {
    return await transform(
      {
        cache,
        options: {
          filename: entryFile,
          root,
          pluginOptions: {
            configFile: false,
            tagResolver: (source: string, tag: string) =>
              source === 'test-css-processor' && tag === 'css'
                ? processorFile
                : null,
          },
        },
      },
      code,
      async (what: string) =>
        what === 'test-css-processor' ? processorFile : null
    );
  } finally {
    disposeEvalBroker(cache);
    rmSync(root, { force: true, recursive: true });
  }
};

describe('evaluation of locally bound browser names', () => {
  // The eval runner defines the browser globals, so these values come from
  // the local bindings only when the removal of dangerous code leaves them.
  it('evaluates a catch parameter named window', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      let caught = 'none';
      try {
        throw { innerWidth: 12 };
      } catch (window) {
        caught = \`${'${window.innerWidth}'}px\`;
      }

      export const className = css\`--catch-window: ${'${caught}'};\`;
    `);

    expect(result.cssText).toContain('--catch-window:12px');
  }, 30_000);

  it('evaluates a var named window hoisted out of a block', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      const hoisted = (() => {
        {
          var window = { innerWidth: 14 };
        }
        return \`${'${window.innerWidth}'}px\`;
      })();

      export const className = css\`--hoisted-window: ${'${hoisted}'};\`;
    `);

    expect(result.cssText).toContain('--hoisted-window:14px');
  }, 30_000);
});

describe('templates in TypeScript runtime bodies', () => {
  it('reads a namespace const in a template inside the namespace', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      const color = 'red';

      export namespace S {
        const color = 'blue';
        export const className = css\`--c: ${'${color}'};\`;
      }
    `);

    expect(result.cssText).toContain('--c:blue');
  }, 30_000);

  it('keeps an outer binding that a namespace body assigns from', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      const seed = 'red';
      const theme = { color: 'none' };
      namespace N {
        theme.color = seed;
      }

      export const className = css\`--c: ${'${theme.color}'};\`;
    `);

    expect(result.cssText).toContain('--c:red');
  }, 30_000);

  it('keeps an outer binding that an enum member initializer reads', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      const seed = 'red';
      enum E {
        A = seed,
      }

      export const className = css\`--c: ${'${E.A}'};\`;
    `);

    expect(result.cssText).toContain('--c:red');
  }, 30_000);

  it('evaluates an enum inside an interpolated function that reads a local const', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      export function make() {
        const size = 4;
        return css\`--c: ${'${(() => { enum U { A = size } return U.A; })()}'}px;\`;
      }
    `);

    expect(result.cssText).toContain('--c:4px');
  }, 30_000);

  it('resolves an enum member read by another member to the member', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      enum S {
        localStorage = 'a',
        def = localStorage,
      }

      export const className = css\`--c: ${'${S.def}'};\`;
    `);

    expect(result.cssText).toContain('--c:a');
  }, 30_000);

  it('resolves an enum member to the member next to a removed read of the same global', async () => {
    const result = await transformSource(dedent`
      import { css } from 'test-css-processor';

      export const w = window.innerWidth;
      enum E {
        innerWidth = 4,
        half = innerWidth / 2,
      }

      export const className = css\`--c: ${'${E.half}'}px;\`;
    `);

    expect(result.cssText).toContain('--c:2px');
  }, 30_000);

  it.each([
    ['a string member', "'localStorage'"],
    ['a computed template member', '[`localStorage`]'],
    ['a computed string member', "['localStorage']"],
  ])(
    'resolves %s read by another member to the member',
    async (_description, member) => {
      const result = await transformSource(dedent`
        import { css } from 'test-css-processor';

        enum S {
          ${member} = 'a',
          def = localStorage,
        }

        export const className = css\`--c: ${'${S.def}'};\`;
      `);

      expect(result.cssText).toContain('--c:a');
    },
    30_000
  );
});
