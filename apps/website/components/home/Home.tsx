import Link from 'next/link';
import React from 'react';

import { Mark } from '../brand/Logo';
import { Weave } from '../weave/Weave';

import { CareLabel } from './CareLabel';
import { Code } from './Code';
import { Hero } from './Hero';
import styles from './home.module.css';
import { bundlers, libraries, processorParts, stages } from './samples';

export function Home() {
  return (
    <div className={styles.home}>
      <Hero />

      <section className={styles.stages}>
        <h2>What a build does with one file</h2>
        <ol>
          {stages.map((stage) => (
            <li key={stage.title}>
              <div className={styles.strip}>
                <Weave draft="chevron" shade={stage.shade} />
              </div>
              <div className={styles.stageText}>
                <h3>{stage.title}</h3>
                <p>{stage.text}</p>
              </div>
              <Code label={stage.title}>{stage.code}</Code>
            </li>
          ))}
        </ol>
        <p className={styles.more}>
          <Link href="/how-it-works">Read how each action works</Link>
        </p>
      </section>

      <section className={styles.processor} id="processor">
        <header>
          <h2>Your own syntax is one class</h2>
          <p>
            This is all of the code behind <code>box()</code> from the top of
            the page. Put the class in a package, name it in{' '}
            <code>package.json</code>, and every bundler below can compile it.
          </p>
        </header>
        <ol>
          {processorParts.map((part) => (
            <li key={part.title}>
              <div>
                <h3>{part.title}</h3>
                <p>{part.text}</p>
              </div>
              <Code label={part.title}>{part.code}</Code>
            </li>
          ))}
          <li>
            <div>
              <h3>Register the tag</h3>
              <p>
                One field in the <code>package.json</code> of your library tells
                WyW which import is a processor.
              </p>
            </div>
            <Code label="package.json">
              {`{
  "name": "my-css",
  "wyw-in-js": {
    "tags": { "box": "./box.js" }
  }
}`}
            </Code>
          </li>
        </ol>
        <p className={styles.more}>
          <Link href="/how-to/custom-tagged-template">
            Read the guide to processors
          </Link>
        </p>
      </section>

      <section className={styles.libraries}>
        <h2>Libraries made with it</h2>
        <ul>
          {libraries.map((library) => (
            <li key={library.name}>
              <a href={library.href}>
                <div className={styles.swatch}>
                  <Weave cell={14} draft={library.draft} shade={4} />
                </div>
                <h3>{library.name}</h3>
                <p>{library.text}</p>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.bundlers}>
        <h2>It runs in the bundler you have</h2>
        <ul>
          {bundlers.map((bundler) => (
            <li key={bundler.name}>
              <Link href={bundler.href}>
                <b>{bundler.name}</b>
                <span>{bundler.pkg}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <footer className={styles.footer}>
        <div className={styles.cloth}>
          <div className={styles.layer}>
            <Weave draft="herringbone" rows={34} />
          </div>
        </div>
        <CareLabel />
        <nav aria-label="Footer">
          <Mark className={styles.footerMark} />
          <ul>
            <li>
              <Link href="/introduction">Introduction</Link>
            </li>
            <li>
              <Link href="/configuration">Configuration</Link>
            </li>
            <li>
              <Link href="/troubleshooting">Troubleshooting</Link>
            </li>
            <li>
              <Link href="/stability">Stability</Link>
            </li>
          </ul>
          <ul>
            <li>
              <Link href="/migration/v2">Migration to v2</Link>
            </li>
            <li>
              <Link href="/changelog">Changelog</Link>
            </li>
            <li>
              <Link href="/debug/log-analyzer">Log analyzer</Link>
            </li>
            <li>
              <a href="https://github.com/wyw-in-js/wyw-in-js">GitHub</a>
            </li>
          </ul>
        </nav>
      </footer>
    </div>
  );
}
