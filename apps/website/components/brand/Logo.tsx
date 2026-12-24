import React from 'react';

/** W, Y and W as one zigzag thread; the thread that leaves it is the stylesheet. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      focusable="false"
      height="24"
      stroke="currentColor"
      strokeLinejoin="bevel"
      strokeWidth="4.5"
      viewBox="0 0 64 24"
      width="64"
    >
      <path d="M2 2 8 21 14 4 20 21 26 2" />
      <path d="M26 2 32 13 38 2M32 11V24" />
      <path d="M38 2 44 21 50 4 56 21 62 2" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="wyw-logo">
      <Mark />
      <span>WyW-in-JS</span>
    </span>
  );
}
