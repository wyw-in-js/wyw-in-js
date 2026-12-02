import type { Node } from 'oxc-parser';

import { findReferences } from './scopeTraversal';
import type { Binding, BindingIndex, ResolvedReference, Scope } from './types';

type BindingAnalysisCache = {
  references: WeakMap<Node, readonly ResolvedReference[]>;
  resolutions: Map<number, Binding | string>;
  // References found with the statement list of their root. Kept apart so
  // that an answer without the list never stands in for one with it.
  statementReferences: WeakMap<Node, readonly ResolvedReference[]>;
};

const analysisCaches = new WeakMap<BindingIndex, BindingAnalysisCache>();

const getAnalysisCache = (index: BindingIndex): BindingAnalysisCache => {
  let cache = analysisCaches.get(index);
  if (!cache) {
    cache = {
      references: new WeakMap(),
      resolutions: new Map(),
      statementReferences: new WeakMap(),
    };
    analysisCaches.set(index, cache);
  }

  return cache;
};

const shouldPreferBindingAt = (
  candidate: Binding,
  current: Binding,
  referenceStart: number
): boolean => {
  if (candidate.scope.depth !== current.scope.depth) {
    return candidate.scope.depth > current.scope.depth;
  }

  if (
    candidate.kind === 'variable' &&
    current.kind === 'variable' &&
    candidate.declarationKind === 'var' &&
    current.declarationKind === 'var'
  ) {
    const candidateHasExecuted = candidate.declaredAt <= referenceStart;
    const currentHasExecuted = current.declaredAt <= referenceStart;
    if (candidateHasExecuted !== currentHasExecuted) {
      return candidateHasExecuted;
    }

    return candidateHasExecuted
      ? candidate.declaredAt > current.declaredAt
      : candidate.declaredAt < current.declaredAt;
  }

  return candidate.declaredAt > current.declaredAt;
};

export const resolveBindingInIndex = (
  index: BindingIndex,
  name: string,
  referenceStart: number
): Binding | undefined => {
  const bindings = index.bindingsByName.get(name);
  if (!bindings || bindings.length === 0) {
    return undefined;
  }

  if (bindings.length === 1) {
    const binding = bindings[0]!;
    let referenceScope =
      index.referenceScopesByStart.get(referenceStart) ?? null;
    if (!referenceScope) {
      return binding.scope.start <= referenceStart &&
        referenceStart < binding.scope.end
        ? binding
        : undefined;
    }

    while (referenceScope) {
      if (binding.scope === referenceScope) {
        return binding;
      }
      referenceScope = referenceScope.parent;
    }

    return undefined;
  }

  // Multiple declarations require a candidate search, so repeated queries
  // are worth memoizing across analysis consumers.
  const cache = getAnalysisCache(index).resolutions;
  const cached = cache.get(referenceStart);
  if (typeof cached === 'string' ? cached === name : cached?.name === name) {
    return typeof cached === 'string' ? undefined : cached;
  }
  const shouldCache = cached === undefined;

  let referenceScope = index.referenceScopesByStart.get(referenceStart) ?? null;
  let binding: Binding | undefined;
  if (referenceScope) {
    while (referenceScope && !binding) {
      for (
        let candidateIndex = 0;
        candidateIndex < bindings.length;
        candidateIndex += 1
      ) {
        const candidate = bindings[candidateIndex]!;
        if (
          candidate.scope === referenceScope &&
          (!binding ||
            shouldPreferBindingAt(candidate, binding, referenceStart))
        ) {
          binding = candidate;
        }
      }
      referenceScope = referenceScope.parent;
    }
  } else {
    // Some callers intentionally resolve synthetic offsets which do not point
    // at an Identifier node. Preserve the range-based resolver for those spans.
    bindings.forEach((candidate) => {
      if (
        candidate.scope.start > referenceStart ||
        referenceStart >= candidate.scope.end
      ) {
        return;
      }

      if (
        !binding ||
        shouldPreferBindingAt(candidate, binding, referenceStart)
      ) {
        binding = candidate;
      }
    });
  }

  if (shouldCache) {
    cache.set(referenceStart, binding ?? name);
  }
  return binding;
};

export const resolveBindingAt = (
  ctx: { bindingIndex: BindingIndex },
  name: string,
  referenceStart: number
): Binding | undefined =>
  resolveBindingInIndex(ctx.bindingIndex, name, referenceStart);

/**
 * A caller whose `node` is a statement of a list passes that list as
 * `rootStatements` (see `findReferences`).
 */
export const findResolvedReferences = (
  node: Node,
  bindingIndex: BindingIndex,
  rootStatements?: readonly Node[]
): readonly ResolvedReference[] => {
  const analysis = getAnalysisCache(bindingIndex);
  const cache = rootStatements
    ? analysis.statementReferences
    : analysis.references;
  const references =
    cache.get(node) ??
    findReferences(node, rootStatements).map(({ end, name, start }) => ({
      binding: resolveBindingInIndex(bindingIndex, name, start) ?? null,
      end,
      name,
      start,
    }));
  cache.set(node, references);
  return references;
};

export const createBindingIndex = (
  bindingsByName: ReadonlyMap<string, readonly Binding[]>,
  referenceScopesByStart: ReadonlyMap<number, Scope> = new Map()
): BindingIndex => ({
  bindingsByName,
  referenceScopesByStart,
});
