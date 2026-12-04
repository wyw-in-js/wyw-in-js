import path from 'path';

import { isBuiltinSpecifier, stripQueryAndHash } from '@wyw-in-js/shared';

import type { DependencyResolution } from '../types';

import { isVirtualSpecifier } from './brokerSession';
import type { RuntimeDependency } from './protocol';

type DependencyGraphEntrypoint = {
  dependencies?: ReadonlyMap<string, { resolved: string | null }>;
};

type GetDependencyGraphEntrypoint = (
  id: string
) => DependencyGraphEntrypoint | undefined;

const isNodeModulesFile = (filename: string) =>
  filename.replace(/\\/g, '/').includes('/node_modules/');

const isWatchableModule = (specifier: string, resolved: string) => {
  if (
    isBuiltinSpecifier(specifier) ||
    isVirtualSpecifier(specifier) ||
    isVirtualSpecifier(resolved)
  ) {
    return false;
  }

  const filename = stripQueryAndHash(resolved);
  return path.isAbsolute(filename) && !isNodeModulesFile(filename);
};

export type EvalDependencies = {
  dependencies: string[];
  /** Pairs for root specifiers that the root's own resolutions lack. */
  dependencyResolutions: DependencyResolution[];
};

/**
 * Lists the modules an evaluated root depended on.
 *
 * Direct imports of the root keep their specifiers, so `Result` can map them
 * through `dependencyResolutions`. Modules reached through those imports are
 * listed by resolved path, the same way statically resolved dependencies are,
 * because their specifiers are relative to another importer. The walk follows
 * the cached entrypoint graph rather than the runner's load requests: a
 * module reused from an earlier evaluation is not loaded again, but its value
 * still depends on everything it imported.
 *
 * Runtime fallbacks come from the runner, for every variant of its linked
 * graph. A fallback of the root keeps its specifier; the file it loaded pairs
 * with the specifier when the root's resolutions have no pair for it (the
 * first such fallback wins), and is listed by path when the pair names
 * another file. A fallback of another module is listed by path. A dynamic
 * import that the root executed keeps its specifier and adds nothing else; one
 * of another module adds nothing.
 *
 * Packages under `node_modules` are not followed.
 */
export const collectEvalDependencies = (
  rootId: string,
  runtimeDependencies: readonly RuntimeDependency[],
  getEntrypoint: GetDependencyGraphEntrypoint
): EvalDependencies => {
  const direct = new Set<string>();
  const visited = new Set([rootId]);
  const pending: string[] = [];
  const runtimeFiles: string[] = [];
  const dependencyResolutions: DependencyResolution[] = [];
  const rootDependencies = getEntrypoint(rootId)?.dependencies;
  const pairs = new Map<string, string>();
  rootDependencies?.forEach(({ resolved }, specifier) => {
    if (resolved !== null) pairs.set(specifier, resolved);
  });

  runtimeDependencies.forEach(({ importer, kind, resolved, specifier }) => {
    if (isBuiltinSpecifier(specifier) || isVirtualSpecifier(specifier)) {
      return;
    }

    if (importer === rootId) {
      direct.add(specifier);
    }
    if (kind === 'dynamic-import' || resolved === null) return;

    if (importer === rootId) {
      const paired = pairs.get(specifier);
      if (paired === undefined) {
        pairs.set(specifier, resolved);
        dependencyResolutions.push({ resolved, source: specifier });
        return;
      }

      if (stripQueryAndHash(paired) === stripQueryAndHash(resolved)) return;
    }

    if (isWatchableModule(specifier, resolved)) {
      runtimeFiles.push(stripQueryAndHash(resolved));
    }
  });

  rootDependencies?.forEach((dependency, specifier) => {
    const { resolved } = dependency;
    if (
      resolved === null ||
      isBuiltinSpecifier(specifier) ||
      isVirtualSpecifier(specifier)
    ) {
      return;
    }

    direct.add(specifier);
    if (isWatchableModule(specifier, resolved) && !visited.has(resolved)) {
      visited.add(resolved);
      pending.push(resolved);
    }
  });

  const transitive: string[] = [];
  for (let index = 0; index < pending.length; index += 1) {
    getEntrypoint(pending[index])?.dependencies?.forEach(
      ({ resolved }, specifier) => {
        if (
          resolved === null ||
          visited.has(resolved) ||
          !isWatchableModule(specifier, resolved)
        ) {
          return;
        }

        visited.add(resolved);
        pending.push(resolved);
        transitive.push(resolved);
      }
    );
  }

  return {
    dependencies: Array.from(
      new Set([...direct, ...transitive, ...runtimeFiles])
    ),
    dependencyResolutions,
  };
};
