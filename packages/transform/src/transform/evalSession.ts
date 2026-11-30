import { createHash } from 'crypto';
import path from 'path';

import { canonicalizeForHash, encodeGlobals } from '@wyw-in-js/shared';
import type { StrictOptions } from '@wyw-in-js/shared';

import { getEvalBroker } from '../eval/broker';
import {
  getSharedFunctionId,
  readRegistryShare,
} from '../hostSession/registryShare';

import { asyncResolveImports } from './generators/resolveImports';
import type { Handler, IResolveImportsAction, Services } from './types';

type AsyncResolve = (
  what: string,
  importer: string,
  stack: string[]
) => Promise<string | null>;

type ResolverFn = (...args: unknown[]) => unknown;

const memoizedAsyncResolve = new WeakMap<
  AsyncResolve,
  Handler<'async' | 'sync', IResolveImportsAction>
>();

const resolverIds = new WeakMap<ResolverFn, number>();
let resolverId = 0;

const getResolverId = (fn: unknown) => {
  if (typeof fn !== 'function') return null;
  const resolver = fn as ResolverFn;
  const cached = resolverIds.get(resolver);
  if (cached) return cached;
  resolverId += 1;
  resolverIds.set(resolver, resolverId);
  return resolverId;
};

/**
 * A JSON value of an option for the eval cache key. A function is its source
 * text, so that equal options created anew give the same key; a native or a
 * bound function, whose text does not tell it apart, is its id. Never throws.
 */
const encodeOptionValue = (
  value: unknown,
  getFunctionId: (fn: unknown) => unknown,
  ancestors: readonly object[] = []
): unknown => {
  try {
    switch (typeof value) {
      case 'function': {
        const text = Function.prototype.toString.call(value);
        return {
          function: text.includes('[native code]')
            ? getFunctionId(value)
            : text,
        };
      }
      case 'bigint':
        return { bigint: value.toString() };
      case 'symbol':
        return { symbol: String(value) };
      case 'undefined':
        return { undefined: true };
      case 'object': {
        if (value === null) return null;
        if (value instanceof RegExp) return { regexp: String(value) };
        if (ancestors.includes(value)) {
          return { cycle: ancestors.indexOf(value) };
        }
        const nextPath = [...ancestors, value];
        if (Array.isArray(value)) {
          return value.map((item) =>
            encodeOptionValue(item, getFunctionId, nextPath)
          );
        }
        const record = value as Record<string, unknown>;
        return Object.fromEntries(
          Object.keys(record)
            .sort()
            .map((key) => [
              key,
              encodeOptionValue(record[key], getFunctionId, nextPath),
            ])
        );
      }
      default:
        return value;
    }
  } catch {
    return { unreadable: true };
  }
};

export const getEvalCacheKey = (
  pluginOptions: StrictOptions,
  asyncResolveKey: string | undefined,
  asyncResolve: AsyncResolve,
  loadDependencyCode?: Services['loadDependencyCode'],
  root?: string,
  loadDependencyCodeKey?: string
) => {
  const evalOptions = pluginOptions.eval ?? {};
  // Options of a host session number their functions in its own share, so
  // the same options give the same key in every worker and generation.
  const share = readRegistryShare(pluginOptions);
  const getOptionFunctionId = (fn: unknown) =>
    share ? getSharedFunctionId(share, fn) : getResolverId(fn);
  const payload = JSON.stringify({
    errors: evalOptions.errors,
    resolver: evalOptions.resolver,
    require: evalOptions.require,
    runtime: evalOptions.runtime,
    strategy: evalOptions.strategy,
    globals: canonicalizeForHash(encodeGlobals(evalOptions.globals ?? {})),
    customResolver: getOptionFunctionId(evalOptions.customResolver),
    customLoader: getOptionFunctionId(evalOptions.customLoader),
    // Bundlers can recreate transport callbacks per file. Stable scope keys
    // attest unchanged semantics without conflating resolver and loader axes.
    bundlerResolver: asyncResolveKey ?? getResolverId(asyncResolve),
    bundlerLoader: loadDependencyCodeKey ?? getResolverId(loadDependencyCode),
    overrideContext: getOptionFunctionId(pluginOptions.overrideContext),
    importOverrides: pluginOptions.importOverrides ?? null,
    extensions: pluginOptions.extensions,
    features: pluginOptions.features,
    root: root ? path.resolve(root) : null,
    tagResolver: encodeOptionValue(
      pluginOptions.tagResolver,
      getOptionFunctionId
    ),
    // Not a typed option, yet the options loader keeps it for callers.
    babelOptions: encodeOptionValue(
      (pluginOptions as { babelOptions?: unknown }).babelOptions,
      getOptionFunctionId
    ),
    rules: encodeOptionValue(pluginOptions.rules, getOptionFunctionId),
  });

  return createHash('sha256').update(payload).digest('hex');
};

export const configureEvalSession = (
  services: Services,
  pluginOptions: StrictOptions,
  asyncResolve: AsyncResolve,
  precomputedEvalCacheKey?: string
): Handler<'async' | 'sync', IResolveImportsAction> => {
  const evalCacheKey =
    precomputedEvalCacheKey ??
    getEvalCacheKey(
      pluginOptions,
      services.asyncResolveKey,
      asyncResolve,
      services.loadDependencyCode,
      services.options.root,
      services.loadDependencyCodeKey
    );

  if (precomputedEvalCacheKey === undefined) {
    services.cache.setKeySalt(evalCacheKey);
  } else if (services.cache.getKeySalt() !== evalCacheKey) {
    throw new Error(
      '[wyw-in-js] Evaluation cache key changed outside its active lease'
    );
  }
  // `Services` is the mutable per-transform session object; this wires the
  // eval-specific session state behind the evalSession module boundary.
  // eslint-disable-next-line no-param-reassign
  services.asyncResolve = asyncResolve;
  // eslint-disable-next-line no-param-reassign
  services.evalCacheKey = evalCacheKey;
  // eslint-disable-next-line no-param-reassign
  services.evalBroker = getEvalBroker(services, asyncResolve, evalCacheKey);

  if (!memoizedAsyncResolve.has(asyncResolve)) {
    const resolveImports = function resolveImports(
      this: IResolveImportsAction
    ) {
      return asyncResolveImports.call(this, asyncResolve);
    };

    memoizedAsyncResolve.set(asyncResolve, resolveImports);
  }

  return memoizedAsyncResolve.get(asyncResolve)!;
};
