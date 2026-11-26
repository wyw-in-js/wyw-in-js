/* eslint-disable no-await-in-loop, no-continue */
/**
 * This file exposes the async transform function that:
 * - parse the passed code to AST
 * - builds a dependency graph for the file
 * - shakes each dependency and removes unused code
 * - runs generated code in a sandbox
 * - collects artifacts
 * - returns transformed code (without WYW template literals), generated CSS, source maps and transform metadata.
 */

import { isFeatureEnabled } from '@wyw-in-js/shared';
import { AsyncLocalStorage } from 'node:async_hooks';

import type { PartialOptions } from './transform/helpers/loadWywOptions';
import { loadWywOptions } from './transform/helpers/loadWywOptions';
import { warnCustomHandlersDeprecated } from './transform/helpers/onceWarnings';
import {
  CacheKeySaltBusyError,
  TransformCacheCollection,
  type TransformCacheEpoch,
} from './cache';
import {
  createActionContext,
  disposeActionContext,
} from './transform/ActionContext';
import { Entrypoint } from './transform/Entrypoint';
import { asyncActionRunner } from './transform/actions/actionRunner';
import { baseHandlers } from './transform/generators';
import { withDefaultServices } from './transform/helpers/withDefaultServices';
import { disposeEvalBroker } from './eval/broker';
import type { Handlers, Services } from './transform/types';
import { configureEvalSession, getEvalCacheKey } from './transform/evalSession';
import { isCacheEpochAbortedError } from './transform/actions/CacheEpochAbortedError';
import { AbortError, isAborted } from './transform/actions/AbortError';
import { EntrypointEvictedError } from './transform/actions/EntrypointEvictedError';
import { CacheRecoveryConvergenceError } from './transform/actions/CacheRecoveryConvergenceError';
import type { Result } from './types';
import { isRootWithoutProcessors } from './utils/processorImportPrecheck';
import { createPipelineTelemetryObserver } from './debug/pipelineTelemetry';
import {
  currentPipelineObserver,
  runWithPipelineObserver,
} from './telemetry/observer';

type DeprecatedServices =
  | 'asyncResolve'
  | 'evalBroker'
  | 'evalCacheKey'
  | 'loadAndParseFn';

type PartialServices = Partial<
  Omit<Services, 'cacheEpoch' | 'options' | DeprecatedServices>
> & {
  options: Omit<Services['options'], 'pluginOptions'> & {
    pluginOptions?: PartialOptions;
  };
  /**
   * @deprecated Ignored: pass the resolver as the third argument of
   * `transform()`. Will be removed in 3.0.
   */
  asyncResolve?: Services['asyncResolve'];
  /** @deprecated Ignored: `transform()` owns the eval broker. Will be removed in 3.0. */
  evalBroker?: Services['evalBroker'];
  /** @deprecated Ignored: `transform()` computes the key. Will be removed in 3.0. */
  evalCacheKey?: Services['evalCacheKey'];
  /** @deprecated Custom loaders will be removed in 3.0. */
  loadAndParseFn?: Services['loadAndParseFn'];
};

type AllHandlers<TMode extends 'async' | 'sync'> = Handlers<TMode>;

const MAX_CACHE_RECOVERY_RETRIES = 3;
const MAX_TOTAL_CACHE_RECOVERY_RETRIES = 100;

/**
 * The root moved to a newer generation while a later stage ran: it was
 * widened, or another entrypoint of the same source took its publication.
 */
class RootSupersededError extends AbortError {
  constructor() {
    super('superseded');
  }
}

/**
 * Whether another transform evicted or replaced the root's publication and
 * published the same source again. That entrypoint has no lineage link to the
 * root, so only its source tells it from a conflicting input for the file.
 */
const isRepublished = (entrypoint: Entrypoint, cache: Services['cache']) => {
  const publication = cache.get('entrypoints', entrypoint.name);
  return (
    publication !== undefined &&
    !entrypoint.isPublishedAs(publication) &&
    publication.loadedAndParsed?.code === entrypoint.loadedAndParsed.code
  );
};

