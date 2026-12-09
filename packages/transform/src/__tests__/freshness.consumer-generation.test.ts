/**
 * Freshness of a root whose dependency chain another root has already
 * brought up to date: the root compares the chain with its own state, not
 * with the state of the modules in between.
 */
import { expectScenario } from './__utils__/freshness/expectScenario';
import {
  fromCache,
  runtimeValue,
  styled,
} from './__utils__/freshness/scenarios/sources';

const TIMEOUT = 60_000;

const chainOf = (root: string) => ({
  prepared: ['palette.ts', root, 'theme.ts'],
  evaluated: ['palette.ts', root, 'theme.ts'],
});

describe('freshness of a root over a shared chain', () => {
  it(
    'reaches a root with an edit that another root applied to the shared chain first',
    async () => {
      await expectScenario({
        id: 'shared-chain-edit',
        title: 'rootA and rootB read accent from theme.ts → palette.ts',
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
          'theme.ts': [
            "import { base } from './palette';",
            '',
            'export const accent = (() => `${base}-accent`)();',
            '',
          ].join('\n'),
          'palette.ts': runtimeValue('base', 'blue'),
        },
        steps: [
          {
            do: 'transform',
            calls: [{ file: 'rootA.ts' }],
            expect: {
              css: { 'rootA.ts': ['color:blue-accent;'] },
              ...chainOf('rootA.ts'),
            },
          },
          {
            do: 'transform',
            calls: [{ file: 'rootB.ts' }],
            note: 'the chain is cached: only the new root is computed',
            expect: {
              css: { 'rootB.ts': ['border-color:blue-accent;'] },
              prepared: ['rootB.ts'],
              evaluated: ['rootB.ts'],
            },
          },
          { do: 'write', files: { 'palette.ts': runtimeValue('base', 'red') } },
          {
            do: 'transform',
            calls: [{ file: 'rootB.ts' }],
            expect: {
              css: { 'rootB.ts': ['border-color:red-accent;'] },
              ...chainOf('rootB.ts'),
            },
          },
          {
            do: 'transform',
            calls: [{ file: 'rootA.ts' }],
            note:
              'the chain is fresh again, but newer than rootA: rootA is ' +
              'recomputed over it',
            expect: {
              css: { 'rootA.ts': ['color:red-accent;'] },
              prepared: ['rootA.ts'],
              evaluated: ['rootA.ts'],
            },
          },
          {
            do: 'transform',
            calls: [{ file: 'rootA.ts' }],
            expect: {
              css: { 'rootA.ts': ['color:red-accent;'] },
              ...fromCache,
            },
          },
        ],
      });
    },
    TIMEOUT
  );
});
