import { ResolverFactory } from 'oxc-resolver';

import {
  createNativeResolver,
  expandNativeResolverConditions,
  type NativeResolverParams,
} from '@wyw-in-js/shared';

import type { EvalRunnerConditions } from '../eval/protocol';

export { expandNativeResolverConditions } from '@wyw-in-js/shared';
export type { NativeResolverParams } from '@wyw-in-js/shared';

// The native resolver of the prepare stage, the eval broker and the legacy
// module evaluation. Its factory cache lives as long as this module.
const nativeResolver = createNativeResolver(
  (options) => new ResolverFactory(options)
);

/**
 * Conditions the eval runner uses for the specifiers it resolves itself (a
 * `require()` reached by evaluated code, re-resolution of an extensionless id,
 * a bare external id): the same lists `resolveWithNativeResolver` uses for
 * that edge kind. Returns `undefined` when nothing is configured, so the
 * runner keeps Node's own defaults.
 */
export const getEvalRunnerConditions = ({
  conditionNames,
  oxcOptions,
}: Pick<NativeResolverParams, 'conditionNames' | 'oxcOptions'>):
  | EvalRunnerConditions
  | undefined => {
  const configured = oxcOptions?.resolver?.conditionNames;
  const names =
    conditionNames ?? (Array.isArray(configured) ? configured : undefined);
  if (!names?.length) return undefined;

  return {
    import: expandNativeResolverConditions('import', names),
    require: expandNativeResolverConditions('require', names),
  };
};

export const clearNativeResolverCacheForTest = (): void => {
  nativeResolver.clearCache();
};

export const getNativeResolverCacheSizeForTest = (): number =>
  nativeResolver.getCacheSize();

export const resolveWithNativeResolver = (
  params: NativeResolverParams
): string => nativeResolver.resolve(params);