interface ActiveCacheKeySaltLease {
  active: boolean;
  cacheOwner: WeakRef<TransformCacheEpoch['owner']>;
  keySalt: string;
  parent: ActiveCacheKeySaltLease | undefined;
}

const activeCacheKeySaltLeases =
  new AsyncLocalStorage<ActiveCacheKeySaltLease>();

const findActiveCacheKeySaltLease = (
  lease: ActiveCacheKeySaltLease | undefined,
  cacheOwner?: TransformCacheEpoch['owner']
): ActiveCacheKeySaltLease | undefined => {
  for (let current = lease; current; current = current.parent) {
    const currentOwner = current.cacheOwner.deref();
    if (
      current.active &&
      currentOwner &&
      (cacheOwner === undefined || currentOwner === cacheOwner)
    ) {
      return current;
    }
  }

  return undefined;
};

const executeTransformAttempt = async (
  services: Services,
  originalCode: string,
  resolveImports: ReturnType<typeof configureEvalSession>,
  customHandlers: Partial<AllHandlers<'sync'>>
): Promise<Result> => {
  const { options } = services;

  // Such a root produces no artifacts; the workflow would run preeval and
  // prepare on it only to discard the result. Custom handlers keep the full
  // pipeline because they may observe or replace any stage.
  if (
    Object.keys(customHandlers).length === 0 &&
    isRootWithoutProcessors(
      originalCode,
      options.filename,
      options.pluginOptions
    )
  ) {
    return {
      code: originalCode,
      sourceMap: options.inputSourceMap,
    };
  }

  /*
   * This method can be run simultaneously for multiple files.
   * A shared cache is accessible for all runs, but each run has its own queue
   * to maintain the correct processing order. The cache stores the outcome
   * of tree-shaking, and if the result is already stored in the cache
   * but the "only" option has changed, the file will be re-processed using
   * the combined "only" option.
   */
  const entrypoint = Entrypoint.createRoot(
    services,
    options.filename,
    ['__wywPreval'],
    originalCode
  );

  if (entrypoint.ignored) {
    entrypoint.assertCurrentCacheEpoch();
    entrypoint.assertNotSuperseded();
    currentPipelineObserver().markRootStatus('ignored');
    return {
      code: originalCode,
      sourceMap: options.inputSourceMap,
    };
  }

  // Separate top-level runs must not share action state, even for the same
  // entrypoint, otherwise concurrent transforms can collide in BaseAction.run.
  const actionContext = createActionContext();

  try {
    const workflowAction = entrypoint.createAction(
      'workflow',
      undefined,
      null,
      actionContext,
      services
    );

    const result = await asyncActionRunner(workflowAction, {
      ...baseHandlers,
      ...customHandlers,
      resolveImports,
    });

    entrypoint.assertCurrentCacheEpoch();
    entrypoint.log('%s is ready', entrypoint.name);

    return result;
  } catch (error) {
    // An eviction of this root restarts the top-level input on its own
    // budget. The workflow follows supersede successors, so the evicted
    // entrypoint may be a later generation of the root.
    if (
      error instanceof EntrypointEvictedError &&
      entrypoint.isSelfOrSuccessor(error.entrypoint)
    ) {
      throw error;
    }
    // A concurrent transform can widen the root into a new generation while
    // evaluation runs. The fence of that stage aborts the whole workflow
    // instead of handing it over, so restart the input on the new generation.
    // Another transform can also evict or replace the root's publication and
    // publish the same source again. No successor takes over then, so restart
    // the input on that publication, whichever entrypoint's fence stopped it.
    if (
      isAborted(error) &&
      (entrypoint.supersededWith !== null ||
        isRepublished(entrypoint, services.cache))
    ) {
      throw new RootSupersededError();
    }
    // Otherwise foreign dependency failures and publications of another
    // source stay fenced.
    if (error instanceof EntrypointEvictedError) {
      throw new AbortError('superseded');
    }
    throw error;
  } finally {
    disposeActionContext(actionContext);
  }
};

