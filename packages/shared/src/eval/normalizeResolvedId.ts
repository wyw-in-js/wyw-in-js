import fs from 'fs';
import path from 'path';

import type { EvalResolverKind } from '../options/types';
import { stripQueryAndHash } from '../parseRequest';

import { parseSpecifier } from './nativeResolver';

export type NormalizeRequest = {
  importer: string;
  kind: EvalResolverKind;
  specifier: string;
};

export type NormalizeContext = {
  extensions: readonly string[];
  /** Resolves synchronously or throws when the specifier cannot be resolved. */
  native: (request: NormalizeRequest) => string;
  trace?: (
    request: NormalizeRequest,
    event: { error: unknown; step: 'normalize-miss' }
  ) => void;
};

/**
 * Turns an extensionless id into a file on disk: probes the configured
 * extensions and index files next to it, then asks the native resolver for the
 * id itself, then for the original specifier (without its suffix) with the
 * conditions of the edge, keeping the suffix of the id. Ids that already have
 * an extension, and package ids, are kept as is.
 *
 * @internal Shared by the eval broker and the eval runner.
 */
export function normalizeResolvedId(
  resolvedId: string,
  request: NormalizeRequest,
  { extensions, native, trace }: NormalizeContext
): string {
  const { importer, kind, specifier } = request;
  const stripped = stripQueryAndHash(resolvedId);
  if (!stripped) return resolvedId;
  if (path.extname(stripped)) return resolvedId;

  const isFileSpecifier =
    specifier.startsWith('.') || path.isAbsolute(specifier);
  if (!isFileSpecifier && !path.isAbsolute(stripped)) {
    return resolvedId;
  }

  let candidate = stripped;
  if (!path.isAbsolute(candidate)) {
    if (!importer) {
      return resolvedId;
    }
    const importerFile = stripQueryAndHash(importer);
    candidate = path.resolve(path.dirname(importerFile), candidate);
  }

  const suffix = resolvedId.slice(stripped.length);
  for (const ext of extensions) {
    const fileCandidate = `${candidate}${ext}`;
    if (fs.existsSync(fileCandidate)) {
      return `${fileCandidate}${suffix}`;
    }

    const indexCandidate = path.join(candidate, `index${ext}`);
    if (fs.existsSync(indexCandidate)) {
      return `${indexCandidate}${suffix}`;
    }
  }

  if (!importer) {
    return resolvedId;
  }

  const importerFile = stripQueryAndHash(importer);
  try {
    const resolved = native({
      importer: importerFile,
      kind,
      specifier: resolvedId,
    });
    if (resolved && resolved !== stripped) {
      return resolved;
    }
  } catch (error) {
    trace?.(request, { error, step: 'normalize-miss' });
  }

  try {
    const resolved = native({
      importer: importerFile,
      kind,
      specifier: parseSpecifier(specifier).filename,
    });
    if (resolved && resolved !== stripped) {
      return `${resolved}${suffix}`;
    }
  } catch (error) {
    trace?.(request, { error, step: 'normalize-miss' });
  }

  return resolvedId;
}
