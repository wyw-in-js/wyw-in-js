import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import dedent from 'dedent';

import { TransformCacheCollection } from '../cache';
import { nodeFileSystem, type CacheFileSystem } from '../cache/fileSystem';
import { createDetachedServices } from '../eval/brokerSession';
import { oxcShaker } from '../shaker';
import { transform } from '../transform';
import { loadAndParse } from '../transform/Entrypoint.helpers';
import type { IEntrypointCode } from '../transform/Entrypoint.types';
import { createOxcBarrelAnalysisServices } from '../transform/generators/rewriteOxcBarrelCache';
import { loadWywOptions } from '../transform/helpers/loadWywOptions';
import { withDefaultServices } from '../transform/helpers/withDefaultServices';
import { rootLog } from '../transform/rootLog';
import type { Services } from '../transform/types';
import { MemoryFileSystem } from './__utils__/memoryFileSystem';

const processorFile = path.join(
  __dirname,
  '__fixtures__',
  'test-css-processor.js'
);

const pluginOptions = (globalCache = true) => ({
  configFile: false as const,
  features: { globalCache },
  rules: [{ action: oxcShaker }],
  tagResolver: (source: string, tag: string) =>
    source === 'test-css-processor' && tag === 'css' ? processorFile : null,
});

// The file exists only on the memory disk: a read that bypasses the adapter
// of the cache fails with ENOENT.
const filename = '/memory-only-project/token.ts';
const source = 'export const token = "red";';

const createServices = (cache: TransformCacheCollection): Services =>
  withDefaultServices({
    cache,
    options: {
      filename,
      pluginOptions: loadWywOptions(pluginOptions()),
      root: '/memory-only-project',
    },
  });

const codeOf = (services: Services): string | undefined =>
  (loadAndParse(services, filename, undefined, rootLog) as IEntrypointCode)
    .code;

describe('the file system of the transform cache', () => {
  let fileSystem: MemoryFileSystem;
  let cache: TransformCacheCollection;

  beforeEach(() => {
    fileSystem = new MemoryFileSystem({ [filename]: source });
    cache = new TransformCacheCollection({ fileSystem });
  });

  it('is the disk of the process when no adapter is given', () => {
    expect(new TransformCacheCollection().fileSystem).toBe(nodeFileSystem);
  });

  it('is read by loadAndParse of the default services', () => {
    expect(codeOf(createServices(cache))).toBe(source);
    expect(fileSystem.reads).toEqual([filename]);
  });

  it('is inherited by a cache view', () => {
    const services = createServices(cache);
    const view = createOxcBarrelAnalysisServices(
      services,
      cache.getCurrentEpoch()
    );

    expect(view.cache).not.toBe(cache);
    expect(view.cache.fileSystem).toBe(fileSystem);
    expect(codeOf(view)).toBe(source);
    expect(fileSystem.reads).toEqual([filename]);
  });

  it('is inherited by the cache of detached services', () => {
    const services = createServices(cache);
    const detached = createDetachedServices({
      ...services,
      cacheEpoch: cache.getCurrentEpoch(),
    });

    expect(detached.cache).not.toBe(cache);
    expect(detached.cache.fileSystem).toBe(fileSystem);
    expect(
      (
        detached.loadAndParseFn(
          detached,
          filename,
          undefined,
          rootLog
        ) as IEntrypointCode
      ).code
    ).toBe(source);
    expect(fileSystem.reads).toEqual([filename]);
  });

  it('is inherited by the per-call cache of transform without a global cache', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wyw-cache-fs-call-'));
    const entryFile = path.join(root, 'entry.ts');
    const depFile = path.join(root, 'dep.ts');
    fs.writeFileSync(depFile, `export const color = 'green';`);
    const entryCode = dedent`
      import { css } from 'test-css-processor';
      import { color } from './dep';

      export const className = css\`
        color: ${'${color}'};
      \`;
    `;
    fs.writeFileSync(entryFile, entryCode);

    const reads: string[] = [];
    const countingFileSystem: CacheFileSystem = {
      readFile: (file) => {
        reads.push(file);
        return nodeFileSystem.readFile(file);
      },
      stat: (file) => nodeFileSystem.stat(file),
    };
    const configuredCache = new TransformCacheCollection({
      fileSystem: countingFileSystem,
    });

    try {
      const result = await transform(
        {
          cache: configuredCache,
          emitWarning: () => {},
          options: {
            filename: entryFile,
            pluginOptions: pluginOptions(false),
            preprocessor: 'none',
            root,
          },
        },
        entryCode,
        async (what: string, importer: string) => {
          if (what === 'test-css-processor') return processorFile;
          if (what === './dep')
            return path.join(path.dirname(importer), 'dep.ts');
          return null;
        }
      );

      expect(result.cssText).toContain('color: green');
      // transform used a cache of its own, which read through this adapter.
      expect(configuredCache.entrypoints.size).toBe(0);
      expect(reads).toContain(depFile);
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });
});
