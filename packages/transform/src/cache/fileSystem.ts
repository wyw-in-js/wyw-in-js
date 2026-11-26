import fs from 'node:fs';
import type { BigIntStats, Stats } from 'node:fs';

import type { DiskPath } from './cacheKey';

/**
 * The stat fields that the freshness fingerprint reads (see `toFileStat`). A
 * stat without `mtimeNs` is read with millisecond precision.
 */
export type CacheFileStats =
  | Pick<BigIntStats, 'ctimeNs' | 'ino' | 'mtimeMs' | 'mtimeNs' | 'size'>
  | (Pick<Stats, 'mtimeMs'> & Partial<Pick<Stats, 'ctimeMs' | 'ino' | 'size'>>);

/**
 * How the transform cache reads the disk. A missing file is an error whose
 * `code` is `ENOENT` or `ENOTDIR`. An adapter reads exactly the path it is
 * given: removing a `?query` or a `#hash` is the caller's job.
 */
export interface CacheFileSystem {
  /** The text of a file, decoded as UTF-8. */
  readFile(path: DiskPath): string;
  stat(path: DiskPath): CacheFileStats;
}

/** The disk of this process. Holds no state. */
export const nodeFileSystem: CacheFileSystem = Object.freeze({
  readFile: (path: string): string => fs.readFileSync(path, 'utf8'),
  stat: (path: string): CacheFileStats => fs.statSync(path, { bigint: true }),
});
