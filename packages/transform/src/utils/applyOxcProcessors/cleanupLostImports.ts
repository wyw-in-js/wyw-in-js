import type { ImportDeclaration, Node, Program } from 'oxc-parser';

import {
  createOxcBindingScope,
  declareOxcBindings,
  resolveOxcBinding,
} from '../oxc/declarations';
import type { OxcBindingScope } from '../oxc/declarations';
import type { OxcEdit, OxcEditRange } from '../oxc/fileEdits';
import { visitOxcLexicalScopes } from '../oxc/lexicalScopes';
import { isTypeOnlyImportSpecifier } from '../oxc/typeOnlyImport';
import { collectImportLocalNames } from './cleanupBindings';

const isTypeExport = (node: Node): boolean =>
  (node as { exportKind?: string }).exportKind === 'type';

/** `<Box>` and `<boxes.Box>` read a name, `<button>` does not. */
const isJsxReference = (node: Node, parent: Node | null): boolean =>
  node.type === 'JSXIdentifier' &&
  (parent?.type === 'JSXMemberExpression'
    ? parent.object === node
    : parent?.type === 'JSXOpeningElement' && !/^[a-z]/.test(node.name));

/** The imported names that are still read when the types are gone. */
const collectReadImports = (program: Program): Set<string> => {
  const reads: [string, OxcBindingScope][] = [];
  visitOxcLexicalScopes(
    program,
    null,
    createOxcBindingScope,
    (node, scope, parent, ancestors, runtime, reference) => {
      declareOxcBindings(node, scope, runtime, ancestors);
      if (
        isJsxReference(node, parent) ||
        (reference && !ancestors.some(isTypeExport))
      ) {
        reads.push([(node as { name: string } & Node).name, scope]);
      }
    }
  );

  return new Set(
    reads
      .filter(
        ([name, scope]) => resolveOxcBinding(scope, name)?.kind === 'import'
      )
      .map(([name]) => name)
  );
};

const collectImports = (program: Program): ImportDeclaration[] =>
  program.body.filter(
    (statement): statement is ImportDeclaration =>
      statement.type === 'ImportDeclaration'
  );

const getSourceCode = (code: string, { source }: ImportDeclaration): string =>
  code.slice(source.start, source.end);

export const collectImportSources = (
  code: string,
  program: Program,
  localNames: Set<string>
): Set<string> =>
  new Set(
    collectImports(program)
      .filter((statement) =>
        collectImportLocalNames(statement).some((name) => localNames.has(name))
      )
      .map((statement) => getSourceCode(code, statement))
  );

/**
 * An import that loads the CSS of a file may be left with names that go later:
 * in the next pass of the cleanup, or with the types, since TypeScript drops an
 * import whose names are not read as values. Returns an import without names
 * for each of the `sources` that nothing would load after `importEdits`.
 */
export const restoreLostImports = (
  code: string,
  program: Program,
  sources: Set<string>,
  importEdits: OxcEdit[],
  isTypeScript: boolean
): OxcEdit[] => {
  const imports = sources.size > 0 ? collectImports(program) : [];
  const isRemoved = ({ end, start }: OxcEditRange): boolean =>
    importEdits.some((edit) => edit.start <= start && end <= edit.end);
  let readImports: Set<string> | undefined;
  const isRead = (name: string): boolean => {
    readImports ??= collectReadImports(program);
    return readImports.has(name);
  };
  const loadsFile = (statement: ImportDeclaration): boolean =>
    statement.specifiers.length === 0 ||
    statement.specifiers.some(
      (specifier) =>
        !isRemoved(specifier) &&
        !isTypeOnlyImportSpecifier(statement, specifier) &&
        (!isTypeScript || isRead(specifier.local.name))
    );

  return [...sources].flatMap((source) => {
    const newImport = `import ${source};`;
    const statements = imports.filter(
      (statement) => getSourceCode(code, statement) === source
    );
    if (
      statements.length === 0 ||
      statements.some(loadsFile) ||
      importEdits.some(({ value }) => value.split('\n').includes(newImport))
    ) {
      return [];
    }

    // The import that loses the class now, not one of a type above it.
    const { start } =
      statements.find((statement) => statement.specifiers.some(isRemoved)) ??
      statements.find((statement) => statement.importKind !== 'type') ??
      statements[0]!;
    return [{ end: start, start, value: `${newImport}\n` }];
  });
};