const executeTransform = async (
  partialServices: PartialServices,
  originalCode: string,
  asyncResolve: (
    what: string,
    importer: string,
    stack: string[]
  ) => Promise<string | null>,
  customHandlers: Partial<AllHandlers<'sync'>>
): Promise<Result> => {
  const { options: partialOptions } = partialServices;
  const pluginOptions = loadWywOptions(partialOptions.pluginOptions);
  const options = { ...partialOptions, pluginOptions };
  const configuredCache = isFeatureEnabled(
    pluginOptions.features,
    'globalCache',
    options.filename
  )
    ? partialServices.cache ?? new TransformCacheCollection()
    : new TransformCacheCollection({
        fileSystem: partialServices.cache?.fileSystem,
      });
  const ownsCache = configuredCache !== partialServices.cache;
  const inheritedLeases = activeCacheKeySaltLeases.getStore();
  const parentLease = findActiveCacheKeySaltLease(inheritedLeases);
  const configuredCacheOwner = configuredCache.getCurrentEpoch().owner;
  const inheritedCacheLease = findActiveCacheKeySaltLease(
    inheritedLeases,
    configuredCacheOwner
  );
  const evalCacheKey = getEvalCacheKey(
    pluginOptions,
    partialServices.asyncResolveKey,
    asyncResolve,
    partialServices.loadDependencyCode,
    options.root,
    partialServices.loadDependencyCodeKey
  );
  let releaseKeySalt: (() => void) | undefined;
  let activeLease: ActiveCacheKeySaltLease | undefined;
  const cacheRecoveryOwner = {};

  try {
    if (parentLease) {
      // A bundler may recursively invoke transform() while its parent awaits
      // dependency loading. Waiting for any lease here can form an ABBA cycle.
      // The exact same cache/key session may join its ancestor; everything
      // else fails closed so adapters cannot silently switch cache semantics.
      const nestedRelease = configuredCache.tryAcquireKeySalt(
        evalCacheKey,
        inheritedCacheLease?.keySalt === evalCacheKey
      );
      if (!nestedRelease) {
        throw new CacheKeySaltBusyError();
      }
      releaseKeySalt = nestedRelease;
    } else {
      releaseKeySalt = await configuredCache.acquireKeySalt(evalCacheKey);
    }

    const cache = configuredCache;
    const cacheOwner = cache.getCurrentEpoch().owner;
    activeLease = {
      active: true,
      cacheOwner: new WeakRef(cacheOwner),
      keySalt: evalCacheKey,
      parent: inheritedLeases,
    };

    return await activeCacheKeySaltLeases.run(activeLease, async () => {
      const retriedEpochs = new Set<number>();
      const allRetriedEpochs = new Set<number>();
      let publicationRetries = 0;
      let supersedeRetries = 0;

      for (;;) {
        let cacheEpoch: TransformCacheEpoch | undefined;

        try {
          cacheEpoch = await cache.acquireReadyEpoch();
          const services = withDefaultServices({
            ...partialServices,
            cache,
            cacheEpoch,
            cacheRecoveryOwner,
            options,
          });
          const resolveImports = configureEvalSession(
            services,
            pluginOptions,
            asyncResolve,
            evalCacheKey
          );

          return await executeTransformAttempt(
            services,
            originalCode,
            resolveImports,
            customHandlers
          );
        } catch (caughtError) {
          const error =
            caughtError instanceof EntrypointEvictedError && cacheEpoch
              ? cacheEpoch.owner.getEpochError(cacheEpoch) ?? caughtError
              : caughtError;
          if (
            error instanceof EntrypointEvictedError &&
            publicationRetries < MAX_CACHE_RECOVERY_RETRIES
          ) {
            publicationRetries += 1;
            continue;
          }
          if (
            error instanceof RootSupersededError &&
            supersedeRetries < MAX_CACHE_RECOVERY_RETRIES
          ) {
            supersedeRetries += 1;
            continue;
          }
          const ownedEpochAbort =
            cacheEpoch !== undefined &&
            isCacheEpochAbortedError(error) &&
            cacheEpoch.owner.getEpochError(cacheEpoch) === error
              ? error
              : null;

          const consumesRetryBudget =
            ownedEpochAbort !== null &&
            (ownedEpochAbort.recoveryOwner === undefined ||
              ownedEpochAbort.recoveryOwner === cacheRecoveryOwner);

          if (
            ownedEpochAbort &&
            !allRetriedEpochs.has(ownedEpochAbort.toEpoch) &&
            allRetriedEpochs.size < MAX_TOTAL_CACHE_RECOVERY_RETRIES &&
            (!consumesRetryBudget ||
              (!retriedEpochs.has(ownedEpochAbort.toEpoch) &&
                retriedEpochs.size < MAX_CACHE_RECOVERY_RETRIES))
          ) {
            allRetriedEpochs.add(ownedEpochAbort.toEpoch);
            if (consumesRetryBudget) {
              retriedEpochs.add(ownedEpochAbort.toEpoch);
            }
            continue;
          }

          throw ownedEpochAbort
            ? new CacheRecoveryConvergenceError(
                options.filename,
                retriedEpochs.size,
                ownedEpochAbort,
                {
                  totalRetries: allRetriedEpochs.size,
                  limit:
                    allRetriedEpochs.size >= MAX_TOTAL_CACHE_RECOVERY_RETRIES
                      ? 'total'
                      : 'owned',
                }
              )
            : error;
        }
      }
    });
  } catch (error) {
    if (
      isFeatureEnabled(pluginOptions.features, 'softErrors', options.filename)
    ) {
      currentPipelineObserver().markRootStatus('soft-error');
      // eslint-disable-next-line no-console
      console.error(`Error during transform of ${options.filename}:`, error);

      return {
        code: originalCode,
        sourceMap: options.inputSourceMap,
      };
    }

    throw error;
  } finally {
    if (activeLease) {
      activeLease.active = false;
    }
    releaseKeySalt?.();
    if (ownsCache) {
      disposeEvalBroker(configuredCache);
    }
  }
};

