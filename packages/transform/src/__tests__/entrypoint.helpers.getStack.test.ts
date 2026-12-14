import { getStack } from '../transform/Entrypoint.helpers';

type Node = { name: string; parents: Node[] };

const node = (name: string, parents: Node[] = []): Node => ({ name, parents });

describe('getStack', () => {
  it('returns an empty stack for a missing entrypoint', () => {
    expect(getStack(undefined as never)).toEqual([]);
  });

  it('walks the first parent chain up to the root', () => {
    const root = node('root');
    const mid = node('mid', [root]);
    const leaf = node('leaf', [mid]);

    expect(getStack(leaf as never)).toEqual(['leaf', 'mid', 'root']);
  });

  it('stops when the parent chain is cyclic', () => {
    let reads = 0;
    const counted = (name: string): Node => ({
      get name() {
        reads += 1;
        if (reads > 1000) throw new Error('getStack did not stop on a cycle');
        return name;
      },
      parents: [],
    });
    const a = counted('a');
    const b = counted('b');
    b.parents = [a];
    a.parents = [b];

    expect(getStack(a as never)).toEqual(['a', 'b']);
  });
});
