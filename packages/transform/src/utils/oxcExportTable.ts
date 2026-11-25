/* eslint-disable no-restricted-syntax,no-continue */

import type {
  ExportAllDeclaration,
  ExportDefaultDeclaration,
  ExportNamedDeclaration,
  ExportSpecifier,
  Expression,
  ImportDeclaration,
  ModuleExportName,
  Node,
  Program,
  VariableDeclaration,
} from 'oxc-parser';

import {
  cacheOxcExportTable,
  getCachedOxcExportTable,
} from './collectOxcExportsAndImportsCache';
import {
  isTypeOnlyImport,
  isTypeOnlyImportSpecifier,
} from './oxc/typeOnlyImport';

/**
 * A value import of a program: the local name it binds, the name it takes
 * from `source` (`'default'`, `'*'` for a namespace import, or the imported
 * name) and the request as written.
 */
export type OxcImportBinding = {
  imported: '*' | 'default' | string;
  local: string;
  source: string;
};

/**
 * What one exported name of a program refers to.
 *
 * - `declaration`: `export const|let|var name = init`;
 * - `local`: `export { local as name }` or `export default local`, where
 *   `local` is not an import of the program;
 * - `reexport`: `export { imported as name } from 'source'`,
 *   `export * as name from 'source'` (`imported` is `'*'`), and an export of a
 *   local name that the program imports (`localName` is that name);
 * - `default-expression`: `export default <expression or declaration>`;
 * - `opaque`: any other exported binding (a function, a class, an enum, a
 *   destructuring pattern, a declaration without an initializer). The name is
 *   exported, but the table has no expression for it.
 */
export type OxcExportEntry =
  | {
      init: Expression;
      kind: 'declaration';
      localName: string;
    }
  | {
      kind: 'local';
      localName: string;
    }
  | {
      imported: '*' | 'default' | string;
      kind: 'reexport';
      localName?: string;
      source: string;
    }
  | {
      expression: ExportDefaultDeclaration['declaration'];
      kind: 'default-expression';
    }
  | {
      kind: 'opaque';
    };

/**
 * The import and export table of one program.
 *
 * This is the import and export table of the program model: readers of the
 * imports and exports of a program query it instead of walking the program
 * themselves. `collectOxcExportsAndImports` is the legacy collector; new
 * readers use this table.
 *
 * It is built in one pass over the top-level statements of a `Program`, is a
 * pure function of that program, and is kept with it: every call for the same
 * `Program` returns the same table, which callers must not change.
 * Type-only imports and exports are left out.
 */
export type OxcExportTable = {
  /** Exported names in source order; the first export of a name wins. */
  readonly exports: ReadonlyMap<string, Readonly<OxcExportEntry>>;
  /** Value imports by local name, namespace imports with `imported: '*'`. */
  readonly imports: ReadonlyMap<string, Readonly<OxcImportBinding>>;
  /**
   * The parser's module kind. A `script` program has no module syntax: its
   * exports, if any, are CommonJS assignments that the table does not read.
   */
  readonly sourceType: Program['sourceType'];
  /** Requests of `export * from`, in source order (`export * as` excluded). */
  readonly starSources: readonly string[];
};

export const nameFromModuleExport = (node: ModuleExportName): string =>
  node.type === 'Literal' ? node.value : node.name;

export const isTypeOnlyExport = (
  declaration:
    | ExportAllDeclaration
    | ExportDefaultDeclaration
    | ExportNamedDeclaration
    | ExportSpecifier
): boolean => 'exportKind' in declaration && declaration.exportKind === 'type';

type PendingLocalExport = {
  exported: string;
  localName: string;
};

type TableDraft = {
  exports: Map<string, OxcExportEntry>;
  imports: Map<string, OxcImportBinding>;
  pendingLocals: PendingLocalExport[];
  starSources: string[];
};

const setExport = (
  draft: TableDraft,
  exported: string,
  entry: OxcExportEntry
): void => {
  if (!draft.exports.has(exported)) {
    draft.exports.set(exported, entry);
  }
};

const addImportDeclaration = (
  draft: TableDraft,
  statement: ImportDeclaration
): void => {
  if (isTypeOnlyImport(statement)) {
    return;
  }

  const source = statement.source.value;
  for (const specifier of statement.specifiers) {
    const local = specifier.local?.name;
    if (!local) {
      continue;
    }

    if (specifier.type === 'ImportNamespaceSpecifier') {
      draft.imports.set(local, { imported: '*', local, source });
      continue;
    }

    if (specifier.type === 'ImportDefaultSpecifier') {
      draft.imports.set(local, { imported: 'default', local, source });
      continue;
    }

    if (isTypeOnlyImportSpecifier(statement, specifier)) {
      continue;
    }

    draft.imports.set(local, {
      imported: nameFromModuleExport(specifier.imported),
      local,
      source,
    });
  }
};

