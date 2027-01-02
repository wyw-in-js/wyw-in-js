import { createHash } from 'crypto';
import { existsSync } from 'fs';
import path from 'path';

import type { ModuleNode, ResolvedConfig } from 'vite';

export type AssetInfoLike = { name?: unknown };
export type AssetFileNames = string | ((assetInfo: AssetInfoLike) => string);
export type RollupOutputLike = {
  assetFileNames?: AssetFileNames;
  format?: unknown;
  preserveModules?: boolean;
  preserveModulesRoot?: unknown;
} & Record<string, unknown>;

export type OutputAssetLike = {
  fileName: string;
  name?: unknown;
  names?: unknown;
  originalFileName?: unknown;
  originalFileNames?: unknown;
  type: 'asset';
};

export type OutputChunkLike = {
  code: string;
  facadeModuleId?: unknown;
  fileName: string;
  moduleIds?: unknown;
  type: 'chunk';
};

export type OutputBundleLike = Record<
  string,
  OutputAssetLike | OutputChunkLike
>;

export type CssReloadTarget = {
  moduleGraph: {
    getModuleById(id: string): ModuleNode | null | undefined;
  };
  reloadModule(module: ModuleNode): void;
};

export const isWindowsAbsolutePath = (value: string): boolean =>
  /^[a-zA-Z]:[\\/]/.test(value);

export const normalizeToPosix = (value: string): string =>
  value.replace(/\\/g, path.posix.sep);

export const isInside = (childPath: string, parentPath: string): boolean => {
  const rel = path.relative(parentPath, childPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// What Vite itself adds to the id of a module file: a version, or an asset or
// a worker made of the whole file. Its other queries do not reach `transform`.
const viteParams =
  /(?:^|&)(?:v=[^&]*|raw|url|inline|no-inline|worker|sharedworker|worker_file&type=\w+)(?=&|$)/g;

/**
 * Names the module that a query cuts out of a file, as route splitters do
 * (`route.tsx?tsr-split=component`): it has a text of its own, so it needs a
 * stylesheet of its own. Empty for the file itself. A hash: a splitter may
 * look for its query anywhere in an id, and would take the stylesheet for a
 * part of the file.
 */
export const getPartName = (url: string): string => {
  const query = url
    .slice(url.split('?', 1)[0].length + 1)
    .replace(viteParams, '')
    .replace(/^&/, '');
  return query
    ? `.${createHash('sha256').update(query).digest('hex').slice(0, 8)}`
    : '';
};

export const isWywCssAssetName = (value: string): boolean =>
  value.endsWith('.wyw-in-js.css');

export const normalizeAssetRelativePath = (value: string): string | null => {
  const normalized = path.posix.normalize(
    normalizeToPosix(value).replace(/^\/+/, '')
  );
  if (normalized.startsWith('..') || path.posix.isAbsolute(normalized)) {
    return null;
  }

  return normalized;
};

export const stripExtension = (value: string): string => {
  const ext = path.posix.extname(value);
  return ext ? value.slice(0, -ext.length) : value;
};

export const getComparableAssetPaths = (
  value: string,
  rootDir: string
): Set<string> => {
  const variants = new Set<string>();
  const normalized = normalizeToPosix(value);

  variants.add(normalized);

  if (path.isAbsolute(value) || isWindowsAbsolutePath(normalized)) {
    if (isInside(value, rootDir)) {
      const relativeToRoot = normalizeAssetRelativePath(
        path.relative(rootDir, value)
      );
      if (relativeToRoot) {
        variants.add(relativeToRoot);
      }
    }

    return variants;
  }

  const relativePath = normalizeAssetRelativePath(value);
  if (relativePath) {
    variants.add(relativePath);
  }

  return variants;
};

export const getStringValues = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];

  return value.filter((item): item is string => typeof item === 'string');
};

export const getOutputAssetNames = (asset: OutputAssetLike): string[] => [
  ...(typeof asset.name === 'string' ? [asset.name] : []),
  ...getStringValues(asset.names),
  ...(typeof asset.originalFileName === 'string'
    ? [asset.originalFileName]
    : []),
  ...getStringValues(asset.originalFileNames),
];

export const isOutputAssetLike = (value: unknown): value is OutputAssetLike =>
  !!value &&
  typeof value === 'object' &&
  (value as { type?: unknown }).type === 'asset' &&
  typeof (value as { fileName?: unknown }).fileName === 'string';

export const isOutputChunkLike = (value: unknown): value is OutputChunkLike =>
  !!value &&
  typeof value === 'object' &&
  (value as { type?: unknown }).type === 'chunk' &&
  typeof (value as { fileName?: unknown }).fileName === 'string' &&
  typeof (value as { code?: unknown }).code === 'string';

