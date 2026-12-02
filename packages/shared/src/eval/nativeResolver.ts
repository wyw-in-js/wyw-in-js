import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';

import type { EvalResolverKind, OxcOptions } from '../options/types';
import { parseRequest, type ParsedRequest } from '../parseRequest';

/**
 * The native resolver of wyw-in-js: Oxc's resolver with the options that the
 * prepare stage, the eval broker and the eval runner all resolve with. The
 * caller passes the resolver factory, so this module does not load
 * `oxc-resolver` itself.
 *
 * @internal Shared by `@wyw-in-js/transform` and its eval runner.
 */

const CJS_DEFAULT_CONDITIONS = ['require', 'node', 'default'] as const;
const ESM_DEFAULT_CONDITIONS = ['node', 'import', 'default'] as const;
const FALLBACK_EXTENSIONS = ['.json', '.node'] as const;
const MAX_RESOLVER_CACHE_SIZE = 64;

/** The options a resolver factory is created with (Oxc's `NapiResolveOptions`). */
export type NativeResolverOptions = Record<string, unknown> & {
  conditionNames: string[];
  extensions: string[];
};

/** What a native resolver factory gives back for one request. */
export type NativeResolverFactory = {
  resolveFileSync(
    file: string,
    request: string
  ): { error?: string | null; path?: string | null };
};

export type CreateNativeResolverFactory = (
  options: NativeResolverOptions
) => NativeResolverFactory;

export type NativeResolverParams = {
  conditionNames?: readonly string[];
  extensions: readonly string[];
  importer: string;
  kind: EvalResolverKind;
  oxcOptions?: OxcOptions;
  specifier: string;
};

export type NativeResolver = {
  clearCache(): void;
  getCacheSize(): number;
  /** Resolves `specifier` from `importer` or throws when it cannot. */
  resolve(params: NativeResolverParams): string;
};

const unique = <T>(items: readonly T[]): T[] => Array.from(new Set(items));

/**
 * Splits a specifier into the request and its `?query` / `#hash` suffix, as
 * `parseRequest` does, except that a leading `#` names a package import
 * (`#theme`), not a hash.
 */
export const parseSpecifier = (specifier: string): ParsedRequest => {
  if (!specifier.startsWith('#')) return parseRequest(specifier);

  const { filename, hash, query } = parseRequest(specifier.slice(1));
  return { filename: `#${filename}`, hash, query };
};

