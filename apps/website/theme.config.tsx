import Link from 'next/link';
import { useRouter } from 'next/router';
import type { DocsThemeConfig } from 'nextra-theme-docs';
import { Navbar } from 'nextra-theme-docs';
import type { ComponentProps } from 'react';
import React from 'react';

import { Logo } from './components/brand/Logo';
import { Weave } from './components/weave/Weave';

const SITE = 'https://wyw-in-js.dev';
const DESCRIPTION =
  'A toolkit for building zero-runtime CSS-in-JS libraries: you decide what the syntax looks like, WyW-in-JS runs it at build time and writes the stylesheet.';

const links = [
  ['/introduction', 'Docs'],
  ['/how-to/custom-tagged-template', 'Write a processor'],
  ['/bundlers', 'Bundlers'],
];

function NavLinks() {
  const { pathname } = useRouter();

  return (
    <div className="wyw-links">
      {links.map(([href, title]) => (
        <Link
          key={href}
          aria-current={pathname === href ? 'page' : undefined}
          href={href}
        >
          {title}
        </Link>
      ))}
    </div>
  );
}

function SiteNavbar(props: ComponentProps<typeof Navbar>) {
  const { pathname } = useRouter();

  return (
    <>
      <Navbar {...props} />
      {pathname !== '/' && (
        <div className="wyw-selvedge">
          <Weave cell={5} draft="chevron" shade={4} />
        </div>
      )}
    </>
  );
}

const config: DocsThemeConfig = {
  docsRepositoryBase:
    'https://github.com/wyw-in-js/wyw-in-js/tree/main/apps/website',
  footer: {
    component: null,
  },
  head: (
    <>
      <meta content="width=device-width, initial-scale=1" name="viewport" />
      <meta content="#f7df1e" name="theme-color" />
      <link href="/favicon.svg" rel="icon" type="image/svg+xml" />
    </>
  ),
  logo: <Logo />,
  navbar: {
    component: SiteNavbar,
    extraContent: <NavLinks />,
  },
  primaryHue: { dark: 53, light: 270 },
  primarySaturation: { dark: 93, light: 50 },
  project: {
    link: 'https://github.com/wyw-in-js/wyw-in-js',
  },
  sidebar: {
    defaultMenuCollapseLevel: 1,
  },
  useNextSeoProps() {
    const { pathname } = useRouter();
    const isHome = pathname === '/';

    return {
      description: DESCRIPTION,
      openGraph: {
        images: [{ height: 630, url: `${SITE}/og.png`, width: 1200 }],
        siteName: 'WyW-in-JS',
        type: 'website',
        url: `${SITE}${isHome ? '' : pathname}`,
      },
      titleTemplate: isHome
        ? 'WyW-in-JS – build your own zero-runtime CSS-in-JS'
        : '%s – WyW-in-JS',
      twitter: { cardType: 'summary_large_image' },
    };
  },
};

export default config;