export const getTrackedModuleIdForChunk = (
  chunk: OutputChunkLike,
  cssFilesByModuleId: Map<string, string>
): string | null => {
  if (
    typeof chunk.facadeModuleId === 'string' &&
    cssFilesByModuleId.has(chunk.facadeModuleId)
  ) {
    return chunk.facadeModuleId;
  }

  if (!Array.isArray(chunk.moduleIds)) {
    return null;
  }

  const moduleId = chunk.moduleIds.find(
    (id): id is string => typeof id === 'string' && cssFilesByModuleId.has(id)
  );

  return moduleId ?? null;
};

export const findWywCssAssetFileName = (
  bundle: OutputBundleLike,
  cssFilename: string,
  rootDir: string
): string | null => {
  const expectedNames = getComparableAssetPaths(cssFilename, rootDir);

  for (const item of Object.values(bundle)) {
    if (isOutputAssetLike(item) && item.fileName.endsWith('.css')) {
      const isMatch = getOutputAssetNames(item).some((assetName) => {
        const variants = getComparableAssetPaths(assetName, rootDir);
        return Array.from(variants).some((variant) =>
          expectedNames.has(variant)
        );
      });

      if (isMatch) {
        return normalizeToPosix(item.fileName);
      }
    }
  }

  return null;
};

export const getRelativeImportPath = (
  fromFileName: string,
  toFileName: string
): string => {
  const fromDir = path.posix.dirname(normalizeToPosix(fromFileName));
  const relativePath = path.posix.relative(
    fromDir,
    normalizeToPosix(toFileName)
  );

  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
};

export const escapeForRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const hasStaticImport = (code: string, specifier: string): boolean =>
  new RegExp(
    `(^|\\n)\\s*import\\s*(?:["']${escapeForRegExp(
      specifier
    )}["']|[^\\n;]+\\s+from\\s+["']${escapeForRegExp(specifier)}["'])`,
    'm'
  ).test(code);

export const hasRequireCall = (code: string, specifier: string): boolean =>
  new RegExp(
    `(^|[;\\n])\\s*require\\(\\s*["']${escapeForRegExp(specifier)}["']\\s*\\)`,
    'm'
  ).test(code);

export const getCssLoadStatement = (
  format: unknown,
  specifier: string
): string =>
  format === 'cjs'
    ? `require(${JSON.stringify(specifier)});\n`
    : `import ${JSON.stringify(specifier)};\n`;

