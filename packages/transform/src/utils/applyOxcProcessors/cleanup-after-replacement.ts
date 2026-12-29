import type { Program } from 'oxc-parser';

import { keepStatementsSeparate } from '../oxc/statementSeparators';
import {
  applyOxcEdits,
  mergeOxcRemovals,
  type OxcEditHistory,
} from '../oxc/fileEdits';
import { getOxcParserLanguage } from '../oxcParserLanguage';
import {
  collectRemovableNamesFromStatements,
  collectTopLevelBindingsFromStatements,
  collectTopLevelStatementInfos,
} from './cleanupBindings';
import { collectImportSources, restoreLostImports } from './cleanupLostImports';
import {
  collectEmptyTopLevelBlockRemovals,
  collectScopedBindingInfos,
  collectTopLevelExpressionStatementRemovals,
  collectUnusedGeneratedHelperDeclarationRemovals,
  collectUnusedImportRemovals,
  collectUnusedScopedDeclarationRemovals,
  collectUnusedTopLevelDeclarationRemovals,
} from './cleanupRemovals';
import { collectAnnotationRemovals } from './cleanupAnnotations';
import { parseOxc } from './shared';
import { currentPipelineObserver } from '../../telemetry/observer';

export const removeUnusedAfterReplacement = (
  code: string,
  filename: string,
  initialRemovableNames: Set<string>,
  removableExpressionRefs: Set<string>,
  preserveSideEffectImportLocals: Set<string>,
  preserveSideEffectImportOrderLocals: Set<string> = preserveSideEffectImportLocals,
  history?: OxcEditHistory
): string => {
  let current = code;
  let program: Program | null = null;
  let sideEffectSources: Set<string> | null = null;
  const isTypeScript = ['ts', 'tsx'].includes(getOxcParserLanguage(filename));
  const cumulativeRemovableNames = new Set(initialRemovableNames);
  const pipelineCleanup = currentPipelineObserver().beginCleanup(filename);

  try {
    // Validate the next revision once and reuse that AST on the next iteration.
    for (let idx = 0; idx < 5; idx += 1) {
      const previous = current;
      if (program === null) {
        program = parseOxc(current, filename);
      }
      sideEffectSources ??= collectImportSources(
        current,
        program,
        preserveSideEffectImportLocals
      );
      const statements = collectTopLevelStatementInfos(
        program,
        initialRemovableNames
      );
      const removableNames = collectRemovableNamesFromStatements(
        statements,
        cumulativeRemovableNames
      );
      removableNames.forEach((name) => cumulativeRemovableNames.add(name));
      const referencedNames = new Set<string>();
      statements.forEach((statement) => {
        statement.references.forEach((name) => referencedNames.add(name));
      });
      const topLevelBindings =
        collectTopLevelBindingsFromStatements(statements);
      const scopedBindings = collectScopedBindingInfos(program);
      const scopedDeclarationRemovals = collectUnusedScopedDeclarationRemovals(
        current,
        scopedBindings,
        cumulativeRemovableNames
      );
      const topLevelDeclarationRemovals =
        collectUnusedTopLevelDeclarationRemovals(
          current,
          program,
          referencedNames,
          cumulativeRemovableNames
        );
      const generatedHelperRemovals =
        collectUnusedGeneratedHelperDeclarationRemovals(
          current,
          program,
          referencedNames
        );
      const unusedImportRemovals = collectUnusedImportRemovals(
        current,
        program,
        referencedNames,
        cumulativeRemovableNames,
        preserveSideEffectImportLocals,
        preserveSideEffectImportOrderLocals
      );
      // Of the insertions at one place the first in the list comes last.
      const importRemovals = [
        ...restoreLostImports(
          current,
          program,
          sideEffectSources,
          unusedImportRemovals,
          isTypeScript
        ),
        ...unusedImportRemovals,
      ];
      const expressionRemovals = collectTopLevelExpressionStatementRemovals(
        current,
        statements,
        topLevelBindings,
        removableExpressionRefs
      );
      const emptyBlockRemovals = collectEmptyTopLevelBlockRemovals(
        current,
        program
      );
      const statementRemovals = [
        ...scopedDeclarationRemovals,
        ...topLevelDeclarationRemovals,
        ...generatedHelperRemovals,
        ...importRemovals,
        ...expressionRemovals,
        ...emptyBlockRemovals,
      ];
      const removals = mergeOxcRemovals([
        ...statementRemovals,
        ...collectAnnotationRemovals(current, program, statementRemovals),
      ]);

      if (removals.length === 0) {
        pipelineCleanup.recordIteration(
          current,
          removals,
          false,
          scopedDeclarationRemovals.length,
          topLevelDeclarationRemovals.length,
          generatedHelperRemovals.length,
          importRemovals.length,
          expressionRemovals.length,
          emptyBlockRemovals.length
        );
        pipelineCleanup.finish('converged');
        return current;
      }

      const next = applyOxcEdits(
        current,
        keepStatementsSeparate(current, program, removals),
        history
      );
      try {
        program = parseOxc(next, filename);
        pipelineCleanup.recordIteration(
          current,
          removals,
          true,
          scopedDeclarationRemovals.length,
          topLevelDeclarationRemovals.length,
          generatedHelperRemovals.length,
          importRemovals.length,
          expressionRemovals.length,
          emptyBlockRemovals.length
        );
        current = next;
      } catch {
        history?.pop();
        pipelineCleanup.recordIteration(
          current,
          removals,
          false,
          scopedDeclarationRemovals.length,
          topLevelDeclarationRemovals.length,
          generatedHelperRemovals.length,
          importRemovals.length,
          expressionRemovals.length,
          emptyBlockRemovals.length
        );
        pipelineCleanup.finish('rollback');
        return current;
      }

      if (current === previous) {
        pipelineCleanup.finish('stalled');
        return current;
      }
    }

    pipelineCleanup.finish('cap');
    return current;
  } catch (error) {
    pipelineCleanup.finish('error');
    throw error;
  }
};
