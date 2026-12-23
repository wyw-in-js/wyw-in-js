/**
 * An edit of a file made after the evaluation loaded the file and before the
 * evaluated module was published: the next transform must see it.
 */
import fs from 'node:fs';
import path from 'node:path';

import { TransformCacheCollection } from '../cache';
import { disposeEvalBroker } from '../eval/broker';
import { transform } from '../transform';
import { EventEmitter } from '../utils/EventEmitter';

import { runtimeValue, styled } from './__utils__/freshness/scenarios/sources';
import { withProject } from './__utils__/project';

const TIMEOUT = 60_000;

const processorFile = path.resolve(
  __dirname,
  '__fixtures__',
  'test-css-processor.js'
);

// One function for every transform: its identity is a part of the cache key,
// and a new one would drop every cached entry.
const asyncResolve = async (what: string, importer: string) =>
  what === 'test-css-processor'
    ? processorFile
    : `${path.resolve(path.dirname(importer), what)}.ts`;

/** Calls `onLoaded` when a module is ready for the evaluation, before it goes. */
class LoadedModuleEmitter extends EventEmitter {
  constructor(private readonly onLoaded: (id: string) => void) {
    super(
      () => {},
      () => 0,
      () => {},
      false
    );
  }

  public action<TRes>(
    actionType: string,
    idx: string,
    entrypointRef: string,
    fn: () => TRes
  ): TRes {
    if (actionType !== 'eval:loadModule') {
      return super.action(actionType, idx, entrypointRef, fn);
    }

    return Promise.resolve(fn()).then((loaded) => {
      this.onLoaded(idx.slice(idx.indexOf('\0') + 1));
      return loaded;
    }) as TRes;
  }
}

describe.each(['hybrid', 'execute'] as const)('eval: %s', (strategy) => {
  it(
    'sees an edit made while the edited file was being evaluated',
    async () => {
      const files = {
        'a.ts': styled(["import { tone } from './leaf';"], 'color: ${tone};'),
        'leaf.ts': runtimeValue('tone', 'blue'),
      };

      await withProject(files, async (project) => {
        const cache = new TransformCacheCollection();
        const leaf = project.path('leaf.ts');
        let isEdited = false;

        const transformRoot = (onLoaded: (id: string) => void) =>
          transform(
            {
              cache,
              eventEmitter: new LoadedModuleEmitter(onLoaded),
              options: {
                filename: project.path('a.ts'),
                root: project.root,
                pluginOptions: {
                  configFile: false,
                  babelOptions: { babelrc: false, configFile: false },
                  eval: { strategy },
                  tagResolver: (source, tag) =>
                    source === 'test-css-processor' && tag === 'css'
                      ? processorFile
                      : null,
                },
              },
            },
            files['a.ts'],
            asyncResolve
          );

        try {
          // Its CSS may have either value: the edit comes in the middle.
          await transformRoot((id) => {
            if (id !== leaf || isEdited) return;
            isEdited = true;
            fs.writeFileSync(leaf, runtimeValue('tone', 'red'));
          });
          expect(isEdited).toBe(true);
          const keySalt = cache.getKeySalt();

          const { cssText } = await transformRoot(() => {});
          expect(cache.getKeySalt()).toBe(keySalt);
          expect(cssText).toContain('color:red;');
        } finally {
          disposeEvalBroker(cache);
        }
      });
    },
    TIMEOUT
  );
});
