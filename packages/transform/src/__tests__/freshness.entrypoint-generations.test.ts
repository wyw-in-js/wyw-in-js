/**
 * Freshness of cached entrypoints across edits of their dependencies, with
 * one `TransformCacheCollection` kept between transforms, as a long-lived
 * host session or a bundler in watch mode keeps it.
 *
 * Every value is computed at run time, so only the eval runner can produce
 * it and a stale cached module shows up in the CSS.
 */
import { expectScenario } from './__utils__/freshness/expectScenario';
import {
  fromCache,
  rootWithDep,
  runtimeValue,
  styled,
} from './__utils__/freshness/scenarios/sources';

const TIMEOUT = 60_000;

const theme = [
  "import { base } from './palette';",
  '',
  'export const accent = (() => `${base}-accent`)();',
  '',
].join('\n');

const chain = {
  prepared: ['palette.ts', 'root.ts', 'theme.ts'],
  evaluated: ['palette.ts', 'root.ts', 'theme.ts'],
};

describe('freshness of cached entrypoints', () => {
  it(
    'applies every edit of a transitive runtime dependency once',
    async () => {
      await expectScenario({
        id: 'transitive-edits',
        title: 'consecutive edits of palette.ts under root → theme → palette',
        refs: [],
        files: {
          'root.ts': styled(
            ["import { accent } from './theme';"],
            'color: ${accent};'
          ),
          'theme.ts': theme,
          'palette.ts': runtimeValue('base', 'blue'),
        },
        steps: [
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            expect: { css: { 'root.ts': ['color:blue-accent;'] }, ...chain },
          },
          { do: 'write', files: { 'palette.ts': runtimeValue('base', 'red') } },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            expect: { css: { 'root.ts': ['color:red-accent;'] }, ...chain },
          },
          {
            do: 'write',
            files: { 'palette.ts': runtimeValue('base', 'green') },
          },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            note: 'the second edit in a row reaches the root',
            expect: { css: { 'root.ts': ['color:green-accent;'] }, ...chain },
          },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            note: 'an applied edit is not applied again',
            expect: {
              css: { 'root.ts': ['color:green-accent;'] },
              ...fromCache,
            },
          },
          {
            do: 'write',
            files: { 'palette.ts': runtimeValue('base', 'violet') },
          },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            expect: { css: { 'root.ts': ['color:violet-accent;'] }, ...chain },
          },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            expect: {
              css: { 'root.ts': ['color:violet-accent;'] },
              ...fromCache,
            },
          },
        ],
      });
    },
    TIMEOUT
  );

  it(
    'applies an edit of a dependency from loadDependencyCode once',
    async () => {
      const fullRecompute = {
        prepared: ['dep.ts', 'root.ts'],
        evaluated: ['dep.ts', 'root.ts'],
      };

      await expectScenario({
        id: 'loaded-dependency-edit',
        title: 'an edit of a dependency whose code comes from the loader',
        refs: [],
        files: {
          'root.ts': rootWithDep,
          'dep.ts': runtimeValue('color', 'blue-disk'),
        },
        sessions: {
          default: { loader: { key: 'loader', files: { 'dep.ts': 'loaded' } } },
        },
        steps: [
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            note: 'the loader code is evaluated, not the bytes on disk',
            expect: {
              css: { 'root.ts': ['color:blue-loaded;'] },
              ...fullRecompute,
            },
          },
          {
            do: 'write',
            files: { 'dep.ts': runtimeValue('color', 'red-disk') },
          },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            expect: {
              css: { 'root.ts': ['color:red-loaded;'] },
              ...fullRecompute,
            },
          },
          {
            do: 'transform',
            calls: [{ file: 'root.ts' }],
            note:
              'the new loader code reflects the disk edit the root has ' +
              'already applied: nothing is recomputed',
            expect: {
              css: { 'root.ts': ['color:red-loaded;'] },
              ...fromCache,
            },
          },
        ],
      });
    },
    TIMEOUT
  );

  it(
    'gives a new root of a cached module the latest edit of its dependency',
    async () => {
      await expectScenario({
        id: 'new-root-over-cached-chain',
        title:
          'a new root imports a cached module after its dependency changed',
        refs: [],
        files: {
          'rootA.ts': styled(
            ["import { accent } from './theme';"],
            'color: ${accent};'
          ),
          'rootB.ts': styled(
            ["import { accent } from './theme';"],
            'border-color: ${accent};'
          ),
          'theme.ts': theme,
          'palette.ts': runtimeValue('base', 'blue'),
        },
        steps: [
          {
            do: 'transform',
            calls: [{ file: 'rootA.ts' }],
            expect: {
              css: { 'rootA.ts': ['color:blue-accent;'] },
              prepared: ['palette.ts', 'rootA.ts', 'theme.ts'],
              evaluated: ['palette.ts', 'rootA.ts', 'theme.ts'],
            },
          },
          { do: 'write', files: { 'palette.ts': runtimeValue('base', 'red') } },
          {
            do: 'transform',
            calls: [{ file: 'rootB.ts' }],
            note: 'theme.ts is cached, but its dependency changed on disk',
            expect: {
              css: { 'rootB.ts': ['border-color:red-accent;'] },
              prepared: ['palette.ts', 'rootB.ts', 'theme.ts'],
              evaluated: ['palette.ts', 'rootB.ts', 'theme.ts'],
            },
          },
        ],
      });
    },
    TIMEOUT
  );
});
