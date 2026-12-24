import Link from 'next/link';
import type { KeyboardEvent } from 'react';
import React, { useRef, useState } from 'react';

import { Weave } from '../weave/Weave';

import { Code } from './Code';
import styles from './home.module.css';
import { samples } from './samples';

const ROWS = 34;

export function Hero() {
  const [active, setActive] = useState(0);
  // The new cloth is woven over the one it replaces, row by row.
  const [previous, setPrevious] = useState<number | null>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const select = (next: number) => {
    if (next === active) return;
    setPrevious(active);
    setActive(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const last = samples.length - 1;
    const next = {
      ArrowLeft: active === 0 ? last : active - 1,
      ArrowRight: active === last ? 0 : active + 1,
      End: last,
      Home: 0,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(next);
    tabs.current[next]?.focus();
  };

  const layers = previous === null ? [active] : [previous, active];

  return (
    <section className={styles.hero}>
      <div className={styles.heroTop}>
        <div className={styles.pitch}>
          <h1>
            <span>Whatever you want in JS.</span> <span>Plain CSS out.</span>
          </h1>
          <p>
            WyW-in-JS is a toolkit for building zero-runtime CSS-in-JS
            libraries. You decide what the syntax looks like. WyW runs it at
            build time and writes the stylesheet.
          </p>
          <div className={styles.actions}>
            <Link className={styles.primary} href="#processor">
              Write a processor
            </Link>
            <Link className={styles.secondary} href="/bundlers">
              Set up a bundler
            </Link>
          </div>
        </div>

        <div className={styles.source}>
          <div
            aria-label="Syntax"
            className={styles.tabs}
            role="tablist"
            tabIndex={-1}
            onKeyDown={onKeyDown}
          >
            {samples.map((sample, idx) => (
              <button
                key={sample.label}
                ref={(node) => {
                  tabs.current[idx] = node;
                }}
                aria-controls="syntax-source syntax-result"
                aria-selected={idx === active}
                id={`syntax-${idx}`}
                role="tab"
                tabIndex={idx === active ? 0 : -1}
                type="button"
                onClick={() => select(idx)}
              >
                <b>{sample.label}</b>
                <span>{sample.library}</span>
              </button>
            ))}
          </div>
          <div
            aria-labelledby={`syntax-${active}`}
            className={styles.stack}
            id="syntax-source"
            role="tabpanel"
          >
            {samples.map((sample, idx) => (
              <div key={sample.label} data-active={idx === active}>
                <Code label={`Source of ${sample.file}`}>{sample.source}</Code>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className={styles.heroCloth}>
        <div className={styles.cloth}>
          {layers.map((idx) => (
            <div key={samples[idx].label} className={styles.layer}>
              <Weave draft={samples[idx].draft} rows={ROWS} />
            </div>
          ))}
        </div>
        <div
          aria-labelledby={`syntax-${active}`}
          className={`${styles.label} ${styles.stack}`}
          id="syntax-result"
          role="tabpanel"
        >
          {samples.map((sample, idx) => (
            <div key={sample.label} data-active={idx === active}>
              <h2>{sample.file} after the build</h2>
              <Code label={`${sample.file} after the build`}>{sample.js}</Code>
              <h2>The stylesheet</h2>
              <Code label="The stylesheet">{`‹${sample.css}›`}</Code>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
