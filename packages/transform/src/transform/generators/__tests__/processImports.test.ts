/* eslint-disable require-yield */
import { TransformCacheCollection } from '../../../cache';
import { MemoryFileSystem } from '../../../__tests__/__utils__/memoryFileSystem';
import { EventEmitter } from '../../../utils/EventEmitter';
import { asyncActionRunner } from '../../actions/actionRunner';
import type {
  IProcessEntrypointAction,
  Services,
  SyncScenarioForAction,
} from '../../types';
import {
  createEntrypoint,
  createServices,
  getHandlers,
} from '../../__tests__/entrypoint-helpers';
import { processImports } from '../processImports';

const depPath = '/foo/dep.js';

// The cache proves the freshness of a cached dependency against this disk.
const createServicesWithDisk = (
  disk: MemoryFileSystem | Record<string, string>
): Services => ({
  ...createServices(),
  cache: new TransformCacheCollection({
    fileSystem:
      disk instanceof MemoryFileSystem ? disk : new MemoryFileSystem(disk),
  }),
});

describe('processImports', () => {
  it('reprocesses fresh transformed dependencies during __wywPreval prepare stage', async () => {
    const depCode = 'export const value = 1;';
    const services = createServicesWithDisk({ [depPath]: depCode });
    const parent = createEntrypoint(
      services,
      '/foo/parent.js',
      ['__wywPreval'],
      'import { value } from "./dep.js";'
    );
    const depEntrypoint = createEntrypoint(
      services,
      depPath,
      ['value'],
      depCode
    );
    depEntrypoint.setTransformResult({ code: depCode, metadata: null });

    services.cache.add('entrypoints', depPath, depEntrypoint);

    const createChildSpy = jest.spyOn(parent, 'createChild');
    const handlers = getHandlers<'sync'>({
      processImports,
    });

    const action = parent.createAction(
      'processImports',
      {
        resolved: [
          {
            only: ['value'],
            resolved: depPath,
            source: './dep.js',
          },
        ],
      },
      null
    );

    await asyncActionRunner(action, handlers);

    expect(createChildSpy).toHaveBeenCalledWith(
      depPath,
      ['__wywPreval', 'value'],
      undefined,
      services
    );
    expect(handlers.processEntrypoint).toHaveBeenCalledTimes(1);
  });

  it('reuses fresh transformed dependencies outside __wywPreval prepare stage', async () => {
    const depCode = 'export const value = 1;';
    const services = createServicesWithDisk({ [depPath]: depCode });
    const parent = createEntrypoint(
      services,
      '/foo/parent.js',
      ['value'],
      'import { value } from "./dep.js"; export { value };'
    );
    const depEntrypoint = createEntrypoint(
      services,
      depPath,
      ['value'],
      depCode
    );
    depEntrypoint.setTransformResult({ code: depCode, metadata: null });

    services.cache.add('entrypoints', depPath, depEntrypoint);

    const handlers = getHandlers<'sync'>({
      processImports,
    });

    const action = parent.createAction(
      'processImports',
      {
        resolved: [
          {
            only: ['value'],
            resolved: depPath,
            source: './dep.js',
          },
        ],
      },
      null
    );

    await asyncActionRunner(action, handlers);

    expect(services.cache.get('entrypoints', depPath)).toBe(depEntrypoint);
    expect(depEntrypoint.parents).toContain(parent);
  });

  it('reuses evaluated dependencies during __wywPreval prepare stage when the module has no __wywPreval export', async () => {
    const depCode = 'export const value = 1;';
    const services = createServicesWithDisk({ [depPath]: depCode });
    const parent = createEntrypoint(
      services,
      '/foo/parent.js',
      ['__wywPreval'],
      'import { value } from "./dep.js";'
    );
    const depEntrypoint = createEntrypoint(
      services,
      depPath,
      ['value'],
      depCode
    );
    depEntrypoint.setTransformResult({ code: depCode, metadata: null });

    const evaluated = depEntrypoint.createEvaluated();
    services.cache.add('entrypoints', depPath, evaluated);

    const handlers = getHandlers<'sync'>({
      processImports,
    });

    const action = parent.createAction(
      'processImports',
      {
        resolved: [
          {
            only: ['value'],
            resolved: depPath,
            source: './dep.js',
          },
        ],
      },
      null
    );

    await asyncActionRunner(action, handlers);

    expect(services.cache.get('entrypoints', depPath)).toBe(evaluated);
    expect(evaluated.parents).toContain(parent);
  });

  it('reprocesses evaluated dependencies during __wywPreval prepare stage when the module exports __wywPreval', async () => {
    const depCode =
      'export const value = 1; export const __wywPreval = { value: () => value };';
    const services = createServicesWithDisk({ [depPath]: depCode });
    const parent = createEntrypoint(
      services,
      '/foo/parent.js',
      ['__wywPreval'],
      'import { value } from "./dep.js";'
    );
    const depEntrypoint = createEntrypoint(
      services,
      depPath,
      ['value'],
      depCode
    );
    depEntrypoint.setTransformResult({ code: depCode, metadata: null });

    const evaluated = depEntrypoint.createEvaluated();
    services.cache.add('entrypoints', depPath, evaluated);

    const createChildSpy = jest.spyOn(parent, 'createChild');
    const handlers = getHandlers<'sync'>({
      processImports,
    });

    const action = parent.createAction(
      'processImports',
      {
        resolved: [
          {
            only: ['value'],
            resolved: depPath,
            source: './dep.js',
          },
        ],
      },
      null
    );

    await asyncActionRunner(action, handlers);

    expect(createChildSpy).toHaveBeenCalledWith(
      depPath,
      ['__wywPreval', 'value'],
      undefined,
      services
    );
    expect(handlers.processEntrypoint).toHaveBeenCalledTimes(1);
  });

  it('reprocesses evaluated dependencies when freshness check invalidates them', async () => {
    const fileSystem = new MemoryFileSystem({
      [depPath]: 'export const value = 1;',
    });
    const services = createServicesWithDisk(fileSystem);
    const parent = createEntrypoint(
      services,
      '/foo/parent.js',
      ['__wywPreval'],
      'import { value } from "./dep.js";'
    );
    const depEntrypoint = createEntrypoint(
      services,
      depPath,
      ['value'],
      'export const value = 1;'
    );
    depEntrypoint.setTransformResult({
      code: 'export const value = 1;',
      metadata: null,
    });

    services.cache.add('entrypoints', depPath, depEntrypoint.createEvaluated());
    services.cache.add('exports', depPath, ['value']);
    fileSystem.write(depPath, 'export const value = 2;');

    const createChildSpy = jest.spyOn(parent, 'createChild');
    const handlers = getHandlers<'sync'>({
      processImports,
    });

    const action = parent.createAction(
      'processImports',
      {
        resolved: [
          {
            only: ['value'],
            resolved: depPath,
            source: './dep.js',
          },
        ],
      },
      null
    );

    await asyncActionRunner(action, handlers);

    expect(createChildSpy).toHaveBeenCalledWith(
      depPath,
      ['value'],
      undefined,
      services
    );
    expect(handlers.processEntrypoint).toHaveBeenCalledTimes(1);
  });
  it('continues on the successor when a dependency is superseded while it is processed', async () => {
    const services = createServices();
    const parent = createEntrypoint(
      services,
      '/foo/parent.js',
      ['__wywPreval'],
      'import { value } from "./dep.js";'
    );
    const processed: string[][] = [];
    let nextActionId = 0;
    let depTransformActionId: number | null = null;
    let reentered = false;
    services.eventEmitter = new EventEmitter(
      () => {},
      (...args) => {
        if (args[0] === 'start') {
          const id = nextActionId;
          nextActionId += 1;
          if (args[2] === 'transform' && depTransformActionId === null) {
            depTransformActionId = id;
          }
          return id;
        }
        if (
          args[0] === 'finish' &&
          args[2] === depTransformActionId &&
          !reentered
        ) {
          reentered = true;
          // A concurrent root widens the dependency while its own transform
          // finishes: the dependency's result acceptance is fenced.
          createEntrypoint(services, depPath, ['other', 'value']);
        }
        return undefined;
      },
      () => {}
    );
    const handlers = getHandlers<'sync'>({
      processImports,
      *processEntrypoint(
        this: IProcessEntrypointAction
      ): SyncScenarioForAction<IProcessEntrypointAction> {
        processed.push([...this.entrypoint.only]);
        yield ['transform', this.entrypoint, undefined, null];
      },
      *transform() {
        return { code: '', metadata: null };
      },
    });

    const action = parent.createAction(
      'processImports',
      {
        resolved: [
          {
            only: ['value'],
            resolved: depPath,
            source: './dep.js',
          },
        ],
      },
      null
    );

    await expect(asyncActionRunner(action, handlers)).resolves.toBeUndefined();
    expect(processed).toEqual([
      ['__wywPreval', 'value'],
      ['__wywPreval', 'other', 'value'],
    ]);
    expect(parent.supersededWith).toBeNull();
  });
});
