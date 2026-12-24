/**
 * A weave draft says, for every crossing of a vertical and a horizontal thread,
 * which of the two lies on top. The drafts here are shaded twills: each crossing
 * gets a phase from 0 to 7, and the vertical thread is on top while its phase is
 * below the shade of the row. A shade of 0 shows none of the vertical threads,
 * a shade of 8 shows nothing else.
 */
export const ENDS = 8;

export type DraftName = 'chevron' | 'herringbone' | 'diamond' | 'satin';

export type Shade = number | 'fade-in';

type Draft = {
  columns: number;
  phase: (x: number, y: number) => number;
  rows: number;
};

const zigzag = (n: number, size: number) => {
  const m = n % (2 * size);
  return m < size ? m : 2 * size - 1 - m;
};

export const drafts: Record<DraftName, Draft> = {
  chevron: {
    columns: 24,
    rows: 8,
    phase: (x, y) => zigzag(x, 12) + y,
  },
  herringbone: {
    columns: 16,
    rows: 8,
    phase: (x, y) => (x % 16 < 8 ? x : 11 - x) + y,
  },
  diamond: {
    columns: 24,
    rows: 24,
    phase: (x, y) => zigzag(x, 12) + zigzag(y, 12),
  },
  satin: {
    columns: 8,
    rows: 8,
    phase: (x, y) => x * 3 + y,
  },
};

const mod = (n: number) => ((n % ENDS) + ENDS) % ENDS;

/**
 * Finds the vertical floats of a draft: `[column, first row, last row + 1]`.
 * A float that goes on in the next repeat reaches one row over the edge, so that
 * its two halves meet without a seam. Faded cloth has no next repeat: below its
 * last row the vertical threads simply go on.
 */
export function floats(
  name: DraftName,
  rows: number,
  shade: Shade
): [x: number, from: number, to: number][] {
  const { columns, phase } = drafts[name];

  const isOnTop = (x: number, y: number) => {
    if (shade !== 'fade-in') {
      return mod(phase(x, (y + rows) % rows)) < shade;
    }

    const rowShade = Math.round(((y + 1) / rows) * ENDS);
    return y >= 0 && (y >= rows || mod(phase(x, y)) < rowShade);
  };

  const result: [number, number, number][] = [];
  for (let x = 0; x < columns; x += 1) {
    let start: number | null = null;
    for (let y = -1; y <= rows + 1; y += 1) {
      const onTop = y <= rows && isOnTop(x, y);
      if (onTop && start === null) {
        start = y;
      } else if (!onTop && start !== null) {
        result.push([x, start, y]);
        start = null;
      }
    }
  }

  return result;
}