const toSuffix = ({ hash, query }: ParsedRequest): string =>
  `${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;

export const expandNativeResolverConditions = (
  kind: EvalResolverKind,
  conditionNames?: readonly string[]
): string[] => {
  const defaults =
    kind === 'require' ? CJS_DEFAULT_CONDITIONS : ESM_DEFAULT_CONDITIONS;
  const names = conditionNames?.length ? conditionNames : ['...'];
  const result: string[] = [];

  names.forEach((name) => {
    if (name === '...') {
      defaults.forEach((condition) => result.push(condition));
      return;
    }

    result.push(name);
  });

  return unique(result);
};

const getConfiguredConditionNames = (
  conditionNames: readonly string[] | undefined,
  oxcOptions: OxcOptions | undefined
): readonly string[] | undefined => {
  if (conditionNames) return conditionNames;
  const configured = oxcOptions?.resolver?.conditionNames;
  return Array.isArray(configured) ? configured : undefined;
};

const createResolverOptions = ({
  conditionNames,
  extensions,
  kind,
  oxcOptions,
}: Pick<
  NativeResolverParams,
  'conditionNames' | 'extensions' | 'kind' | 'oxcOptions'
>): NativeResolverOptions => {
  const configuredResolver = oxcOptions?.resolver ?? {};
  const hasConfiguredTsconfig = Object.prototype.hasOwnProperty.call(
    configuredResolver,
    'tsconfig'
  );
  const configuredExtensions: string[] = Array.isArray(
    configuredResolver.extensions
  )
    ? configuredResolver.extensions
    : [];

  return {
    ...configuredResolver,
    ...(hasConfiguredTsconfig ? {} : { tsconfig: 'auto' }),
    conditionNames: expandNativeResolverConditions(
      kind,
      getConfiguredConditionNames(conditionNames, oxcOptions)
    ),
    extensions: unique([
      ...configuredExtensions,
      ...extensions,
      ...FALLBACK_EXTENSIONS,
    ]),
  };
};

const preferJsOverCjsForExtensionlessFileSpecifier = (
  specifier: string,
  resolved: string
): string => {
  if (
    (specifier.startsWith('.') || path.isAbsolute(specifier)) &&
    path.extname(specifier) === '' &&
    resolved.endsWith('.cjs') &&
    fs.existsSync(`${resolved.slice(0, -4)}.js`)
  ) {
    return `${resolved.slice(0, -4)}.js`;
  }

  return resolved;
};

/**
 * Creates a native resolver over `createFactory`. Its factories are cached by
 * their options (at most 64); the cache lives as long as the returned object.
 */
export const createNativeResolver = (
  createFactory: CreateNativeResolverFactory
): NativeResolver => {
  const factories = new Map<string, NativeResolverFactory>();

  const getFactory = (options: NativeResolverOptions) => {
    const key = JSON.stringify(options);
    const cached = factories.get(key);
    if (cached) {
      factories.delete(key);
      factories.set(key, cached);
      return cached;
    }

    const factory = createFactory(options);
    if (factories.size >= MAX_RESOLVER_CACHE_SIZE) {
      const oldestKey = factories.keys().next().value;
      if (oldestKey !== undefined) {
        factories.delete(oldestKey);
      }
    }
    factories.set(key, factory);
    return factory;
  };

  return {
    clearCache: () => factories.clear(),
    getCacheSize: () => factories.size,
    resolve: ({
      conditionNames,
      extensions,
      importer,
      kind,
      oxcOptions,
      specifier,
    }) => {
      const request = parseSpecifier(specifier);
      const { filename } = request;
      const factory = getFactory(
        createResolverOptions({ conditionNames, extensions, kind, oxcOptions })
      );
      const result = factory.resolveFileSync(importer, filename);

      if (!result.path) {
        throw new Error(result.error ?? `Cannot resolve module ${specifier}`);
      }

      const resolved = preferJsOverCjsForExtensionlessFileSpecifier(
        filename,
        result.path
      );

      return `${resolved}${toSuffix(request)}`;
    },
  };
};

/** Export conditions per edge kind; `import` also covers dynamic imports. */
export type ImporterResolveConditions = {
  import: readonly string[];
  require: readonly string[];
};

export type ImporterResolveOptions = {
  /** Absent when no conditionNames are configured: Node's defaults apply. */
  conditions?: ImporterResolveConditions;
  extensions?: readonly string[];
  /** `oxcOptions.resolver`, for resolution with conditions. */
  resolver?: OxcOptions['resolver'];
};

export type ImporterResolvers = {
  /** Resolves with conditions; required when `options.conditions` is set. */
  nativeResolve?: NativeResolver['resolve'];
  /** `createRequire(importer)`, when the caller already has it. */
  nodeRequire?: NodeJS.Require | null;
};

/**
 * Resolves `specifier` from `importerFile`. Without configured conditions it is
 * `createRequire(importer).resolve`, Node's own algorithm, and only when that
 * misses is a `?query` / `#hash` suffix cut off and put back after the file.
 * With conditions it is the native resolver with the conditions of this edge
 * kind, the extensions and `oxcOptions.resolver`, the same resolver the eval
 * broker uses; it keeps the suffix, and its failure is a `MODULE_NOT_FOUND`
 * error.
 */
export const resolveFromImporter = (
  specifier: string,
  importerFile: string,
  kind: EvalResolverKind,
  options: ImporterResolveOptions,
  { nativeResolve, nodeRequire }: ImporterResolvers = {}
): string => {
  const conditions =
    kind === 'require'
      ? options.conditions?.require
      : options.conditions?.import;
  if (!conditions) {
    const importerRequire =
      nodeRequire ?? createRequire(pathToFileURL(importerFile).href);
    try {
      return preferJsOverCjsForExtensionlessFileSpecifier(
        specifier,
        importerRequire.resolve(specifier)
      );
    } catch (error) {
      const request = parseSpecifier(specifier);
      if (request.filename === specifier) throw error;
      const resolved = preferJsOverCjsForExtensionlessFileSpecifier(
        request.filename,
        importerRequire.resolve(request.filename)
      );
      return `${resolved}${toSuffix(request)}`;
    }
  }

  if (!nativeResolve) {
    throw new Error(
      '[wyw-in-js] Resolution with export conditions needs a native resolver.'
    );
  }

  try {
    return nativeResolve({
      conditionNames: conditions,
      extensions: options.extensions ?? [],
      importer: importerFile,
      kind,
      oxcOptions: options.resolver ? { resolver: options.resolver } : undefined,
      specifier,
    });
  } catch (error) {
    const notFound: Error & { code?: string } = new Error(
      error instanceof Error ? error.message : String(error)
    );
    notFound.code = 'MODULE_NOT_FOUND';
    throw notFound;
  }
};
