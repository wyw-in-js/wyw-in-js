import { hashContent } from '../utils/contentHash';
import { stripQueryAndHash } from '../utils/parseRequest';

import type { CacheFileSystem } from './fileSystem';

/** The content hash of a file's bytes on disk, if they can be read. */
export const hashDiskContent = (
  fileSystem: CacheFileSystem,
  filename: string
): string | undefined => {
  try {
    return hashContent(fileSystem.readFile(stripQueryAndHash(filename)));
  } catch {
    return undefined;
  }
};
