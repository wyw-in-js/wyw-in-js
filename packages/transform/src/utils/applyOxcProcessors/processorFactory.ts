import { BaseProcessor, expressionToCode } from '@wyw-in-js/processor-utils';
import type {
  Expression as ProcessorExpression,
  IFileContext,
  Params,
  SourceLocation,
} from '@wyw-in-js/processor-utils';
import type { StrictOptions } from '@wyw-in-js/shared';
import type { Expression, Node } from 'oxc-parser';

import { createOxcAstService, type AllocateImportName } from '../oxcAstService';
import type { OxcEdit } from '../oxc/fileEdits';
import { isOxcFunctionLike } from '../oxc/runtimeSemantics';
import { buildOxcCodeFrameError } from '../oxc/sourceLocations';
import { applyDeclarativeProcessorSemantics } from '../../processors/declarativeSemantics';
import { getDisplayName } from './displayName';
import { getRootIdentifier } from './processorUsages';
import { parseOxcFragmentProgramCached } from '../parseOxc';
import { getSourceLocation } from './shared';
import type { CreatedProcessor, LocationLookup, ProcessorUsage } from './types';

let didWarnSkipSymbolMismatch = false;
export const isReplacementPure = (replacement: ProcessorExpression): boolean =>
  replacement.type === 'CallExpression';

const sourceExpression = (
  text: string,
  code: string,
  location: SourceLocation,
  { ancestors, target }: ProcessorUsage
) => {
  // Keep the expression grouped, including when it ends in a line comment.
  const wrapped = `(${text}\n)`;
  // Only a function body inherits its async/generator grammar. Parameters,
  // class field initializers and static blocks cannot await or yield.
  const context = ancestors.findLast(
    (node) =>
      isOxcFunctionLike(node) ||
      node.type === 'StaticBlock' ||
      ((node.type === 'PropertyDefinition' ||
        node.type === 'AccessorProperty') &&
        node.value &&
        node.value.start <= target.start &&
        target.end <= node.value.end)
  );
  const fn =
    context &&
    isOxcFunctionLike(context) &&
    context.body &&
    context.body.start <= target.start
      ? context
      : null;
  const fragment = context
    ? `${fn?.async ? 'async ' : ''}function${
        fn && 'generator' in fn && fn.generator ? '*' : ''
      } check(){ return ${wrapped}; }`
    : wrapped;
  const message = 'Expected a single replacement expression.';
  let program;
  try {
    program = parseOxcFragmentProgramCached(
      location.filename ?? 'unknown.js',
      fragment,
      'module'
    );
  } catch (error) {
    throw buildOxcCodeFrameError(code, location, `${message} ${String(error)}`);
  }

  // The text must not close and reopen the wrapper, e.g. `x) + (y`.
  const [statement] = program.body;
  let expression;
  if (context && statement?.type === 'FunctionDeclaration') {
    const body = statement.body?.body;
    if (body?.length === 1 && body[0]?.type === 'ReturnStatement') {
      expression = body[0].argument;
    }
  } else if (statement?.type === 'ExpressionStatement') {
    expression = statement.expression;
  }
  if (
    program.body.length !== 1 ||
    expression?.type !== 'ParenthesizedExpression'
  ) {
    throw buildOxcCodeFrameError(code, location, message);
  }

  return { code: wrapped, type: 'SourceExpression' } as const;
};

// A leading object could be a block, and a leading parenthesis could call
// the value on the previous line when that statement has no semicolon.
const keepExpression = (
  replacementCode: string,
  { start, end }: Expression,
  ancestors: Node[]
): string => {
  const isObject = replacementCode.startsWith('{');
  if (!isObject && !replacementCode.startsWith('(')) {
    return replacementCode;
  }

  // The object replaces a whole sequence, `(log(), styled.a``)`. In these two
  // places that is an error, which is better than losing `log()` silently.
  if (
    ancestors.some(
      (node) =>
        node.type === 'SequenceExpression' &&
        node.start >= start &&
        node.end <= end
    )
  ) {
    return replacementCode;
  }

  if (
    isObject &&
    ancestors.some(
      (node) =>
        node.type === 'ArrowFunctionExpression' && node.body.start === start
    )
  ) {
    return `(${replacementCode})`;
  }

  // Parentheses here would call the value of the line before when that line
  // has no semicolon.
  return ancestors.some(
    (node) => node.type === 'ExpressionStatement' && node.start === start
  )
    ? `0, ${replacementCode}`
    : replacementCode;
};

