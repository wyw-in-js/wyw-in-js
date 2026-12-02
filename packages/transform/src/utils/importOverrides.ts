import {
  findImportOverride,
  resolveMockSpecifier,
  type ImportOverride,
  type ImportOverrides,
} from '@wyw-in-js/shared';

// Keys, matching and mock resolution live in `@wyw-in-js/shared`, where the
// eval runner takes them from too.
export {
  findImportOverride,
  getImportOverride,
  resolveMockSpecifier,
  toCanonicalFileKey,
  toImportKey,
} from '@wyw-in-js/shared';
export type {
  ImportKey,
  ImportKeyKind,
  ImportOverrideMatch,
} from '@wyw-in-js/shared';

export function applyImportOverrideToOnly(
  only: string[],
  override: ImportOverride | undefined
): string[] {
  if (override?.noShake) {
    return ['*'];
  }

  return only;
}

export type OverriddenImport<TResolved extends string | null> = {
  mocked: boolean;
  only: string[];
  resolved: string | TResolved;
};

/**
 * Applies the matching import override to a resolved import: `mock` replaces
 * the resolved id (even for an unresolved import), `noShake` widens `only`
 * to `['*']`. Returns `null` when no override matches.
 */
export function applyImportOverride<TResolved extends string | null>({
  getStack,
  importOverrides,
  importer,
  only,
  resolved,
  root,
  source,
}: {
  getStack: () => string[];
  importOverrides: ImportOverrides | undefined;
  importer: string;
  only: string[];
  resolved: TResolved;
  root: string | undefined;
  source: string;
}): OverriddenImport<TResolved> | null {
  if (!importOverrides) {
    return null;
  }

  const { override } = findImportOverride({
    importOverrides,
    resolved,
    root,
    source,
  });
  if (!override) {
    return null;
  }

  return {
    mocked: Boolean(override.mock),
    only: applyImportOverrideToOnly(only, override),
    resolved: override.mock
      ? resolveMockSpecifier({
          importer,
          mock: override.mock,
          root,
          stack: getStack(),
        })
      : resolved,
  };
}
