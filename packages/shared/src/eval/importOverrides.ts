import path from 'path';

import { Minimatch } from 'minimatch';

import { syncResolve } from '../asyncResolveFallback';
import type {
  EvalRequireMode,
  ImportOverride,
  ImportOverrides,
} from '../options/types';

/**
 * How `importOverrides` are keyed and matched, how a mock is resolved and what
 * an eval-time fallback may do: the prepare stage, the eval broker and the eval
 * runner all apply these rules.
 *
 * @internal Shared by the eval broker and the eval runner.
 */

export type ImportKeyKind = 'file' | 'package';

export type ImportKey = {
  key: string;
  kind: ImportKeyKind;
};

export function toCanonicalFileKey(
  resolved: string,
  root: string | undefined
): string {
  const rootDir = root ? path.resolve(root) : process.cwd();
  const normalizedResolved = path.resolve(resolved);
  let relative = path.relative(rootDir, normalizedResolved);

  if (path.sep !== path.posix.sep) {
    relative = relative.split(path.sep).join(path.posix.sep);
  }

  if (!relative.startsWith('.')) {
    relative = `./${relative}`;
  }

  return relative;
}

export function toImportKey({
  source,
  resolved,
  root,
}: {
  resolved: string | null;
  root: string | undefined;
  source: string;
}): ImportKey {
  const isFileImport = source.startsWith('.') || path.isAbsolute(source);

  if (isFileImport && resolved) {
    return { key: toCanonicalFileKey(resolved, root), kind: 'file' };
  }

  return { key: source, kind: 'package' };
}

export function resolveMockSpecifier({
  importer,
  mock,
  root,
  stack,
}: {
  importer: string;
  mock: string;
  root: string | undefined;
  stack: string[];
}): string {
  const specifier =
    mock.startsWith('.') && root ? path.resolve(root, mock) : mock;

  return syncResolve(specifier, importer, stack);
}

type CompiledImportOverrides = {
  matchers: Array<{
    matcher: Minimatch;
    override: ImportOverride;
    pattern: string;
    specificity: number;
  }>;
};

const compiledImportOverridesCache = new WeakMap<
  ImportOverrides,
  CompiledImportOverrides
>();

const minimatchOptions = {
  dot: true,
  nocomment: true,
  nonegate: true,
} as const;

function getPatternSpecificity(pattern: string): number {
  let wildcardCount = 0;
  let escaped = false;
  for (const char of pattern) {
    if (escaped) {
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === '*' || char === '?') {
      wildcardCount += 1;
    }
  }

  return pattern.length - wildcardCount * 10;
}

function compileImportOverrides(
  importOverrides: ImportOverrides
): CompiledImportOverrides {
  const matchers = Object.entries(importOverrides)
    .map(([pattern, override]) => {
      return {
        matcher: new Minimatch(pattern, minimatchOptions),
        override,
        pattern,
        specificity: getPatternSpecificity(pattern),
      };
    })
    .sort((a, b) => {
      const bySpecificity = b.specificity - a.specificity;
      if (bySpecificity !== 0) return bySpecificity;

      const byLength = b.pattern.length - a.pattern.length;
      if (byLength !== 0) return byLength;

      return a.pattern.localeCompare(b.pattern);
    });

  return { matchers };
}

function getCompiledImportOverrides(
  importOverrides: ImportOverrides
): CompiledImportOverrides {
  const cached = compiledImportOverridesCache.get(importOverrides);
  if (cached) return cached;

  const compiled = compileImportOverrides(importOverrides);
  compiledImportOverridesCache.set(importOverrides, compiled);
  return compiled;
}

export function getImportOverride(
  importOverrides: ImportOverrides | undefined,
  key: string
): ImportOverride | undefined {
  if (!importOverrides) {
    return undefined;
  }

  const direct = importOverrides[key];
  if (direct) return direct;

  const { matchers } = getCompiledImportOverrides(importOverrides);
  return matchers.find(({ matcher }) => matcher.match(key))?.override;
}

export type ImportOverrideMatch = {
  key: string;
  override: ImportOverride | undefined;
};

/**
 * Finds the override for one import: file imports are keyed by their
 * root-relative resolved path, package imports by their source.
 */
export function findImportOverride({
  importOverrides,
  resolved,
  root,
  source,
}: {
  importOverrides: ImportOverrides | undefined;
  resolved: string | null;
  root: string | undefined;
  source: string;
}): ImportOverrideMatch {
  const { key } = toImportKey({ source, resolved, root });
  return { key, override: getImportOverride(importOverrides, key) };
}

/**
 * What to do when an eval-time import reached the native fallback: an
 * override that does not set `unknown` already covers the import; otherwise
 * `eval.require` decides, and `require: 'off'` always errors.
 */
export function getNativeFallbackPolicy(
  require: EvalRequireMode | undefined,
  override: ImportOverride | undefined
): 'allow' | 'error' | 'warn' {
  if (override && override.unknown === undefined) {
    return 'allow';
  }

  const basePolicy = require === 'warn-and-run' ? 'warn' : 'error';
  const policy = override?.unknown ?? basePolicy;
  return require === 'off' && policy !== 'error' ? 'error' : policy;
}
