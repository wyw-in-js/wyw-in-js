// eslint-disable-next-line import/no-unresolved
import { describe, expect, it } from 'bun:test';

import type { DraftName } from '../drafts';
import { drafts, ENDS, floats } from '../drafts';

const names = Object.keys(drafts) as DraftName[];

const covered = (name: DraftName, rows: number, y: number) =>
  floats(name, rows, 'fade-in').filter(([, from, to]) => from <= y && y < to)
    .length;

describe('floats', () => {
  it.each(names)('fades %s from bare ground to full cover', (name) => {
    const rows = 34;
    const { columns } = drafts[name];

    expect(covered(name, rows, 0)).toBe(0);
    expect(covered(name, rows, rows / 2)).toBeGreaterThan(0);
    expect(covered(name, rows, rows / 2)).toBeLessThan(columns);
    expect(covered(name, rows, rows - 1)).toBe(columns);
  });

  it.each(names)('repeats %s without a seam', (name) => {
    const { rows } = drafts[name];

    for (let shade = 1; shade < ENDS; shade += 1) {
      const all = floats(name, rows, shade);
      const across = (edge: number) =>
        all.filter(([, from, to]) => from < edge && to > edge).map(([x]) => x);

      // A float that crosses the edge is drawn on both sides of it.
      expect(across(rows)).toEqual(across(0));
    }
  });
});
