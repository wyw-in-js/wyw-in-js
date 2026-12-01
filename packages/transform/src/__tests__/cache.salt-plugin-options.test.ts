import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { shaker } from '../shaker';
import { transform } from '../transform';
import type { PluginOptions } from '../types';

const ROOT = '/virtual';
const FILE = '/virtual/root.ts';
const SENTINEL = '/virtual/sentinel.ts';
const CODE = 'export const a = 1;\n';

// One resolver for every call: a new resolver without a key changes the salt
// by itself.
const asyncResolve = async (): Promise<string | null> => null;

// `babelOptions` is not a typed option, yet callers pass it and the options
// loader keeps it.
type Options = Partial<PluginOptions> & {
  babelOptions?: Record<string, unknown>;
};

const baseOptions = (): Options => ({
  configFile: false,
  babelOptions: { babelrc: false },
  tagResolver: (source: string, tag: string) =>
    source === 'processor' && tag === 'css' ? '/virtual/processor.js' : null,
});

const run = (cache: TransformCacheCollection, pluginOptions: Options) =>
  transform(
    {
      cache,
      options: { filename: FILE, root: ROOT, pluginOptions },
    },
    CODE,
    asyncResolve
  );

describe('cache key salt of plugin options', () => {
  let cache: TransformCacheCollection;

  beforeEach(async () => {
    cache = new TransformCacheCollection();
    await run(cache, baseOptions());
    cache.add('exports', SENTINEL, ['x']);
  });

  afterEach(() => {
    disposeEvalBroker(cache);
  });

  it('keeps the live cache for equal options in a new object', async () => {
    const salt = cache.getKeySalt();

    await run(cache, baseOptions());

    expect(cache.get('exports', SENTINEL)).toEqual(['x']);
    expect(cache.getKeySalt()).toBe(salt);
  });

  it('a change of tagResolver resets the live cache', async () => {
    const salt = cache.getKeySalt();

    await run(cache, {
      ...baseOptions(),
      tagResolver: (source: string, tag: string) =>
        source === 'other-processor' && tag === 'css'
          ? '/virtual/processor.js'
          : null,
    });

    expect(cache.get('exports', SENTINEL)).toBeUndefined();
    expect(cache.getKeySalt()).not.toBe(salt);
  });

  it('a change of babelOptions resets the live cache', async () => {
    const salt = cache.getKeySalt();

    await run(cache, {
      ...baseOptions(),
      babelOptions: { babelrc: false, configFile: false },
    });

    expect(cache.get('exports', SENTINEL)).toBeUndefined();
    expect(cache.getKeySalt()).not.toBe(salt);
  });

  it('a change of rules resets the live cache', async () => {
    const salt = cache.getKeySalt();

    await run(cache, { ...baseOptions(), rules: [{ action: shaker }] });

    expect(cache.get('exports', SENTINEL)).toBeUndefined();
    expect(cache.getKeySalt()).not.toBe(salt);
  });
});
