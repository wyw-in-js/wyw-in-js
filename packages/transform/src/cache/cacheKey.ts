import { stripQueryAndHash } from '@wyw-in-js/shared';

declare const brand: unique symbol;

type KeyOf<TKind extends string> = string & { readonly [brand]: TKind };

/** A module request as the cache is asked about it, with `?query` and `#hash`. */
export type RequestId = KeyOf<'RequestId'>;

/** A request id under the key salt of the cache: the key of a cached value. */
export type CacheKey = KeyOf<'CacheKey'>;

/** The path of a file on disk: a request id without `?query` and `#hash`. */
export type DiskPath = KeyOf<'DiskPath'>;

// The keys are plain strings at run time. These functions are the only place
// where a string becomes a key of one kind.

export const toRequestId = (id: string): RequestId => id as RequestId;

/**
 * The file that `id` reads. A caller that knows the path on disk better, e.g.
 * for an id with a loader prefix, passes it as `explicitPath`.
 */
export const toDiskPath = (id: string, explicitPath?: string): DiskPath =>
  (explicitPath ?? stripQueryAndHash(id)) as DiskPath;

export const toCacheKey = (id: string, salt: string | null): CacheKey =>
  (salt ? `${id}::${salt}` : id) as CacheKey;

/** The request id of `key` under `salt`, or nothing for another salt. */
export const fromCacheKey = (
  key: string,
  salt: string | null
): RequestId | undefined => {
  if (!salt) return key as RequestId;
  const suffix = `::${salt}`;
  return key.endsWith(suffix)
    ? (key.slice(0, -suffix.length) as RequestId)
    : undefined;
};

/** A key that already carries the key salt, e.g. one that `getKey` built. */
export const asCacheKey = (key: string): CacheKey => key as CacheKey;