type TransformAsyncResolve = (
  what: string,
  importer: string,
  stack: string[]
) => Promise<string | null>;

export function transform(
  partialServices: PartialServices,
  originalCode: string,
  asyncResolve: TransformAsyncResolve
): Promise<Result>;
/**
 * @deprecated The `customHandlers` argument replaces internal stages of the
 * action runner, which are not a stable API. It will be removed in 3.0. To
 * observe stages, pass an `eventEmitter` in the services.
 */
export function transform(
  partialServices: PartialServices,
  originalCode: string,
  asyncResolve: TransformAsyncResolve,
  customHandlers?: Partial<AllHandlers<'sync'>>
): Promise<Result>;
export function transform(
  partialServices: PartialServices,
  originalCode: string,
  asyncResolve: TransformAsyncResolve,
  customHandlers: Partial<AllHandlers<'sync'>> = {}
): Promise<Result> {
  if (Object.keys(customHandlers).length > 0) {
    warnCustomHandlersDeprecated();
  }

  // A transform without a reporter runs in a root of its own too, so that its
  // work stays out of an enclosing observed root.
  const { eventEmitter } = partialServices;
  return runWithPipelineObserver(
    eventEmitter &&
      createPipelineTelemetryObserver(eventEmitter, () => ({
        filename: partialServices.options.filename,
      })),
    () =>
      executeTransform(
        partialServices,
        originalCode,
        asyncResolve,
        customHandlers
      )
  );
}