export const createProcessor = (
  usage: ProcessorUsage,
  params: Params,
  fileContext: IFileContext,
  options: Pick<
    StrictOptions,
    | 'classNameSlug'
    | 'displayName'
    | 'extensions'
    | 'processors'
    | 'tagResolver'
  >,
  code: string,
  loc: LocationLookup,
  idx: number,
  evaltimeLive: boolean,
  isReferenced: boolean,
  allocateImportName: AllocateImportName,
  replacements: OxcEdit[]
): CreatedProcessor | null => {
  const { ancestors, definedProcessor, replacementTarget, target } = usage;
  const [Processor, tagSource] = definedProcessor;
  const service = createOxcAstService(allocateImportName);
  const location = getSourceLocation(
    target.start,
    target.end,
    loc,
    fileContext.filename
  );
  const astService = usage.sourceOnly
    ? {
        ...service,
        usage: {
          source: code,
          start: target.start,
          end: target.end,
          expression: (text: string) =>
            sourceExpression(text, code, location, usage),
        },
      }
    : service;

  const replacer = (
    replacement:
      | ProcessorExpression
      | ((tagPath: unknown) => ProcessorExpression),
    isPure: boolean
  ) => {
    const next =
      typeof replacement === 'function' ? replacement(target) : replacement;
    const replacementCode = keepExpression(
      expressionToCode(next),
      replacementTarget,
      ancestors
    );
    replacements.push({
      start: replacementTarget.start,
      end: replacementTarget.end,
      value:
        isPure && isReplacementPure(next)
          ? `/*#__PURE__*/${replacementCode}`
          : replacementCode,
    });
  };

  try {
    let displayName: string;
    try {
      displayName = getDisplayName(ancestors, idx, code, fileContext.filename);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Couldn't determine a name for the component")
      ) {
        let displayNameNode: Node = target;
        if (target.type === 'TaggedTemplateExpression') {
          displayNameNode = target.tag;
        } else if (target.type === 'CallExpression') {
          displayNameNode = target.callee;
        }
        const pointerNode =
          displayNameNode.type === 'MemberExpression'
            ? getRootIdentifier(displayNameNode) ?? displayNameNode
            : displayNameNode;
        throw buildOxcCodeFrameError(
          code,
          getSourceLocation(
            pointerNode.start,
            pointerNode.end,
            loc,
            fileContext.filename
          ),
          error.message
        );
      }
      throw error;
    }

    const processor = new Processor(
      params,
      tagSource,
      astService,
      location,
      replacer,
      displayName,
      isReferenced,
      idx,
      options,
      fileContext
    );
    applyDeclarativeProcessorSemantics(
      processor,
      definedProcessor[2]?.declarativeSemantics,
      params
    );

    return {
      astService,
      evaltimeLive,
      processor,
    };
  } catch (e) {
    if (e === BaseProcessor.SKIP) {
      return null;
    }

    if (
      typeof e === 'symbol' &&
      e.description === BaseProcessor.SKIP.description
    ) {
      if (!didWarnSkipSymbolMismatch) {
        didWarnSkipSymbolMismatch = true;
        // eslint-disable-next-line no-console
        console.warn(
          [
            "[wyw-in-js] Processor threw Symbol('skip') that does not match BaseProcessor.SKIP identity.",
            'This usually means duplicate copies of @wyw-in-js/processor-utils (or the processor) are bundled/installed.',
            'Consider deduping dependencies to avoid subtle issues (instanceof checks, sentinels, etc).',
          ].join('\n')
        );
      }

      return null;
    }

    throw e;
  }
};