const addExportedVariables = (
  draft: TableDraft,
  declaration: VariableDeclaration
): void => {
  for (const declarator of declaration.declarations) {
    if (declarator.id.type !== 'Identifier') {
      collectPatternNames(declarator.id).forEach((name) =>
        setExport(draft, name, { kind: 'opaque' })
      );
      continue;
    }

    const localName = declarator.id.name;
    setExport(
      draft,
      localName,
      declarator.init
        ? { init: declarator.init, kind: 'declaration', localName }
        : { kind: 'opaque' }
    );
  }
};

const collectPatternNames = (node: Node): string[] => {
  switch (node.type) {
    case 'Identifier':
      return [node.name];
    case 'AssignmentPattern':
      return collectPatternNames(node.left);
    case 'RestElement':
      return collectPatternNames(node.argument);
    case 'ArrayPattern':
      return node.elements.flatMap((element) =>
        element ? collectPatternNames(element) : []
      );
    case 'ObjectPattern':
      return node.properties.flatMap((property) =>
        collectPatternNames(
          property.type === 'RestElement' ? property.argument : property.value
        )
      );
    default:
      return [];
  }
};

const addExportNamedDeclaration = (
  draft: TableDraft,
  statement: ExportNamedDeclaration
): void => {
  if (isTypeOnlyExport(statement)) {
    return;
  }

  const source = statement.source?.value;
  for (const specifier of statement.specifiers) {
    if (isTypeOnlyExport(specifier)) {
      continue;
    }

    const exported = nameFromModuleExport(specifier.exported);
    const local = nameFromModuleExport(specifier.local);
    if (source !== undefined) {
      setExport(draft, exported, { imported: local, kind: 'reexport', source });
      continue;
    }

    // Whether `local` is an import is known only after the whole body.
    draft.pendingLocals.push({ exported, localName: local });
    setExport(draft, exported, { kind: 'local', localName: local });
  }

  const { declaration } = statement;
  if (!declaration) {
    return;
  }

  if (declaration.type === 'VariableDeclaration') {
    addExportedVariables(draft, declaration);
    return;
  }

  if ('id' in declaration && declaration.id?.type === 'Identifier') {
    setExport(draft, declaration.id.name, { kind: 'opaque' });
  }
};

const addExportDefaultDeclaration = (
  draft: TableDraft,
  statement: ExportDefaultDeclaration
): void => {
  const { declaration } = statement;
  if (declaration.type === 'Identifier') {
    draft.pendingLocals.push({
      exported: 'default',
      localName: declaration.name,
    });
    setExport(draft, 'default', { kind: 'local', localName: declaration.name });
    return;
  }

  setExport(draft, 'default', {
    expression: declaration,
    kind: 'default-expression',
  });
};

const addExportAllDeclaration = (
  draft: TableDraft,
  statement: ExportAllDeclaration
): void => {
  if (isTypeOnlyExport(statement)) {
    return;
  }

  const source = statement.source.value;
  if (statement.exported) {
    setExport(draft, nameFromModuleExport(statement.exported), {
      imported: '*',
      kind: 'reexport',
      source,
    });
    return;
  }

  draft.starSources.push(source);
};

// An exported local that the program imports is a re-export of that import.
const resolvePendingLocals = (draft: TableDraft): void => {
  for (const { exported, localName } of draft.pendingLocals) {
    const entry = draft.exports.get(exported);
    const binding = draft.imports.get(localName);
    if (
      binding &&
      entry?.kind === 'local' &&
      entry.localName === localName
    ) {
      draft.exports.set(exported, {
        imported: binding.imported,
        kind: 'reexport',
        localName,
        source: binding.source,
      });
    }
  }
};

const buildOxcExportTable = (program: Program): OxcExportTable => {
  const draft: TableDraft = {
    exports: new Map(),
    imports: new Map(),
    pendingLocals: [],
    starSources: [],
  };

  for (const statement of program.body) {
    switch (statement.type) {
      case 'ImportDeclaration':
        addImportDeclaration(draft, statement);
        break;
      case 'ExportNamedDeclaration':
        addExportNamedDeclaration(draft, statement);
        break;
      case 'ExportDefaultDeclaration':
        addExportDefaultDeclaration(draft, statement);
        break;
      case 'ExportAllDeclaration':
        addExportAllDeclaration(draft, statement);
        break;
      default:
        break;
    }
  }

  resolvePendingLocals(draft);

  return {
    exports: draft.exports,
    imports: draft.imports,
    sourceType: program.sourceType,
    starSources: draft.starSources,
  };
};

/** The import and export table of `program`, built once per `Program`. */
export const getOxcExportTable = (program: Program): OxcExportTable => {
  const cached = getCachedOxcExportTable(program);
  if (cached) {
    return cached;
  }

  return cacheOxcExportTable(program, buildOxcExportTable(program));
};

/** The import bound to `local`, unless it is a namespace import. */
export const getOxcNamedImport = (
  table: OxcExportTable,
  local: string
): Readonly<OxcImportBinding> | undefined => {
  const binding = table.imports.get(local);
  return binding && binding.imported !== '*' ? binding : undefined;
};
