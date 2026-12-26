/* eslint-disable no-continue */
import * as path from 'path';
import {
  compile,
  middleware,
  prefixer,
  serialize,
  stringify,
  tokenize,
  COMMENT,
  RULESET,
  KEYFRAMES,
  DECLARATION,
} from 'stylis';
import type { Middleware, Element } from 'stylis';

import type { Options } from '../../types';
import { plainSelector, resolveSelector, splitKey } from './globalSelectors';
import type { ResolvedSelector } from './globalSelectors';

const POSIX_SEP = path.posix.sep;

export function transformUrl(
  url: string,
  outputFilename: string,
  sourceFilename: string,
  platformPath: typeof path = path
) {
  // Replace asset path with new path relative to the output CSS
  const relative = platformPath.relative(
    platformPath.dirname(outputFilename),
    // Get the absolute path to the asset from the path relative to the JS file
    platformPath.resolve(platformPath.dirname(sourceFilename), url)
  );

  if (platformPath.sep === POSIX_SEP) {
    return relative;
  }

  return relative.split(platformPath.sep).join(POSIX_SEP);
}

const DEFINED_KEYFRAMES = Symbol('definedKeyframes');
const ORIGINAL_KEYFRAME_NAME = Symbol('originalKeyframeName');
const RESOLVED_RULE = Symbol('resolvedRule');
const IS_GLOBAL_KEYFRAMES = Symbol('isGlobalKeyframes');
const vendorPrefixes = ['webkit', 'moz', 'ms', 'o', ''].map((prefix) =>
  prefix ? `-${prefix}-` : ''
);

const getPrefixedProp = (prop: string): string[] =>
  vendorPrefixes.map((prefix) => `${prefix}${prop}`);

const animationProps = new Set([
  ...getPrefixedProp('animation'),
  ...getPrefixedProp('animation-name'),
]);

