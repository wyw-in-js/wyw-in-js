import React, { useId, useMemo } from 'react';

import type { DraftName, Shade } from './drafts';
import { drafts, floats } from './drafts';

type WeaveProps = {
  /** Size of one crossing in pixels. */
  cell?: number;
  className?: string;
  draft: DraftName;
  /** Height in rows. Leave it out to fill the container with an even shade. */
  rows?: number;
  shade?: Shade;
};

/** Share of a crossing: how round the ends of a thread are, how far it lies from the next. */
const CORNER = 0.25;
const GAP = 0.0625;

/**
 * Cloth drawn as one SVG pattern: it is in the static HTML, needs no script and
 * takes the colour of its threads from `currentColor`.
 */
export function Weave({
  cell = 12,
  className,
  draft,
  rows,
  shade = 'fade-in',
}: WeaveProps) {
  const id = `weave${useId().replace(/:/g, '')}`;
  const { columns, rows: repeat } = drafts[draft];
  const height = rows ?? repeat;

  const threads = useMemo(() => {
    const inset = (GAP + CORNER) * cell;
    const width = cell - 2 * inset;

    return floats(draft, height, shade)
      .map(
        ([x, from, to]) =>
          `M${x * cell + inset} ${from * cell + inset}h${width}` +
          `V${to * cell - inset}h${-width}z`
      )
      .join('');
  }, [cell, draft, height, shade]);

  return (
    <svg
      aria-hidden="true"
      className={className}
      focusable="false"
      height={rows ? rows * cell : '100%'}
      width="100%"
    >
      <defs>
        <pattern
          id={id}
          width={columns * cell}
          height={height * cell}
          patternUnits="userSpaceOnUse"
        >
          <path
            d={threads}
            fill="currentColor"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth={CORNER * 2 * cell}
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
