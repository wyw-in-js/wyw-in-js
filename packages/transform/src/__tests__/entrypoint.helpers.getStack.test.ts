import { getStack } from '../transform/Entrypoint.helpers';

type Node = { name: string; parents: Node[] };

let reads = 0;

// The name throws after many reads, so a walk that does not stop on a cycle
// fails instead of growing until the runtime gives up.
const node = (name: string, parents: Node[] = []): Node => ({
  get name() {
    reads += 1;
    if (reads > 1000) throw new Error('getStack did not stop on a cycle');
    return name;
  },
  parents,
});

const stackOf = (entrypoint: Node) => getStack(entrypoint as never);

describe('getStack', () => {
  beforeEach(() => {
    reads = 0;
  });

  it('returns an empty stack for a missing entrypoint', () => {
    expect(getStack(undefined as never)).toEqual([]);
  });

  it('returns the entrypoint alone when it has no parents', () => {
    expect(stackOf(node('a'))).toEqual(['a']);
  });

  it('walks the first parent chain up to the root', () => {
    const root = node('root');
    const mid = node('mid', [root]);
    const leaf = node('leaf', [mid]);

    expect(stackOf(leaf)).toEqual(['leaf', 'mid', 'root']);
  });

  it('follows only the first parent', () => {
    const left = node('left', [node('root')]);
    const right = node('right', [node('other')]);
    const leaf = node('leaf', [left, right]);

    expect(stackOf(leaf)).toEqual(['leaf', 'left', 'root']);
  });

  it('stops when the chain comes back to the entrypoint', () => {
    const a = node('a');
    const b = node('b', [a]);
    a.parents.push(b);

    expect(stackOf(a)).toEqual(['a', 'b']);
    expect(stackOf(b)).toEqual(['b', 'a']);
  });

  it('stops when an entrypoint is its own parent', () => {
    const a = node('a');
    a.parents.push(a);

    expect(stackOf(a)).toEqual(['a']);
  });

  it('stops when the cycle starts above the entrypoint', () => {
    const a = node('a');
    const b = node('b', [a]);
    const c = node('c', [b]);
    a.parents.push(b);

    expect(stackOf(c)).toEqual(['c', 'b', 'a']);
  });

  // A child keeps a copy of its parent that shares the parent's `parents`,
  // so an import cycle comes back through the copy, not the entrypoint.
  it('stops on the chain that an import cycle builds', () => {
    const a = node('a');
    const copyOfA = node('a', a.parents);
    const b = node('b', [copyOfA]);
    a.parents.push(b);

    expect(stackOf(a)).toEqual(['a', 'b', 'a']);
    expect(stackOf(b)).toEqual(['b', 'a']);
  });

  it('keeps distinct entrypoints that share a name', () => {
    const x1 = node('x', [node('r')]);
    const x2 = node('x', [node('y', [x1])]);

    expect(stackOf(x2)).toEqual(['x', 'y', 'x', 'r']);
  });
});
