/* eslint-disable no-restricted-syntax,no-continue,@typescript-eslint/no-use-before-define */

import {
  evaluateOxcStaticExpressionAt,
  isOxcStaticSerializableValue,
  lookupStaticBinding,
  type OxcNodeEnvFallback,
} from '../../../utils/collectOxcTemplateDependencies';
import { getOxcExportTable } from '../../../utils/oxcExportTable';
import type { ITransformAction, SyncScenarioFor } from '../../types';
import {
  getStaticExportCachedResult,
  getStaticFileAnalysis,
  getStaticMetadataPreevalResult,
  setStaticExportCachedResult,
} from './cache';
import { resolveDependency } from './dependencies';
import { debugStaticResolve, getStaticBindings } from './environment';
import {
  findExportTarget,
  typeScriptEnumStaticExportValue,
} from './exportTargets';
import { addLaterChange } from './laterChanges';
import { addGeneratedNodeEnvFallbacks } from './nodeEnvFallbacks';
import { resolveObjectAssignStaticExport } from './objectAssignStaticExport';
import { resolveProcessorStaticExport } from './processorStaticExport';
import { resolveStarExport } from './starExports';
import { bindStaticResolvedValue } from './staticExpression';
import { collectStaticExpressionDependencies } from './staticExpressionDependencies';
import { isStaticExportRefusal } from './types';
import type {
  ImportBinding,
  StaticExportMemo,
  StaticExportOutcome,
  StaticExportRefusal,
  StaticExportResolverContext,
  StaticExportResult,
} from './types';
import { resolveZeroArgFunctionStaticExport } from './zeroArgFunctionStaticExport';

const refusal = (dependencies: Iterable<string>): StaticExportRefusal => ({
  dependencies: [...new Set(dependencies)],
  refused: true,
});

const resultOf = (outcome: StaticExportOutcome): StaticExportResult | null =>
  isStaticExportRefusal(outcome) ? null : outcome;

export function* resolveImportValue(
  action: ITransformAction,
  importer: string,
  binding: Pick<ImportBinding, 'imported' | 'source'>,
  stack: Set<string>,
  memo: StaticExportMemo
): SyncScenarioFor<StaticExportResult | null> {
  return resultOf(
    yield* resolveImportOutcome(action, importer, binding, stack, memo)
  );
}

export function* resolveStaticExport(
  action: ITransformAction,
  filename: string,
  exportedName: string,
  stack: Set<string>,
  memo: StaticExportMemo
): SyncScenarioFor<StaticExportResult | null> {
  return resultOf(
    yield* resolveExportOutcome(action, filename, exportedName, stack, memo)
  );
}

function* resolveImportOutcome(
  action: ITransformAction,
  importer: string,
  binding: Pick<ImportBinding, 'imported' | 'source'>,
  stack: Set<string>,
  memo: StaticExportMemo
): SyncScenarioFor<StaticExportOutcome> {
  const dependency = yield* resolveDependency(
    action,
    importer,
    binding.source,
    binding.imported
  );
  if (!dependency?.resolved) {
    debugStaticResolve(action, {
      filename: importer,
      imported: binding.imported,
      phase: 'import',
      reason: 'dependency-unresolved',
      source: binding.source,
      status: 'rejected',
    });
    return refusal([]);
  }

  const resolved = yield* resolveExportOutcome(
    action,
    dependency.resolved,
    binding.imported,
    stack,
    memo
  );
  if (isStaticExportRefusal(resolved)) {
    debugStaticResolve(action, {
      dependency: dependency.resolved,
      filename: importer,
      imported: binding.imported,
      phase: 'import',
      reason: 'resolve-failed',
      source: binding.source,
      status: 'rejected',
    });
    return resolved;
  }

  debugStaticResolve(action, {
    dependency: dependency.resolved,
    filename: importer,
    imported: binding.imported,
    phase: 'import',
    source: binding.source,
    status: 'resolved',
  });

  return {
    callable: resolved.callable,
    dependencies: [
      dependency.resolved,
      ...resolved.dependencies.filter((item) => item !== dependency.resolved),
    ],
    sideEffectDependencies: resolved.sideEffectDependencies,
    value: resolved.value,
  };
}

// Resolves one export with its own lists of later changes and NODE_ENV
// fallbacks, and adds them to those of the export or candidate that uses the
// value.
function* resolveExportOutcome(
  action: ITransformAction,
  filename: string,
  exportedName: string,
  stack: Set<string>,
  memo: StaticExportMemo
): SyncScenarioFor<StaticExportOutcome> {
  const outcome = yield* resolveOwnExportOutcome(
    action,
    filename,
    exportedName,
    stack,
    { ...memo, laterChanges: new Set(), nodeEnvFallbacks: new Set() }
  );
  if (!isStaticExportRefusal(outcome)) {
    outcome.laterChanges?.forEach((item) => memo.laterChanges.add(item));
    outcome.nodeEnvFallbacks?.forEach((item) =>
      memo.nodeEnvFallbacks.add(item)
    );
  }

  return outcome;
}

