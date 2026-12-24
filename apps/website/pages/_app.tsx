import '../styles/site.css';

import type { AppProps } from 'next/app';
import localFont from 'next/font/local';
import { useRouter } from 'next/router';
import React from 'react';

const display = localFont({
  declarations: [{ prop: 'font-stretch', value: '50% 150%' }],
  src: '../fonts/anybody-latin.woff2',
  variable: '--font-display',
  weight: '100 900',
});

const text = localFont({
  src: '../fonts/instrument-sans-latin.woff2',
  variable: '--font-text',
  weight: '400 700',
});

const code = localFont({
  adjustFontFallback: false,
  fallback: ['ui-monospace', 'Menlo', 'monospace'],
  src: '../fonts/jetbrains-mono-latin.woff2',
  variable: '--font-code',
  weight: '100 800',
});

export default function App({ Component, pageProps }: AppProps) {
  const isHome = useRouter().pathname === '/';

  return (
    <div
      className={`wyw-site ${display.variable} ${text.variable} ${code.variable}`}
      data-page={isHome ? 'home' : 'docs'}
    >
      <Component {...pageProps} />
    </div>
  );
}
