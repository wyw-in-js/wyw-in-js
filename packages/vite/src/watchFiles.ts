import path from 'path';

const nodeModulesPattern = /[\\/]node_modules[\\/]/;

/**
 * Whether `vite build --watch` watches a dependency of a host session output:
 * a file outside `node_modules`. The session gives dependencies resolved and
 * without `?query`; virtual ids are not files.
 */
export const isWatchFile = (file: string): boolean =>
  !file.startsWith('\0') &&
  path.isAbsolute(file) &&
  !nodeModulesPattern.test(file);