// Resolves one export. A refusal carries the export file, the star sources
// it checked and the files of the nested refusals; the files of a nested
// resolved value are not kept with it.
function* resolveOwnExportOutcome(
  action: ITransformAction,
  filename: string,
  exportedName: string,
  stack: Set<string>,
  memo: StaticExportMemo
): SyncScenarioFor<StaticExportOutcome> {
  const memoKey = `${filename}\0${exportedName}`;
  const memoized = memo.outcomes.get(memoKey);
  if (memoized) {
    return memoized;
  }

  if (stack.has(memoKey)) {
    const cyclic = refusal([filename]);
    memo.outcomes.set(memoKey, cyclic);
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'cyclic-export',
      status: 'rejected',
    });
    return cyclic;
  }

  stack.add(memoKey);

  const analysis = getStaticFileAnalysis(action, filename);
  if (!analysis) {
    const unreadable = refusal([filename]);
    memo.outcomes.set(memoKey, unreadable);
    stack.delete(memoKey);
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'ignored-or-non-oxc',
      status: 'rejected',
    });
    return unreadable;
  }

  const { code, codeHash, program } = analysis;
  const checked = new Set<string>([filename]);
  const track = (outcome: StaticExportOutcome): StaticExportResult | null => {
    if (!isStaticExportRefusal(outcome)) {
      return outcome;
    }

    outcome.dependencies.forEach((item) => checked.add(item));
    return null;
  };
  const frame: StaticExportResolverContext = {
    *resolveImportValue(...args) {
      return track(yield* resolveImportOutcome(...args));
    },
    *resolveStaticExport(...args) {
      return track(yield* resolveExportOutcome(...args));
    },
  };
  const finish = (result: StaticExportResult | null): StaticExportOutcome => {
    const { laterChanges, nodeEnvFallbacks } = memo;
    const outcome = result
      ? {
          ...result,
          ...(laterChanges.size > 0 && { laterChanges }),
          ...(nodeEnvFallbacks.size > 0 && { nodeEnvFallbacks }),
        }
      : refusal(checked);
    memo.outcomes.set(memoKey, outcome);
    stack.delete(memoKey);
    setStaticExportCachedResult(
      action,
      filename,
      exportedName,
      codeHash,
      outcome
    );
    return outcome;
  };

  function* resolveProcessorExport(): SyncScenarioFor<StaticExportResult | null> {
    const nodeEnvFallbacks = new Set<OxcNodeEnvFallback>();
    const result = yield* resolveProcessorStaticExport(
      action,
      filename,
      code,
      codeHash,
      program,
      exportedName,
      stack,
      { ...memo, nodeEnvFallbacks },
      frame
    );
    addGeneratedNodeEnvFallbacks(
      nodeEnvFallbacks,
      filename,
      code,
      memo.nodeEnvFallbacks
    );
    return result;
  }

  const cachedResult = getStaticExportCachedResult(
    action,
    filename,
    exportedName,
    codeHash
  );
  if (cachedResult !== undefined) {
    memo.outcomes.set(memoKey, cachedResult);
    stack.delete(memoKey);
    return cachedResult;
  }

  const enumValue = typeScriptEnumStaticExportValue(program, exportedName);
  if (enumValue) {
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'typescript-enum',
      status: 'resolved',
    });
    return finish({
      dependencies: [filename],
      value: enumValue,
    });
  }

  const target = findExportTarget(program, exportedName);
  if (!target) {
    const table = getOxcExportTable(program);
    const star =
      table.starSources.length > 0 &&
      exportedName !== 'default' &&
      exportedName !== '*' &&
      !table.exports.has(exportedName)
        ? yield* resolveStarExport(
            action,
            filename,
            table,
            exportedName,
            memo.starSources
          )
        : null;
    star?.checked.forEach((item) => checked.add(item));
    const resolved = star?.origin
      ? yield* frame.resolveStaticExport(
          action,
          star.origin,
          exportedName,
          stack,
          memo
        )
      : null;
    debugStaticResolve(action, {
      dependency: star?.origin,
      exported: exportedName,
      filename,
      phase: 'export',
      reason: resolved
        ? 'star-export'
        : star?.reason ?? (star ? 'resolve-failed' : 'no-export-target'),
      status: resolved ? 'resolved' : 'rejected',
    });
    if (!star || !resolved) {
      return finish(null);
    }

    return finish({
      ...resolved,
      dependencies: [
        ...new Set([filename, ...star.checked, ...resolved.dependencies]),
      ],
    });
  }

  if (target.kind === 'import') {
    const resolved = yield* frame.resolveImportValue(
      action,
      filename,
      target,
      stack,
      memo
    );
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      imported: target.imported,
      phase: 'export',
      reason: resolved ? undefined : 'resolve-failed',
      source: target.source,
      status: resolved ? 'resolved' : 'rejected',
    });
    return finish(resolved);
  }

  const objectAssignResult = yield* resolveObjectAssignStaticExport(
    action,
    filename,
    code,
    program,
    target,
    stack,
    memo,
    frame
  );
  if (objectAssignResult) {
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'object-assign',
      status: 'resolved',
    });
    return finish(objectAssignResult);
  }

  const zeroArgFunctionResult = yield* resolveZeroArgFunctionStaticExport(
    action,
    filename,
    code,
    program,
    target,
    stack,
    memo,
    frame.resolveImportValue
  );
  if (zeroArgFunctionResult) {
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'zero-arg-function',
      status: 'resolved',
    });
    return finish(zeroArgFunctionResult);
  }

  // Pre-fetch the source file's preeval result so processor className
  // bindings (`const x = css\`\``) can short-circuit dependency walks
  // and seed the evaluator's env. The TaggedTemplateExpression init
  // isn't safe-static by itself; the className IS.
  const sourcePreevalForExpression = getStaticMetadataPreevalResult(
    action,
    filename,
    code,
    codeHash
  );
  const preResolvedLocals = sourcePreevalForExpression?.processorClassNames
    ? new Set(Object.keys(sourcePreevalForExpression.processorClassNames))
    : undefined;

  // Build the set of import-local names registered as pure helpers via
  // pluginOptions.staticBindings. The dependency walker admits
  // CallExpressions whose callee is one of these so `cx(a, b)` and
  // `isFlagPresent('x')` stop tripping isSafeStaticExpression.
  const staticBindingsForExportShape = getStaticBindings(action);
  const staticHelperLocals = new Set<string>();
  if (staticBindingsForExportShape) {
    for (const [local, binding] of getOxcExportTable(program).imports) {
      if (
        !binding.imported ||
        binding.imported === '*' ||
        binding.imported === 'default'
      ) {
        continue;
      }
      let override = lookupStaticBinding(
        staticBindingsForExportShape,
        binding.source,
        binding.imported
      );
      if (!override.found) {
        const dep = yield* resolveDependency(
          action,
          filename,
          binding.source,
          binding.imported
        );
        if (dep?.resolved) {
          override = lookupStaticBinding(
            staticBindingsForExportShape,
            dep.resolved,
            binding.imported
          );
        }
      }
      if (override.found && typeof override.value === 'function') {
        staticHelperLocals.add(local);
      }
    }
  }

  const dependencyOptions = {
    ...(preResolvedLocals ? { preResolvedLocals } : {}),
    ...(staticHelperLocals.size > 0 ? { staticHelperLocals } : {}),
  };
  let staticDependencies = collectStaticExpressionDependencies(
    program,
    target,
    dependencyOptions
  );
  // A helper cannot mutate a class string. For a direct alias of an import,
  // defer the call argument check until the imported value is known.
  let deferredImport: string | undefined;
  if (!staticDependencies && target.expression.type === 'Identifier') {
    const name = target.expression.name;
    const retry = collectStaticExpressionDependencies(program, target, {
      ...dependencyOptions,
      ignoredMutableCallArgumentNames: new Set([name]),
    });
    if (retry?.imports.some((binding) => binding.local === name)) {
      deferredImport = name;
      staticDependencies = retry;
    }
  }
  if (!staticDependencies) {
    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'unsupported-expression',
      status: 'rejected',
    });
    const metadataResult = yield* resolveProcessorExport();
    if (metadataResult) {
      debugStaticResolve(action, {
        exported: exportedName,
        filename,
        phase: 'export',
        status: 'resolved',
      });
      return finish(metadataResult);
    }

    // Fallback: the metadata path rejected (e.g. non-empty-css-artifact
    // when the css\`\` template has interpolations the source-preeval
    // can't fold). The processor still computed a className for this
    // binding during applyOxcProcessors; surface it as the export's
    // value. Keep the source file in sideEffectDependencies so its CSS
    // registers at runtime.
    //
    // Two shapes resolve here:
    //   export const x = css\`...\`         (TaggedTemplateExpression init)
    //   export const x = sameFileCssConst   (Identifier alias)
    let lookupName: string | null = null;
    if (target.expression.type === 'TaggedTemplateExpression') {
      lookupName = target.localName ?? null;
    } else if (target.expression.type === 'Identifier') {
      lookupName = target.expression.name;
    }

    if (lookupName) {
      const sourcePreeval = getStaticMetadataPreevalResult(
        action,
        filename,
        code,
        codeHash
      );
      const className = sourcePreeval?.processorClassNames[lookupName];
      if (className) {
        debugStaticResolve(action, {
          exported: exportedName,
          filename,
          phase: 'export',
          reason: 'processor-class-name',
          status: 'resolved',
        });
        return finish({
          dependencies: [filename],
          sideEffectDependencies: [filename],
          value: className,
        });
      }
    }

    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'resolve-failed',
      status: 'rejected',
    });
    return finish(null);
  }

  const env = new Map<string, unknown>();
  const dependencies = new Set<string>([filename]);
  const sideEffectDependencies = new Set<string>();
  const staticBindingsForExport = getStaticBindings(action);

  for (const binding of staticDependencies.imports) {
    // staticBindings overrides take precedence here too — same shape as
    // the candidate path. Try the raw specifier first, then the
    // resolved absolute path on miss.
    let override = lookupStaticBinding(
      staticBindingsForExport,
      binding.source,
      binding.imported
    );
    if (!override.found && staticBindingsForExport) {
      const dep = yield* resolveDependency(
        action,
        filename,
        binding.source,
        binding.imported
      );
      if (dep?.resolved) {
        override = lookupStaticBinding(
          staticBindingsForExport,
          dep.resolved,
          binding.imported
        );
      }
    }
    if (override.found) {
      env.set(binding.local, override.value);
      continue;
    }

    const resolved = yield* frame.resolveImportValue(
      action,
      filename,
      binding,
      stack,
      memo
    );
    if (!resolved) {
      debugStaticResolve(action, {
        exported: exportedName,
        filename,
        imported: binding.imported,
        phase: 'export',
        reason: 'resolve-failed',
        source: binding.source,
        status: 'rejected',
      });
      return finish(null);
    }

    if (
      !bindStaticResolvedValue(env, target.expression, binding.local, resolved)
    ) {
      debugStaticResolve(action, {
        exported: exportedName,
        filename,
        imported: binding.imported,
        phase: 'export',
        reason: 'callable-usage-unsupported',
        source: binding.source,
        status: 'rejected',
      });
      return finish(null);
    }

    resolved.dependencies.forEach((item) => dependencies.add(item));
    resolved.sideEffectDependencies?.forEach((item) =>
      sideEffectDependencies.add(item)
    );
  }

  if (deferredImport && typeof env.get(deferredImport) !== 'string') {
    return finish(null);
  }

  // Seed env with the source file's selector-only processor class names
  // so expressions like `baseClassName + ' ' + hoverClassName` can fold
  // — `baseClassName`'s init is a TaggedTemplateExpression the evaluator
  // can't unfold by walking the AST, but its className is already known
  // from applyOxcProcessors.
  if (sourcePreevalForExpression?.processorClassNames) {
    for (const [name, className] of Object.entries(
      sourcePreevalForExpression.processorClassNames
    )) {
      if (!env.has(name)) {
        env.set(name, className);
      }
    }
  }

  const value =
    target.expression.type === 'Literal'
      ? target.expression.value
      : evaluateOxcStaticExpressionAt(
          code,
          filename,
          {
            end: target.expression.end,
            start: target.expression.start,
          },
          env,
          getStaticBindings(action),
          sourcePreevalForExpression?.processorManagedExpressionSpans,
          memo.nodeEnvFallbacks
        );
  if (!isOxcStaticSerializableValue(value)) {
    const metadataResult = yield* resolveProcessorExport();
    if (metadataResult) {
      debugStaticResolve(action, {
        exported: exportedName,
        filename,
        phase: 'export',
        status: 'resolved',
      });
      return finish(metadataResult);
    }

    debugStaticResolve(action, {
      exported: exportedName,
      filename,
      phase: 'export',
      reason: 'non-serializable',
      status: 'rejected',
    });
    return finish(null);
  }

  addLaterChange(memo, filename, code, staticDependencies);
  const result = {
    dependencies: [...dependencies],
    sideEffectDependencies: [...sideEffectDependencies],
    value,
  };
  debugStaticResolve(action, {
    exported: exportedName,
    filename,
    phase: 'export',
    status: 'resolved',
  });
  return finish(result);
}
