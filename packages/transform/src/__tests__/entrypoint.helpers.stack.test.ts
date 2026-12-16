/* eslint-env jest */
import { getStack } from '../transform/Entrypoint.helpers';
import type { ParentEntrypoint } from '../types';

const entrypoint = (name: string, parents: ParentEntrypoint[] = []) =>
  ({
    evaluated: true,
    log: jest.fn(),
    name,
    parents,
    seqId: 0,
  }) as unknown as ParentEntrypoint;

describe('getStack', () => {
  it('returns the entrypoint itself when it has no parents', () => {
    expect(getStack(entrypoint('a'))).toEqual(['a']);
  });

  it('walks the parent chain from the entrypoint up', () => {
    const a = entrypoint('a');
    const b = entrypoint('b', [a]);
    const c = entrypoint('c', [b]);

    expect(getStack(c)).toEqual(['c', 'b', 'a']);
  });

  it('stops when the parent chain repeats an entrypoint', () => {
    const a = entrypoint('a');
    const b = entrypoint('b', [a]);
    a.parents.push(b);

    expect(getStack(a)).toEqual(['a', 'b']);
    expect(getStack(b)).toEqual(['b', 'a']);
  });

  it('stops when an entrypoint is its own parent', () => {
    const a = entrypoint('a');
    a.parents.push(a);

    expect(getStack(a)).toEqual(['a']);
  });

  it('stops at a cycle that does not start at the root', () => {
    const a = entrypoint('a');
    const b = entrypoint('b', [a]);
    const c = entrypoint('c', [b]);
    a.parents.push(c);

    expect(getStack(c)).toEqual(['c', 'b', 'a']);
  });

  it('keeps a shared non-cyclic ancestor in the stack', () => {
    const root = entrypoint('root');
    const left = entrypoint('left', [root]);
    const leaf = entrypoint('leaf', [left, entrypoint('right', [root])]);

    expect(getStack(leaf)).toEqual(['leaf', 'left', 'root']);
  });
});
