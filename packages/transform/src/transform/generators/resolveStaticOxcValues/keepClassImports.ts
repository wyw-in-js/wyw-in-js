/* eslint-disable no-restricted-syntax */

import { isAbsolute } from 'path';

import { stripQueryAndHash } from '@wyw-in-js/shared';

import type { ITransformAction, SyncScenarioFor } from '../../types';
import { parseProgram } from './environment';
import { resolveImportValue } from './exportResolver';
import { collectReadImports } from './readImports';
import type { StaticExportMemo } from './types';

/**
 * Records the imports that have to stay for their CSS when the values `names`
 * are computed by the evaluator. A class that such a value reads tells which
 * file has to be loaded, whether or not the value itself is known here.
 */
export function* keepClassImports(
  action: ITransformAction,
  filename: string,
  names: Iterable<string>,
  memo: StaticExportMemo
): SyncScenarioFor<void> {
  const preevalResult = action.entrypoint.getPreevalResult();
  if (!preevalResult || preevalResult.classImportsResolved) {
    return;
  }

  const program = parseProgram(
    preevalResult.baseCode ?? preevalResult.code,
    filename
  );
  const known = new Set(preevalResult.staticImportLocals);
  const classImports = new Set(preevalResult.staticSideEffectImportLocals);
  const ordered = new Set<string>();
  const dependencies = new Set<string>();

  for (const item of collectReadImports(program, names)) {
    const resolved = yield* resolveImportValue(
      action,
      filename,
      item,
      new Set(),
      memo
    );
    if (resolved?.sideEffectDependencies?.length) {
      classImports.add(item.local);
      resolved.sideEffectDependencies.forEach((dependency) =>
        dependencies.add(dependency)
      );
    }

    if (known.has(item.local) || classImports.has(item.local)) {
      ordered.add(item.local);
    }
  }

  // The imports are loaded in the order in which the styles read them.
  preevalResult.staticImportLocals = [...new Set([...ordered, ...known])];
  preevalResult.staticSideEffectImportLocals = [...classImports];
  preevalResult.classImportDependencies = [...dependencies];
  preevalResult.classImportsResolved = true;

  for (const dependency of dependencies) {
    if (isAbsolute(stripQueryAndHash(dependency))) {
      action.services.cache.checkFreshness(dependency);
    }

    action.entrypoint.addInvalidationDependency({
      only: ['*'],
      resolved: dependency,
      source: dependency,
    });
    action.entrypoint.markInvalidateOnDependencyChange(dependency);
  }
}