// RegExps shared by every rule. The global ones are only used through
// String#replace(All), which resets `lastIndex` before and after matching.
const RELATIVE_URL_REGEXP = /\b(url\((["']?))(\.[^)]+?)(\2\))/g;
const KEYFRAMES_AT_RULE_REGEXP = new RegExp(
  `^(@(?:${getPrefixedProp('keyframes').join('|')}))\\s*`
);
const LEADING_WHITESPACE_REGEXP = /^\s*/;
const ANIMATION_NAME_REGEXP = /:global\(([\w_-]+)\)|([\w_-]+)/;
// A key that adds nothing to an empty selector
const NO_TEXT_KEY_REGEXP = /^[&\s]*$/;
const NON_SUFFIX_CHARS_REGEXP = /[^a-zA-Z0-9_-]/g;

// Elements link to their `parent` and `root`, so a plain JSON.stringify of a
// child list is cyclic. The description skips those links and marks repeats.
const describeElementValue = (value: unknown): string => {
  const seen = new WeakSet<object>();
  return JSON.stringify(
    value,
    (key, nested: unknown) => {
      if (key === 'parent' || key === 'root') {
        return undefined;
      }
      if (typeof nested === 'object' && nested !== null) {
        if (seen.has(nested)) {
          return '[Circular]';
        }
        seen.add(nested);
      }
      return nested;
    },
    2
  );
};

// Stylis 4 builds declarations with string `props` and `children`, rulesets
// and at-rules with array `props`, and its prefixer copies keep those shapes.
// Anything else means the element contract changed. That fails in every
// environment: skipping the element would silently emit different CSS.
function unexpectedElementShape(
  key: string,
  value: unknown,
  type: string
): never {
  throw new Error(
    `"element.${key}" has type "${type}" (${describeElementValue(
      value
    )}), it's not expected. Please report a bug if it happens.`
  );
}

type SpecificElement<TFields> = Omit<Element, keyof TFields> & TFields;
type Declaration = SpecificElement<{
  children: string;
  props: string;
  type: typeof DECLARATION;
}>;
type Keyframes = SpecificElement<{
  [IS_GLOBAL_KEYFRAMES]?: boolean;
  props: string[];
  type: typeof KEYFRAMES;
}>;
type Ruleset = SpecificElement<{
  props: string[];
  type: typeof RULESET;
}>;

function childrenIsString(children: string | Element[]): children is string {
  return (
    typeof children === 'string' ||
    unexpectedElementShape('children', children, 'Element[]')
  );
}

function propsAreStrings(props: string | string[]): props is string[] {
  return (
    Array.isArray(props) || unexpectedElementShape('props', props, 'string')
  );
}

function propsIsString(props: string | string[]): props is string {
  return (
    typeof props === 'string' ||
    unexpectedElementShape('props', props, 'string[]')
  );
}

const isDeclaration = (element: Element): element is Declaration => {
  return (
    element.type === DECLARATION &&
    propsIsString(element.props) &&
    childrenIsString(element.children)
  );
};

const isKeyframes = (element: Element): element is Keyframes => {
  return element.type === KEYFRAMES && propsAreStrings(element.props);
};

const isRuleset = (element: Element): element is Ruleset => {
  return element.type === RULESET && propsAreStrings(element.props);
};

interface ResolvedRule {
  /** The selectors that Stylis made, which it also gives to nested rules. */
  props: string[];
  /** For each of `props`; null when none of them has `:global(`. */
  selectors: ResolvedSelector[][] | null;
}

const getResolvedRule = (
  element: (Element & { [RESOLVED_RULE]?: ResolvedRule }) | null | undefined
) => element?.[RESOLVED_RULE] ?? null;

/**
 * The rule that Stylis nests `element` in. At-rules between the two change
 * nothing, except those that start a new context, such as `@keyframes`: Stylis
 * does not begin them with a copy of the rule around.
 */
function getEnclosingRule(element: Ruleset): ResolvedRule | null {
  let { parent } = element;
  while (parent && parent.type !== RULESET) {
    parent = parent.parent;
  }

  const rule = getResolvedRule(parent);
  if (!element.parent || element.parent === parent) {
    return rule;
  }

  const [first] = element.parent.children;
  const props =
    first === element
      ? element.props
      : getResolvedRule(first as Element)?.props;
  return props === rule?.props ? rule : null;
}

function resolveRule(element: Ruleset): ResolvedRule {
  const { props } = element;

  // Avoids parsing every selector
  if (!props.some((selector) => selector.includes(':global('))) {
    return { props, selectors: null };
  }

  const enclosing = getEnclosingRule(element);
  if (enclosing?.props === props) {
    // The copy of a rule that Stylis puts into an at-rule nested in it
    return enclosing;
  }

  const enclosingProps = enclosing?.props ?? [''];
  const items = splitKey(element.value);
  // Stylis leaves out an empty item, but only at the start of the list
  if (element.value.startsWith(',')) items.shift();

  const selectors: ResolvedSelector[][] = [];
  for (const item of items) {
    enclosingProps.forEach((enclosingProp, index) => {
      const stylisSelector: string | undefined = props[selectors.length];
      const isEmpty = enclosingProp === '' && NO_TEXT_KEY_REGEXP.test(item);
      if (isEmpty || stylisSelector === undefined) {
        // Stylis leaves out empty selectors
        return;
      }

      const parents = enclosing?.selectors?.[index] ?? [
        plainSelector(enclosingProp),
      ];
      if (parents.length > 0 && !stylisSelector.includes(':global(')) {
        selectors.push([plainSelector(stylisSelector)]);
        return;
      }

      selectors.push(
        parents.flatMap((parent) => resolveSelector(item, parent))
      );
    });
  }

  // Stylis takes a `)` in a comment for the end of the brackets, so it can cut
  // more parts out of the key than there are; they name nothing
  while (selectors.length < props.length) {
    selectors.push([]);
  }

  return { props, selectors };
}

/**
 * Stylis plugin that mimics :global() selector behavior from Stylis v3.
 */
export const stylisGlobalPlugin: Middleware = (element) => {
  // The prefixer copies rules whose selectors are resolved already
  if (!isRuleset(element) || getResolvedRule(element)) {
    return;
  }

  const rule = resolveRule(element);
  Object.assign(element, { [RESOLVED_RULE]: rule });

  if (rule.selectors) {
    const props = rule.selectors
      .flat()
      .map(({ text }) => text)
      .filter((text) => text !== null);

    // Stylis prints no rule when no selector is left
    Object.assign(element, { props });
  }
};

/**
 * Rewrites relative `url()` paths in CSS taken from `sourceFilename`, so they
 * point at the same assets from `outputFilename`.
 */
export function rewriteRelativeUrls(
  css: string,
  sourceFilename: string,
  outputFilename: string
): string {
  return css.replace(
    RELATIVE_URL_REGEXP,
    (_match, p1, _p2, p3, p4) =>
      p1 + transformUrl(p3, outputFilename, sourceFilename) + p4
  );
}

export function createStylisUrlReplacePlugin(
  filename: string,
  outputFilename: string | undefined
): Middleware {
  return (element) => {
    if (element.type === 'decl' && outputFilename) {
      // When writing to a file, we need to adjust the relative paths inside url(..) expressions.
      // It'll allow css-loader to resolve an imported asset properly.
      // The declaration is rewritten in place: the Stylis prefixer skips
      // elements that already have `return`, so setting it here would drop
      // vendor prefixes and the display normalization.
      const replaceUrls = (css: string) =>
        rewriteRelativeUrls(css, filename, outputFilename);

      Object.assign(element, {
        children:
          typeof element.children === 'string'
            ? replaceUrls(element.children)
            : element.children,
        value: replaceUrls(element.value),
      });
    }
  };
}

export function createKeyframeSuffixerPlugin(): Middleware {
  const getReplacer = (
    startsWith: RegExp,
    searchValue: RegExp,
    replacer: (substring: string, ...matches: string[]) => string
  ): ((input: string) => string) => {
    return (input) => {
      const [fullMatch] = input.match(startsWith) ?? [];
      if (fullMatch === undefined) {
        return input;
      }

      const rest = input.slice(fullMatch.length);
      return fullMatch + rest.replace(searchValue, replacer);
    };
  };

  const elementToKeyframeSuffix = (el: Element): string => {
    if (el.parent) {
      return elementToKeyframeSuffix(el.parent);
    }

    return el.value.replaceAll(NON_SUFFIX_CHARS_REGEXP, '');
  };

  const getDefinedKeyframes = (
    element: Element & {
      [DEFINED_KEYFRAMES]?: Set<string>;
      siblings?: (Element & {
        [IS_GLOBAL_KEYFRAMES]?: boolean;
        [ORIGINAL_KEYFRAME_NAME]?: string;
      })[];
    }
  ): Set<string> => {
    if (element[DEFINED_KEYFRAMES]) {
      return element[DEFINED_KEYFRAMES];
    }

    if (element.parent) {
      return getDefinedKeyframes(element.parent);
    }

    const keyframes = new Set<string>();
    for (const sibling of element.siblings ?? []) {
      if (sibling[ORIGINAL_KEYFRAME_NAME]) {
        keyframes.add(sibling[ORIGINAL_KEYFRAME_NAME]);
        continue;
      }

      const name = sibling.props[0];
      if (
        !isKeyframes(sibling) ||
        sibling[IS_GLOBAL_KEYFRAMES] === true ||
        name?.startsWith(':global(')
      ) {
        continue;
      }

      keyframes.add(sibling.props[0]);
    }

    Object.assign(element, { [DEFINED_KEYFRAMES]: keyframes });

    return keyframes;
  };

  return (element) => {
    if (isKeyframes(element) && element.parent) {
      const suffix = elementToKeyframeSuffix(element);

      const replaceFn = (
        _match: string,
        globalMatch: string,
        scopedMatch: string
      ): string => globalMatch || `${scopedMatch}-${suffix}`;

      const originalName = element.props[0];
      const isGlobal = originalName?.startsWith(':global(') ?? false;

      Object.assign(element, {
        [ORIGINAL_KEYFRAME_NAME]: isGlobal ? undefined : originalName,
        [IS_GLOBAL_KEYFRAMES]: isGlobal,
        props: element.props.map(
          getReplacer(
            LEADING_WHITESPACE_REGEXP,
            ANIMATION_NAME_REGEXP,
            replaceFn
          )
        ),
        value: getReplacer(
          KEYFRAMES_AT_RULE_REGEXP,
          ANIMATION_NAME_REGEXP,
          replaceFn
        )(element.value),
      });

      return;
    }

    if (isDeclaration(element)) {
      const suffix = elementToKeyframeSuffix(element);
      const keys = [
        'children',
        'return',
        'value',
      ] satisfies (keyof Declaration)[];

      if (animationProps.has(element.props)) {
        const scopedKeyframes = getDefinedKeyframes(element);
        const patch = Object.fromEntries(
          keys.map((key) => {
            const tokens = tokenize(element[key]);
            let result = '';
            for (let i = 0; i < tokens.length; i += 1) {
              if (
                tokens[i] === ':' &&
                tokens[i + 1] === 'global' &&
                tokens[i + 2].startsWith('(')
              ) {
                const globalName = tokens[i + 2].substring(
                  1,
                  tokens[i + 2].length - 1
                );
                i += 2;

                result += globalName;
                if (tokens[i + 1] !== ';' && tokens[i + 1] !== ' ') {
                  result += ' ';
                }
                continue;
              }

              if (scopedKeyframes.has(tokens[i])) {
                result += `${tokens[i]}-${suffix}`;
                continue;
              }

              result += tokens[i];
            }

            return [key, result];
          })
        );

        Object.assign(element, patch);
      }
    }
  };
}

function createCompactGlobalAnimationNormalizationPlugin(): Middleware {
  return (element) => {
    if (!isDeclaration(element) || !element.props.endsWith(':')) {
      return;
    }

    const prop = element.props.slice(0, -1);
    if (!animationProps.has(prop) || !element.children.startsWith('global(')) {
      return;
    }

    // Stylis parses `animation::global(...)` as the property `animation:` and
    // the value `global(...)`. Restore the same declaration shape produced by
    // `animation: :global(...)` before prefixing and keyframe rewriting.
    Object.assign(element, {
      children: `:${element.children}`,
      length: prop.length,
      props: prop,
    });
  };
}

const displayKeywordRegexp = /^[a-z-]+$/;
const importantRegexp = /!\s*important\s*$/i;
const knownMultiKeywordDisplayTokens = new Set([
  'block',
  'inline',
  'flow',
  'flow-root',
  'flex',
  'grid',
  'table',
  'list-item',
]);

function normalizeMultiKeywordDisplayValue(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '' || !/\s/.test(trimmed)) {
    return null;
  }

  const hasImportant = importantRegexp.test(trimmed);
  const withoutImportant = trimmed.replace(importantRegexp, '').trim();

  const tokens = withoutImportant.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) {
    return null;
  }

  const normalizedTokens = tokens.map((token) => token.toLowerCase());
  if (!normalizedTokens.every((token) => displayKeywordRegexp.test(token))) {
    return null;
  }

  const tokenSet = new Set(normalizedTokens);
  const hasInline = tokenSet.has('inline');
  const hasBlock = tokenSet.has('block');
  if (hasInline && hasBlock) {
    return null;
  }

  let outside: 'block' | 'inline' | null = null;
  if (hasInline) {
    outside = 'inline';
  } else if (hasBlock) {
    outside = 'block';
  }

  const insideCandidates = [
    'flow-root',
    'flow',
    'flex',
    'grid',
    'table',
  ].filter((candidate) => tokenSet.has(candidate));
  if (insideCandidates.length > 1) {
    return null;
  }

  const inside = insideCandidates[0] ?? null;
  const hasListItem = tokenSet.has('list-item');

  const canCanonicalize = normalizedTokens.every((token) =>
    knownMultiKeywordDisplayTokens.has(token)
  );

  if (canCanonicalize) {
    const canonicalOutside = outside ?? 'block';
    const canonicalInside = inside ?? (hasListItem ? 'flow' : null);
    if (canonicalInside) {
      let canonical: string | null = null;
      if (hasListItem) {
        if (canonicalInside === 'flow' && canonicalOutside === 'block') {
          canonical = 'list-item';
        }
      } else {
        switch (canonicalInside) {
          case 'flex':
            canonical = canonicalOutside === 'inline' ? 'inline-flex' : 'flex';
            break;
          case 'grid':
            canonical = canonicalOutside === 'inline' ? 'inline-grid' : 'grid';
            break;
          case 'table':
            canonical =
              canonicalOutside === 'inline' ? 'inline-table' : 'table';
            break;
          case 'flow-root':
            canonical = canonicalOutside === 'block' ? 'flow-root' : null;
            break;
          case 'flow':
            canonical = canonicalOutside === 'inline' ? 'inline' : 'block';
            break;
          default:
            break;
        }
      }

      if (canonical) {
        return hasImportant ? `${canonical}!important` : canonical;
      }
    }
  }

  const innerDisplay = inside === 'flex' || inside === 'grid' ? inside : null;
  if (
    innerDisplay &&
    normalizedTokens[0] === innerDisplay &&
    normalizedTokens.length > 1
  ) {
    const reordered = [
      ...(outside ? [outside] : []),
      ...normalizedTokens.filter(
        (token) => token !== innerDisplay && token !== outside
      ),
      innerDisplay,
    ].join(' ');

    return hasImportant ? `${reordered}!important` : reordered;
  }

  return null;
}

function createStylisDisplayNormalizationPlugin(): Middleware {
  return (element) => {
    if (!isDeclaration(element) || element.props !== 'display') {
      return;
    }

    const normalized = normalizeMultiKeywordDisplayValue(element.children);
    if (!normalized) {
      return;
    }

    const decl = `display:${normalized};`;
    Object.assign(element, {
      children: normalized,
      value: decl,
    });
  };
}

function createStylisStringifier(
  keepComments: boolean | RegExp | undefined
): Middleware {
  if (!keepComments) {
    return stringify;
  }

  const keepAllComments = keepComments === true;
  const keepCommentsFilter =
    keepComments instanceof RegExp ? keepComments : null;

  return (element, index, children, callback) => {
    if (element.type === COMMENT) {
      if (!keepAllComments && keepCommentsFilter) {
        const commentValue =
          typeof element.children === 'string'
            ? element.children
            : element.value;
        keepCommentsFilter.lastIndex = 0;
        if (!keepCommentsFilter.test(commentValue)) {
          return '';
        }
      }
      return element.value;
    }

    return stringify(element, index, children, callback);
  };
}

export function createStylisPreprocessor(
  options: Options & { prefixer?: boolean }
) {
  // Multi-keyword `display` values are normalized only to keep the Stylis
  // prefixer from emitting malformed declarations (#142), so the normalization
  // is a part of the prefixing stage and `prefixer: false` turns off both.
  const prefixing: Middleware[] =
    options.prefixer === false
      ? []
      : [createStylisDisplayNormalizationPlugin(), prefixer];

  // The plugins keep no state between rules (per-rule data lives on the
  // elements of the compiled rule), so one chain serves the whole file.
  const plugins = middleware([
    createStylisUrlReplacePlugin(options.filename, options.outputFilename),
    stylisGlobalPlugin,
    createCompactGlobalAnimationNormalizationPlugin(),
    ...prefixing,
    createKeyframeSuffixerPlugin(),
    createStylisStringifier(options.keepComments),
  ]);

  return function stylisPreprocess(selector: string, text: string): string {
    return serialize(compile(`${selector} {${text}}\n`), plugins);
  };
}
