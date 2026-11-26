import { hashContent } from '../utils/contentHash';

import { toDiskPath } from './cacheKey';
import type { CacheFileSystem } from './fileSystem';

/** The content hash of a file's bytes on disk, if they can be read. */
export const hashDiskContent = (
  fileSystem: CacheFileSystem,
  filename: string
): string | undefined => {
  try {
    return hashContent(fileSystem.readFile(toDiskPath(filename)));
  } catch {
    return undefined;
  }
};
