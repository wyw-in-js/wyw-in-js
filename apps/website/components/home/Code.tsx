import React from 'react';

import styles from './home.module.css';

/** Prints a sample; the text between ‹ and › is CSS and takes its colour. */
export function Code({ children, label }: { children: string; label: string }) {
  return (
    // The block scrolls sideways on narrow screens, so the keyboard must reach it.
    <pre aria-label={label} className={styles.code} role="region" tabIndex={0}>
      <code>
        {children.split(/[‹›]/).map((text, idx) =>
          idx % 2 ? (
            <span key={idx} className={styles.css}>
              {text}
            </span>
          ) : (
            text
          )
        )}
      </code>
    </pre>
  );
}
