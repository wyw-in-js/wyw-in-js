import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { transform } from '../transform';
import { EventEmitter } from '../utils/EventEmitter';

const processorFile = join(__dirname, '__fixtures__', 'test-css-processor.js');

const run = async (root: string, entryFile: string) =>
  transform(
    {
      cache: new TransformCacheCollection(),
      eventEmitter: new EventEmitter(
        () => {},
        () => 0,
        () => {}
      ),
      options: {
        filename: entryFile,
        root,
        pluginOptions: {
          configFile: false,
          eval: { strategy: 'static' },
          tagResolver: (source, tag) =>
            source === 'test-css-processor' && tag === 'css'
              ? processorFile
              : null,
        },
      },
    },
    readFileSync(entryFile, 'utf8'),
    async (what: string) =>
      what === 'test-css-processor'
        ? processorFile
        : join(root, `${what.replace(/^\.\//, '')}.ts`)
  );

describe('static strategy with a css class imported from another module', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wyw-imported-css-class-'));

    writeFileSync(
      join(root, 'tokens.ts'),
      'export const space = { s2: 2, s18: 18 } as const;\n'
    );

    // A css tag evaluated in its own module and re-used by the entry file.
    writeFileSync(
      join(root, 'typography.ts'),
      dedent`
        import { css } from 'test-css-processor';

        export const textClasses = {
          small: css\`
            font-size: 12px;
          \`,
        } as const;
      `
    );
  });

  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  it('resolves an imported class aliased next to a runtime call', async () => {
    writeFileSync(
      join(root, 'styles.ts'),
      "import { css } from 'test-css-processor'; export const marker = css`color: blue;`;"
    );
    writeFileSync(
      join(root, 'component.ts'),
      dedent`
        import { cx } from 'test-css-processor';
        import { marker } from './styles';
        export const alias = marker;
        const wrap = (fn) => fn;
        export const render = wrap(() => cx(marker));
      `
    );
    const entryFile = join(root, 'entry.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css } from 'test-css-processor';
        import { alias } from './component';
        export const parent = css\`.${'${alias}'} { color: red; }\`;
      `
    );

    const result = await run(root, entryFile);
    expect(result.code).toContain('./component');
    expect(result.dependencies).toContain(join(root, 'component.ts'));
    expect(result.cssText).toContain('color:red');
  });

  it('resolves every interpolation when no css class is imported', async () => {
    const entryFile = join(root, 'without-class.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css, cx } from 'test-css-processor';
        import { space } from './tokens';

        export const kbdCss = css\`
          min-width: ${'${space.s18}'}px;
        \`;

        export const Group = () =>
          cx(css\`
            gap: ${'${space.s2}'}px;
          \`);
      `
    );

    await expect(run(root, entryFile)).resolves.toBeDefined();
  });

  // The wrapping cx() call is a mutation hazard seed, so without the
  // processor-managed-argument exemption it marks `space` as mutated. Every
  // later interpolation reached through the deferred-execution path then loses
  // that import, is never enumerated as a static candidate, and is reported
  // unresolved with no reason attached.
  it('resolves interpolations that follow a cx()-wrapped tag', async () => {
    const entryFile = join(root, 'with-class.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css, cx } from 'test-css-processor';
        import { space } from './tokens';
        import { textClasses } from './typography';

        export const kbdCss = cx(
          textClasses.small,
          css\`
            min-width: ${'${space.s18}'}px;
          \`
        );

        export const Group = () =>
          cx(css\`
            gap: ${'${space.s2}'}px;
          \`);
      `
    );

    await expect(run(root, entryFile)).resolves.toBeDefined();
  });

  // A real-world shape where the later tag is at module scope rather than
  // inside a component.
  it('resolves a later module-scope tag after a cx()-wrapped tag', async () => {
    const entryFile = join(root, 'module-scope-after.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css, cx } from 'test-css-processor';
        import { space } from './tokens';
        import { textClasses } from './typography';

        export const hintsCss = cx(
          textClasses.small,
          css\`
            padding: ${'${space.s18}'}px;
          \`
        );

        export const hintCss = css\`
          gap: ${'${space.s2}'}px;
        \`;
      `
    );

    await expect(run(root, entryFile)).resolves.toBeDefined();
  });

  it.each([
    ['array', '[css`padding: ${space.s18}px;`]'],
    ['object', '{ className: css`padding: ${space.s18}px;` }'],
    ['conditional', "true ? css`padding: ${space.s18}px;` : ''"],
  ])(
    'resolves a processor nested in a %s wrapper argument',
    async (_description, wrappedProcessor) => {
      const entryFile = join(root, 'nested-wrapper.ts');
      writeFileSync(
        entryFile,
        dedent`
          import { css, cx } from 'test-css-processor';
          import { space } from './tokens';

          export const first = cx(${wrappedProcessor});

          export const second = css\`
            gap: ${'${space.s2}'}px;
          \`;
        `
      );

      await expect(run(root, entryFile)).resolves.toBeDefined();
    }
  );

  it('keeps mutation hazards from non-processor wrapper arguments', async () => {
    const entryFile = join(root, 'mutating-wrapper.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css } from 'test-css-processor';
        import { space } from './tokens';

        const mutate = (value, className) => {
          value.s2 = 99;
          return className;
        };

        export const first = mutate(
          space,
          css\`
            padding: ${'${space.s18}'}px;
          \`
        );

        export const second = css\`
          gap: ${'${space.s2}'}px;
        \`;
      `
    );

    await expect(run(root, entryFile)).rejects.toBeDefined();
  });

  it('keeps hazards beside a nested processor in the same argument', async () => {
    const entryFile = join(root, 'mutating-nested-wrapper.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css } from 'test-css-processor';
        import { space } from './tokens';

        const mutate = (value) => {
          value.tokens.s2 = 99;
          return value.className;
        };

        export const first = mutate({
          tokens: space,
          className: css\`
            padding: ${'${space.s18}'}px;
          \`,
        });

        export const second = css\`
          gap: ${'${space.s2}'}px;
        \`;
      `
    );

    await expect(run(root, entryFile)).rejects.toBeDefined();
  });

  it('keeps mutation hazards nested inside a processor argument', async () => {
    const entryFile = join(root, 'mutating-interpolation.ts');
    writeFileSync(
      entryFile,
      dedent`
        import { css, cx } from 'test-css-processor';
        import { space } from './tokens';

        const mutate = (value) => {
          value.s2 = 99;
          return value.s18;
        };

        export const first = cx(css\`
          padding: ${'${mutate(space)}'}px;
        \`);

        export const second = css\`
          gap: ${'${space.s2}'}px;
        \`;
      `
    );

    await expect(run(root, entryFile)).rejects.toBeDefined();
  });
});
