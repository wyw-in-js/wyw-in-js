/* eslint-disable @typescript-eslint/no-use-before-define */
/**
 * Resolves the keys of nested rules that use `:global()`.
 *
 * Stylis flattens nested keys into plain selectors before any plugin runs, and
 * in the flat selector the styled element and the author's own text look the
 * same. So a key is resolved here from its source text, in which Stylis marks
 * every `&` as `&\f`, and from the state of the rule around it.
 *
 * The state is a selector in three parts: `front`, `amp` and `element`. `&` in
 * the keys below stands for `amp`, and `:global(<selector>)` only decides which
 * part each text goes to. `amp` is open when it is empty or ends in a
 * combinator: then the rule itself has no selector, unless the element follows.
 */
interface State {
  /** What `&` stands for. Begins with a combinator only behind `front`. */
  amp: string;
  /** The styled element, when `:global(` took it out of `amp`. */
  element: string;
  /** The element with the text in front of `:global(`, which goes with it. */
  elementInContext: string;
  /** The ancestors that `& :global(<selector>)` puts around the element. */
  front: string;
  /** Whether the rule comes from `:global(`, so nothing more is taken out. */
  isGlobal: boolean;
  /** Where the element is printed: nowhere, after `amp` or merged with it. */
  place: 'none' | 'after' | 'merged';
  /** The space that ends a selector, except one with the element at its end. */
  tail: string;
}

export interface ResolvedSelector {
  /** What the keys nested below start from. */
  state: State;
  /** Null when the key names no element, so it is left out of the list. */
  text: string | null;
}

