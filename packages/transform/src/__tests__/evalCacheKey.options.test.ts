import { getEvalCacheKey } from '../transform/evalSession';
import {
  loadWywOptions,
  type PartialOptions,
} from '../transform/helpers/loadWywOptions';

// `babelOptions` is not a typed option, yet callers pass it and the options
// loader keeps it.
type Options = PartialOptions & { babelOptions?: unknown };

const asyncResolve = async (): Promise<string | null> => null;

const keyOf = (options: Options) =>
  getEvalCacheKey(
    loadWywOptions({ configFile: false, ...options } as PartialOptions),
    undefined,
    asyncResolve,
    undefined,
    '/project'
  );

const tagResolverOf = (processor: string) => (source: string) =>
  source === processor ? `/project/${processor}.js` : null;

const createOptions = (): Options => ({
  tagResolver: tagResolverOf('processor'),
  babelOptions: {
    plugins: [['plugin', { mode: 'loose', pattern: /\.tsx?$/ }]],
  },
  rules: [
    { action: 'ignore', test: /node_modules/ },
    {
      action: 'ignore',
      test: (filename: string) => filename.endsWith('.d.ts'),
    },
  ],
});

describe('getEvalCacheKey with tagResolver, babelOptions and rules', () => {
  it('gives equal options created anew the same key', () => {
    expect(keyOf(createOptions())).toBe(keyOf(createOptions()));
    expect(keyOf({})).toBe(keyOf({}));
  });

  it('gives another key for a tagResolver with other source text', () => {
    expect(keyOf(createOptions())).not.toBe(
      keyOf({
        ...createOptions(),
        tagResolver: (source: string) =>
          source === 'processor' ? '/project/other.js' : null,
      })
    );
  });

  it('tells bound functions apart by their identity', () => {
    const resolve = (source: string) => source;

    expect(keyOf({ tagResolver: resolve.bind(null) })).not.toBe(
      keyOf({ tagResolver: resolve.bind(null) })
    );
  });

  it('gives a key to babelOptions with a cycle and a bigint', () => {
    const cyclicOf = (size: bigint) => {
      const cyclic: Record<string, unknown> = { size };
      cyclic.self = cyclic;
      return { cyclic };
    };

    const key = keyOf({ babelOptions: cyclicOf(10n) });

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(keyOf({ babelOptions: cyclicOf(10n) })).toBe(key);
    expect(keyOf({ babelOptions: cyclicOf(11n) })).not.toBe(key);
  });
});