const TRIVIA = /(?:\s|\/\/.*|\/\*[\s\S]*?\*\/)*/y;
const STRING_LITERAL = /"(?:[^"\\\n\r]|\\[\s\S])*"|'(?:[^'\\\n\r]|\\[\s\S])*'/y;
// What makes a string at the end of a line the start of a longer expression.
const CONTINUATION =
  /[.,([`*/%&|^<>=?]|\+(?!\+)|-(?!-)|!=|(?:in|instanceof)(?![\w$])/y;

const skip = (pattern: RegExp, code: string, from: number): number => {
  const matcher = new RegExp(pattern);
  matcher.lastIndex = from;
  return matcher.test(code) ? matcher.lastIndex : from;
};

/**
 * Finds the end of the directive prologue (`'use client'`, `"use strict"`)
 * that starts at `from`, or returns `from` if there is none.
 */
const findDirectivePrologueEnd = (code: string, from: number): number => {
  const literalStart = skip(TRIVIA, code, from);
  const literalEnd = skip(STRING_LITERAL, code, literalStart);
  if (literalEnd === literalStart) return from;

  const next = skip(TRIVIA, code, literalEnd);
  if (code[next] === ';') return findDirectivePrologueEnd(code, next + 1);

  const endsWithoutSemicolon =
    next === code.length ||
    (/[\n\r\u2028\u2029]/.test(code.slice(literalEnd, next)) &&
      skip(CONTINUATION, code, next) === next);

  return endsWithoutSemicolon
    ? findDirectivePrologueEnd(code, literalEnd)
    : from;
};

/** Where the load statement goes: after a hashbang and the directives. */
const getCssLoadPosition = (code: string): number =>
  findDirectivePrologueEnd(
    code,
    code.startsWith('#!') ? code.indexOf('\n') + 1 : 0
  );

export const hasCssLoadStatement = (
  code: string,
  specifier: string,
  format: unknown
): boolean =>
  format === 'cjs'
    ? hasRequireCall(code, specifier)
    : hasStaticImport(code, specifier) ||
      code.startsWith(
        getCssLoadStatement(format, specifier),
        getCssLoadPosition(code)
      );

export const prependCssLoadStatement = (
  code: string,
  specifier: string,
  format: unknown
): string => {
  const statement = getCssLoadStatement(format, specifier);

  if (code.startsWith('#!') && !code.includes('\n')) {
    return `${code}\n${statement}`;
  }

  // A directive counts only above every other statement, imports included.
  const position = getCssLoadPosition(code);
  const endsWithoutSemicolon = /["']/.test(code.charAt(position - 1));
  const separator = endsWithoutSemicolon ? '\n' : '';

  return `${code.slice(0, position)}${separator}${statement}${code.slice(
    position
  )}`;
};

export const getWywCssAssetFileNames = (
  resolvedConfig: ResolvedConfig,
  output: RollupOutputLike,
  originalAssetFileNames: AssetFileNames
): ((assetInfo: AssetInfoLike) => string) | null => {
  if (!output.preserveModules) return null;

  const rootDir = resolvedConfig.root;

  const preserveModulesRootValue = output.preserveModulesRoot;
  let preserveModulesRootAbs: string | null = null;
  if (typeof preserveModulesRootValue === 'string') {
    preserveModulesRootAbs = path.isAbsolute(preserveModulesRootValue)
      ? preserveModulesRootValue
      : path.resolve(rootDir, preserveModulesRootValue);
  }

  const preserveModulesRootRel =
    preserveModulesRootAbs && isInside(preserveModulesRootAbs, rootDir)
      ? normalizeToPosix(path.relative(rootDir, preserveModulesRootAbs))
      : null;

  return (assetInfo) => {
    const template =
      typeof originalAssetFileNames === 'function'
        ? originalAssetFileNames(assetInfo)
        : originalAssetFileNames;

    const assetName = assetInfo?.name;
    if (typeof assetName !== 'string' || !isWywCssAssetName(assetName)) {
      return template;
    }

    if (!template.includes('[')) {
      return template;
    }

    let relativePath: string | null = null;

    const assetNameNormalized = normalizeToPosix(assetName);

    if (
      path.isAbsolute(assetName) ||
      isWindowsAbsolutePath(assetNameNormalized)
    ) {
      const preserveRel =
        preserveModulesRootAbs && isInside(assetName, preserveModulesRootAbs)
          ? path.relative(preserveModulesRootAbs, assetName)
          : null;

      if (
        preserveRel &&
        !path.isAbsolute(preserveRel) &&
        !preserveRel.startsWith('..')
      ) {
        relativePath = preserveRel;
      } else if (isInside(assetName, rootDir)) {
        relativePath = path.relative(rootDir, assetName);
      }
    } else if (
      preserveModulesRootRel &&
      assetNameNormalized.startsWith(`${preserveModulesRootRel}/`)
    ) {
      relativePath = assetNameNormalized.slice(
        preserveModulesRootRel.length + 1
      );
    } else {
      relativePath = assetNameNormalized;
    }

    const normalized = relativePath
      ? normalizeAssetRelativePath(relativePath)
      : null;
    if (!normalized) {
      return template;
    }

    const withoutExt = stripExtension(normalized);

    if (template.includes('[name]')) {
      const dir = path.posix.dirname(withoutExt);
      if (dir === '.' || dir === '') {
        return template;
      }

      return template.replace(/\[name\]/g, `${dir}/[name]`);
    }

    const dir = path.posix.dirname(withoutExt);
    if (dir === '.' || dir === '') {
      return template;
    }

    const idx = template.indexOf('[');
    if (idx < 0) {
      return template;
    }

    const prefix = template.slice(0, idx);
    if (prefix !== '' && !prefix.endsWith('/')) {
      return template;
    }

    return `${prefix}${dir}/${template.slice(idx)}`;
  };
};

/**
 * A module served from a transform cache (vitest 5 keeps one on disk) still
 * imports its `<module>.wyw-in-js.css`, but the plugin never transformed it in
 * this process. The stylesheet is named after its module, so find that module.
 * `id` may be absolute or relative to the root (`/src/button.styles...`).
 */
export const findSourceOfGeneratedCss = (
  rawId: string,
  root: string,
  supportedModuleExtensions: ReadonlySet<string>
): { cssFilename: string; source: string } | undefined => {
  const suffix = '.wyw-in-js.css';
  const id = normalizeToPosix(rawId);
  if (id.startsWith('\0') || !id.endsWith(suffix)) return undefined;

  const candidates = [id];
  if (id.startsWith('/')) {
    const fromRoot = normalizeToPosix(path.join(root, `.${id}`));
    if (isInside(fromRoot, normalizeToPosix(root))) candidates.push(fromRoot);
  }

  for (const cssFilename of candidates) {
    const base = cssFilename.slice(0, -suffix.length);
    for (const extension of supportedModuleExtensions) {
      if (existsSync(base + extension)) {
        return { cssFilename, source: base + extension };
      }
    }
    // A file whose extension is not stripped, such as `Card.vue`.
    const extension = path.extname(base);
    if (
      extension &&
      !supportedModuleExtensions.has(extension) &&
      existsSync(base)
    ) {
      return { cssFilename, source: base };
    }
  }
  return undefined;
};
