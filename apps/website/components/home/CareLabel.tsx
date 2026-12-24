import React from 'react';

import styles from './home.module.css';

/** The requirements of the toolkit, written the way a garment label does it. */
export function CareLabel() {
  return (
    <section className={styles.care}>
      <h2>Care instructions</h2>
      <ul>
        <li>
          <svg aria-hidden="true" viewBox="0 0 48 40">
            <path d="M3 8 9 36H39L45 8M3 12q5.25-6 10.5 0t10.5 0 10.5 0 10.5 0" />
            <text x="24" y="30">
              22
            </text>
          </svg>
          <span>Node.js 22 or newer</span>
        </li>
        <li>
          <svg aria-hidden="true" viewBox="0 0 48 40">
            <circle cx="24" cy="20" r="17" />
            <text x="24" y="25.5">
              1.0
            </text>
          </svg>
          <span>Bun 1.0 or newer</span>
        </li>
        <li>
          <svg aria-hidden="true" viewBox="0 0 48 40">
            <path d="M24 3 46 37H2z" />
            <text x="24" y="32">
              ESM
            </text>
          </svg>
          <span>ES modules only. From CommonJS, use import()</span>
        </li>
        <li>
          <svg aria-hidden="true" viewBox="0 0 48 40">
            <path d="M7 3H41V37H7z" />
            <circle cx="24" cy="20" r="11" />
            <path d="M3 1 45 39M45 1 3 39" />
          </svg>
          <span>Evaluate at build time, not in the browser</span>
        </li>
      </ul>
      <p>MIT licensed</p>
    </section>
  );
}