const AMP = '&\f';
const GLOBAL = ':global(';
// An escape, a string, comments, `&`, `:global(`, a word or one character
const TOKEN_REGEXP =
  /\\(?:[\da-fA-F]{1,6}\s?|&\f|[^])|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|(?:\/\*[^]*?\*\/)+|&\f|:global\(|[-\w]+|[^]/g;
const WORD_REGEXP = /^(?:[-\w\\]|[^\0-\x7f])/;
const COMBINATOR_REGEXP = /^[\s>+~]$/;
const TYPE_PIECE_REGEXP = /^(?:[-\w]+|[*|]|[^\0-\x7f]|\\[^]+)$/;
const PSEUDO_ELEMENT_REGEXP =
  /^:(?::|(?:before|after|first-line|first-letter)(?![-\w]))/i;

const LEADING_COMBINATORS_REGEXP = /^[\s>+~]+/;
// What stands in brackets before the selector list: `(`, or `(2n + 1 of`
const LIST_START_REGEXP =
  /^\((?:[-+\s\dn]*(?:even|odd|[-+\dn])(?:\s+|\/\*\*\/)of(?![-\w]))?/i;

const isWord = (token = '') => WORD_REGEXP.test(token);

/** The same keys come again and again, so the last pieces are kept. */
const splitTexts = new Map<string, readonly string[]>();
const MAX_SPLIT_TEXTS = 1000;

/**
 * Splits a selector into pieces; brackets are one piece. Comments go, but one
 * that separates two words stays as an empty comment.
 */
function split(text: string): readonly string[] {
  const known = splitTexts.get(text);
  if (known) return known;

  const pieces: string[] = [];
  let depth = 0;
  (text.match(TOKEN_REGEXP) ?? []).forEach((token, index, tokens) => {
    let piece = token;
    if (token.startsWith('/*')) {
      if (!isWord(tokens[index - 1]) || !isWord(tokens[index + 1])) return;
      piece = '/**/';
    } else if (token === '\f') {
      // White space in CSS, but Stylis leaves it as it is
      piece = ' ';
    } else if (token.length > 2 && /^["'\\]/.test(token)) {
      piece = token.replaceAll(AMP, '&');
    }

    if (depth > 0) pieces[pieces.length - 1] += piece;
    else if (piece !== ' ' || pieces.at(-1) !== ' ') pieces.push(piece);
    if (token === '(' || token === '[' || token === GLOBAL) depth += 1;
    else if (token === ')' || token === ']') depth -= 1;
  });

  if (splitTexts.size >= MAX_SPLIT_TEXTS) splitTexts.clear();
  splitTexts.set(text, pieces);
  return pieces;
}

const isCombinator = (piece: string | undefined) =>
  piece !== undefined && COMBINATOR_REGEXP.test(piece);
const isOpen = (selector: string) =>
  selector === '' ||
  (/[\s>+~]$/.test(selector) && isCombinator(split(selector).at(-1)));
const isGlobalPiece = (piece: string) => piece.startsWith(GLOBAL);

function trim(text: string): string {
  if (!/^[\s/]|[\s/]$| {2}|\/\*/.test(text)) return text;

  const pieces = [...split(text)];
  while (/^\s$/.test(pieces.at(-1) ?? '')) pieces.pop();
  while (/^\s$/.test(pieces[0] ?? '')) pieces.shift();
  return pieces.join('');
}

function splitAtCommas(text: string): string[] {
  if (!text.includes(',')) return [trim(text)];

  const parts = [''];
  for (const piece of split(text)) {
    if (piece === ',') parts.push('');
    else parts[parts.length - 1] += piece;
  }

  return parts.map(trim);
}

export const splitKey = splitAtCommas;

const withoutLead = (selector: string) =>
  selector.replace(LEADING_COMBINATORS_REGEXP, '');

/**
 * Puts a selector, which may begin with a combinator, after `text`. With
 * nothing in front of it, or another combinator, its own goes.
 */
const attach = (text: string, selector: string) =>
  text + (isOpen(text.trimEnd()) ? withoutLead(selector) : selector);

/** Takes the pieces of the type name from the start of `pieces`. */
function takeType(pieces: string[]): string[] {
  const end = pieces.findIndex((piece) => !TYPE_PIECE_REGEXP.test(piece));
  return pieces.splice(0, end === -1 ? pieces.length : end);
}

/** The pieces of the last compound, its type name apart, and those before it. */
function cut(
  selector: string
): Record<'before' | 'compound' | 'type', string[]> {
  const before = [...split(selector)];
  const compound = before.splice(before.findLastIndex(isCombinator) + 1);
  return { before, type: takeType(compound), compound };
}

/**
 * The type name of a compound made of two. `*` adds nothing to another name,
 * nor does the same name again.
 */
function joinTypes(first: string[], second: string[]): string {
  const [one, two] = [first.join(''), second.join('')];
  if (one === '*' || one === two) return two || one;
  return two === '*' && one !== '' ? one : one + two;
}

/** Puts `amp` after `text`: `[title]&` below `span` is `span[title]`. */
function append(text: string, amp: string): string {
  if (text === '') return amp;
  if (!TYPE_PIECE_REGEXP.test(amp[0] ?? '')) return attach(text, amp);

  const { before, compound, type } = cut(text);
  const added = [...split(amp)];
  const name = joinTypes(type, takeType(added));
  return [before, name, compound, added].flat().join('');
}

/**
 * Adds `added` to the last compound of `selector`. A type name stays at the
 * start of the compound, and a pseudo-element at its end. A combinator that
 * `added` begins with has nothing in front of it.
 */
function merge(added: string, selector: string): string {
  const { before, compound, type } = cut(selector);
  const more = cut(withoutLead(added));
  const pseudo = more.compound.findIndex(
    (piece, index) =>
      piece === ':' &&
      PSEUDO_ELEMENT_REGEXP.test(more.compound.slice(index).join(''))
  );
  const pseudoElement = pseudo === -1 ? [] : more.compound.splice(pseudo);
  const name = joinTypes(type, more.type);
  return [before, more.before, name, more.compound, compound, pseudoElement]
    .flat()
    .join('');
}

/**
 * The pieces of a key where `&` stands for `amp`. When that is open, `&` stands
 * for nothing in front of a combinator: `& > .x` is `.x`. A combinator with
 * other text in front of it stays: with an empty `amp`, `.a& > .x` is `.a>.x`.
 */
function splitWithAmp(text: string, amp: string): readonly string[] {
  if (!isOpen(amp)) return split(text);

  const pieces: string[] = [];
  split(text).forEach((piece) => {
    if (isEmptyGlobal(piece)) return;
    if (pieces.at(-1) === AMP && isCombinator(piece)) {
      const textBefore = amp || pieces.filter((one) => one !== AMP).join('');
      if (isOpen(textBefore)) return;
    }

    pieces.push(piece);
  });
  return pieces;
}

/**
 * Puts `amp` in place of `&` and unwraps every `:global(…)`. A list gives a
 * selector per part; brackets that are left empty give none.
 */
function fill(text: string, amp: string): string[] {
  if (text === AMP) return [amp];
  if (!text.includes(AMP) && !text.includes(GLOBAL)) return [trim(text)];

  const pieces = splitWithAmp(text, amp);
  let results = [''];
  pieces.forEach((piece, index) => {
    let parts = [piece];
    let join = (part: string, result: string) => result + part;
    if (piece === AMP) {
      results = results.map((result) => append(result, amp));
      return;
    }

    if (piece === '*' && pieces[index - 1] === AMP && !isOpen(amp)) {
      parts = [''];
    } else if (isGlobalPiece(piece)) {
      parts = globalParts(piece);
      if (parts.length === 0) parts = [''];
      else if (pieces[index - 1] === AMP) join = merge;
      // `:has(:global(> .x))` keeps its combinator
      else if (index > 0) join = (part, result) => attach(result, part);
    } else if (
      piece[0] === '(' &&
      (piece.includes(AMP) || piece.includes(GLOBAL))
    ) {
      const start = LIST_START_REGEXP.exec(piece)?.[0] ?? '(';
      const list = splitAtCommas(piece.slice(start.length, -1))
        .flatMap((part) => fill(part, withoutLead(amp)))
        .map(trim)
        .filter((part) => !isOpen(part));
      const space = start === '(' ? '' : ' ';
      parts = list.length > 0 ? [`${start}${space}${list.join(', ')})`] : [];
    } else if (piece.length > 2) {
      parts = [piece.replaceAll(AMP, '&')];
    }

    results = results.flatMap((result) =>
      parts.map((part) => join(part, result))
    );
  });

  return results.map(trim);
}

/** The selectors in a `:global(…)`; an `&` in it is text. None when it is empty. */
function globalParts(piece: string): string[] {
  return splitAtCommas(piece.slice(GLOBAL.length, -1))
    .flatMap((part) => fill(part, '&'))
    .filter(Boolean);
}

const isEmptyGlobal = (piece = '') =>
  isGlobalPiece(piece) && globalParts(piece).length === 0;

const hasAmp = (text: string): boolean =>
  text.includes(AMP) &&
  split(text).some(
    (piece) => piece === AMP || (piece[0] === '(' && hasAmp(piece.slice(1, -1)))
  );

function print({ amp, element, front, place, tail }: State): string | null {
  if (place === 'none') return isOpen(amp) ? null : front + amp + tail;

  const text =
    place === 'merged'
      ? merge(amp, element)
      : attach(amp && isOpen(amp) ? amp : `${amp} `, element);
  // There is no element in an at-rule that has no rule around it
  return isOpen(text.trimEnd()) ? null : front + text + tail;
}

const resolved = (state: State): ResolvedSelector => ({
  state,
  text: print(state),
});

/** Nests an item in `amp` as Stylis does. */
function nest(item: string, state: State): State[] {
  let text = hasAmp(item) ? item : `${AMP} ${item}`;
  const isLed = state.isGlobal && split(text)[0] !== AMP;
  const isAmpOpen = isOpen(state.amp);
  let isElement = true;
  if (isAmpOpen) {
    // `&` has nothing to stand for: `& .x` is `.x`, but `&.x` in `:global()`
    // names no element, unless the styled element is printed too
    split(text).forEach((piece, index, all) => {
      if (piece === AMP && state.isGlobal && state.place === 'none') {
        const next = all.slice(index + 1).join('');
        isElement &&= /^[\s>+~]/.test(next) || PSEUDO_ELEMENT_REGEXP.test(next);
      }
    });
    const pieces = splitWithAmp(text, state.amp);
    // `&` at the end ends as `amp` does. Where that is empty, `.x &` keeps its
    // space, which the element or the keys below follow
    isElement &&=
      pieces.at(-1) !== AMP ||
      (state.amp.at(-1) ?? pieces.findLast((piece) => piece !== AMP)) !== ' ';
    text = pieces.join('');
  }

  return fill(text, state.amp).map((selector) => {
    let amp = selector;
    if (isLed && LEADING_COMBINATORS_REGEXP.test(selector)) {
      // Below a global selector `> &` is `& > &`, and `:global(.a, > .x) &`
      // has `& > .x &` for its second part
      amp = state.amp + (isAmpOpen ? withoutLead(selector) : selector);
    }

    return { ...state, amp: isElement || amp === '' ? amp : `${amp} ` };
  });
}

/** `> &` is `& > &`. */
const withAmp = (item: string) =>
  /^[>+~]/.test(item) && hasAmp(item) ? AMP + item : item;

const withoutEmptyGlobals = (item: string) =>
  trim(
    split(item)
      .filter((piece) => !isEmptyGlobal(piece))
      .join('')
  );

/** Cuts the combinators at the end, which have nothing behind them. */
function close(selector: string): string {
  const pieces = [...split(selector)];
  while (isCombinator(pieces.at(-1))) pieces.pop();
  return pieces.join('');
}

/** Resolves an item below a rule that has the styled element in `amp`. */
function resolveInElement(item: string, state: State): State[] {
  const pieces = split(item);
  const index = pieces.findIndex(isGlobalPiece);
  const before = trim(pieces.slice(0, Math.max(index, 0)).join(''));
  const isNamed = before.endsWith(AMP);
  const isMerged = isNamed && pieces[index - 1] === AMP;
  if (
    withAmp(item) !== item &&
    (index === -1 || isMerged) &&
    isOpen(state.front.trimEnd())
  ) {
    return resolveInElement(withAmp(item), state);
  }

  if (index === -1) return nest(item, state);

  const [element] = isNamed ? fill(before, state.amp) : [state.amp];
  if (element === undefined) return [];

  const rest = pieces.slice(index + 1);
  const [context] = isNamed || before === '' ? [] : nest(before, state);
  const globalState: State = {
    ...state,
    element: isNamed || !hasAmp(rest.join('')) ? element : '',
    elementInContext: close(context?.amp ?? element),
    isGlobal: true,
    tail: ' ',
  };

  if (isEmptyGlobal(pieces[index])) {
    // A block, and the text after `:global()` is the first text in it
    const block: State = isNamed
      ? {
          ...globalState,
          place: isMerged ? 'merged' : 'after',
          tail: isMerged ? ' ' : state.tail,
        }
      : globalState;
    return fill(rest.join(''), state.amp).map((selector) => ({
      ...block,
      amp: withoutLead(selector),
    }));
  }

  if (isNamed && !isMerged) {
    // The element inside X. An `&` after the brackets says where it stands,
    // and then the text in front of that `&` belongs to X
    const at = rest.indexOf(AMP);
    const own = at === -1 ? [] : rest.slice(0, at);
    const end = at === -1 ? [AMP, ...rest] : rest.slice(at);
    return fill([pieces[index], ...own].join(''), element).flatMap((part) => {
      // The combinator of `> &` cannot follow X that ends in one
      const [styled] = isOpen(part)
        ? fill(withAmp(before), state.amp).map(withoutLead)
        : [element];
      return fill(end.join(''), styled).map((amp) => ({
        ...state,
        amp,
        front: `${attach(state.front, part)} `,
      }));
    });
  }

  const text = pieces.slice(index).join('');
  return isMerged
    ? fill(AMP + text, element).map((amp) => ({
        ...globalState,
        amp,
        element: '',
      }))
    : fill(text, element).map((amp) => ({
        ...globalState,
        amp: isOpen(state.front.trimEnd()) ? withoutLead(amp) : amp,
      }));
}

/** Resolves an item below `:global(`, where nothing is dropped. */
function resolveInGlobal(item: string, state: State): State[] {
  const text = withoutEmptyGlobals(item);
  const kept = split(text);
  const next = { ...state };
  if (state.place === 'none' && state.element && kept.at(-1) === AMP) {
    // `& :global()` and `&:global()` at the end bring the element back, the
    // latter merged unless a combinator in front of `&` sets it apart
    const pieces = split(item);
    const follower = pieces[pieces.lastIndexOf(AMP) + 1];
    if (follower !== undefined) {
      const isMerged = follower !== ' ' && !kept.some(isCombinator);
      next.place = isMerged ? 'merged' : 'after';
      next.tail = isMerged ? ' ' : '';
      if (follower === ' ') next.element = state.elementInContext;
    }
  }

  if (text === '' || text === AMP) return [next];

  const index = kept.indexOf(AMP);
  if (next.place === 'after' && index > 0) {
    // What stands before `&` is a condition on the element. The mark at its end
    // keeps the space or the combinator there from being trimmed
    const rest = kept.slice(index).join('');
    const conditions = fill([...kept.slice(0, index), '\0'].join(''), '');
    return conditions.flatMap((condition) =>
      resolveInGlobal(rest, {
        ...next,
        element: append(condition.slice(0, -1), next.element),
      })
    );
  }

  return nest(text, next);
}

/** A selector that is resolved by Stylis alone. */
export function plainSelector(selector: string): ResolvedSelector {
  const state: State = {
    amp: selector,
    element: '',
    elementInContext: '',
    front: '',
    isGlobal: false,
    place: 'none',
    // Without a rule above there is no element to end with
    tail: selector === '' ? ' ' : '',
  };
  return { state, text: selector };
}

/** Resolves one item of a key against one selector of the enclosing rule. */
export function resolveSelector(
  item: string,
  enclosing: ResolvedSelector
): ResolvedSelector[] {
  const { state } = enclosing;
  let states: State[];
  if (state.isGlobal) {
    states = resolveInGlobal(item, state);
  } else if (state.front === '') {
    states = resolveInElement(item, state);
  } else {
    // The rule has its global part already, so `:global()` adds nothing
    states = resolveInElement(withoutEmptyGlobals(item) || AMP, state);
  }

  return states.map((next) =>
    // Only in `:global()` does `.a &` name no element. In an at-rule that Stylis
    // starts without the rule around it, `.a &` is `.a`
    resolved(next.isGlobal ? next : { ...next, amp: trim(next.amp) })
  );
}
