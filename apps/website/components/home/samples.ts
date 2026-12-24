import type { DraftName } from '../weave/drafts';

/**
 * Code on the home page has two colours: one for JavaScript and one for CSS.
 * CSS inside a sample is wrapped in ‹ and ›.
 *
 * The results are the real output of `@wyw-in-js/transform` 2.8.1 with
 * `@linaria/core` 8.5.1, `@linaria/react` 8.5.1, `dx-styles` 1.7.1 and the `box`
 * processor below. Only whitespace, quotes of object keys and `#__PURE__`
 * comments were changed.
 */
export type Sample = {
  css: string;
  draft: DraftName;
  file: string;
  js: string;
  label: string;
  library: string;
  source: string;
};

export const samples: Sample[] = [
  {
    label: 'css``',
    library: 'Linaria',
    file: 'button.js',
    draft: 'chevron',
    source: `import { css } from '@linaria/core';
import { brand, space } from './tokens';

export const button = css\`‹
  padding: ›\${space(2)} \${space(4)}‹;
  background: ›\${brand}‹;

  &:hover {
    outline: 2px solid ›\${brand}‹;
  }
›\`;`,
    js: `export const button = "b1q5sowi";`,
    css: `.b1q5sowi {
  padding: 8px 16px;
  background: #663399;
}
.b1q5sowi:hover {
  outline: 2px solid #663399;
}`,
  },
  {
    label: 'styled``',
    library: 'Linaria',
    file: 'Button.jsx',
    draft: 'herringbone',
    source: `import { styled } from '@linaria/react';
import { brand, space } from './tokens';

export const Button = styled.button\`‹
  padding: ›\${space(2)} \${space(4)}‹;
  background: ›\${brand}‹;
  opacity: ›\${(props) => (props.busy ? 0.5 : 1)}‹;
›\`;`,
    js: `import { styled } from '@linaria/react';
const _exp4 = () => ((props) => (props.busy ? 0.5 : 1));
export const Button = styled('button')({
  name: "Button",
  class: "by4s0ot",
  propsAsIs: false,
  vars: { "by4s0ot-0": [_exp4()] }
});`,
    css: `.by4s0ot {
  padding: 8px 16px;
  background: #663399;
  opacity: var(--by4s0ot-0);
}`,
  },
  {
    label: 'recipe()',
    library: 'dx-styles',
    file: 'button.ts',
    draft: 'diamond',
    source: `import { recipe } from 'dx-styles';
import { brand, space } from './tokens';

export const button = recipe({
  base: { ‹background›: brand },
  variants: {
    size: {
      sm: { ‹padding›: space(2) },
      lg: { ‹padding›: space(4) },
    },
  },
});`,
    js: `import { createRuntimeRecipe } from "dx-styles/runtime";
export const button = createRuntimeRecipe({
  baseClassName: "bokbsoz__base",
  compoundVariants: [], defaultVariants: {},
  variantOrder: ["size"],
  variants: { size: {
    sm: "bokbsoz__size-sm", lg: "bokbsoz__size-lg"
  } }
});`,
    css: `.bokbsoz__base { background: #663399; }
.bokbsoz__size-sm { padding: 8px; }
.bokbsoz__size-lg { padding: 16px; }`,
  },
  {
    label: 'box()',
    library: 'your own',
    file: 'button.js',
    draft: 'satin',
    source: `import { box } from 'my-css';
import { brand, space } from './tokens';

export const button = box({
  ‹p›: space(4),
  ‹bg›: brand,
});`,
    js: `export const button = "b4ivhar";`,
    css: `.b4ivhar {
  padding: 16px;
  background: #663399;
}`,
  },
];

export type Stage = {
  code: string;
  shade: number;
  text: string;
  title: string;
};

export const stages: Stage[] = [
  {
    title: 'It finds your tags',
    text: 'WyW follows the imports of a file. A tag that belongs to a processor is handed to that processor, everything else is left alone.',
    shade: 7,
    code: samples[0].source,
  },
  {
    title: 'It keeps only what the styles need',
    text: 'The expressions move into one export and the rest of the module is shaken off. React, the DOM and your components are not part of this.',
    shade: 5,
    code: `import { brand, space } from "./tokens";
const _exp = () => space(2);
const _exp2 = () => space(4);
const _exp3 = () => brand;
const _exp4 = () => brand;
export const __wywPreval = {
  _exp, _exp2, _exp3, _exp4
};`,
  },
  {
    title: 'It gets the values',
    text: 'Values that can be read from the source are read. The others are run in a separate Node.js process, with their imports, loops and function calls.',
    shade: 3,
    code: `_exp   ‹8px›
_exp2  ‹16px›
_exp3  ‹#663399›
_exp4  ‹#663399›`,
  },
  {
    title: 'It writes the stylesheet',
    text: 'The processor turns the values into rules and leaves a class name where the tag was. The bundler takes the CSS from there like any other file.',
    shade: 1,
    code: `export const button = "b1q5sowi";

‹.b1q5sowi {
  padding: 8px 16px;
  background: #663399;
}
.b1q5sowi:hover {
  outline: 2px solid #663399;
}›`,
  },
];

export type ProcessorPart = {
  code: string;
  text: string;
  title: string;
};

/** Joined, the parts are the complete processor behind the `box()` sample. */
export const processorParts: ProcessorPart[] = [
  {
    title: 'Pick the calls you accept',
    text: 'A template, a call, a chain of members: any other use is a build error with your message.',
    code: `import { BaseProcessor, validateParams } from '@wyw-in-js/processor-utils';

const names = { p: '‹padding›', bg: '‹background›' };

export default class BoxProcessor extends BaseProcessor {
  constructor(params, ...args) {
    validateParams(params, ['callee', 'call'], 'Use box({ … })');
    super([params[0]], ...args);`,
  },
  {
    title: 'Ask for values',
    text: 'Name an expression as a dependency and WyW comes back with its value.',
    code: `    this.styles = params[1][1];
    this.dependencies.push(this.styles);
  }

  build(values) {
    const styles = values.get(this.styles.ex.name);`,
  },
  {
    title: 'Write the CSS',
    text: 'Tokens, shorthands, variants, one class per declaration: how values become rules is up to you.',
    code: `    const cssText = Object.entries(styles)
      .map(([key, value]) => \`‹›\${names[key]}‹: ›\${value}‹;›\`)
      .join('\\n');

    this.artifacts.push(['css', [{
      [this.asSelector]: {
        className: this.className,
        cssText,
        displayName: this.displayName,
        start: this.location?.start,
      },
    }, []]]);
  }`,
  },
  {
    title: 'Choose what stays in the code',
    text: 'Here it is one string. It can also be a component, an object or a call into a small runtime of yours.',
    code: `
  get asSelector() {
    return \`.\${this.className}\`;
  }

  get value() {
    return this.astService.stringLiteral(this.className);
  }

  doEvaltimeReplacement() {
    this.replacer(this.value, false);
  }

  doRuntimeReplacement() {
    this.replacer(this.value, false);
  }
}`,
  },
];

export const libraries: {
  draft: DraftName;
  href: string;
  name: string;
  text: string;
}[] = [
  {
    name: 'Linaria',
    href: 'https://linaria.dev',
    draft: 'chevron',
    text: 'The css and styled tags as template literals. WyW was the engine of Linaria before it became a project of its own.',
  },
  {
    name: 'dx-styles',
    href: 'https://dx-styles.dev',
    draft: 'diamond',
    text: 'Recipes, slot recipes, token contracts and themes for design systems, written in TypeScript.',
  },
  {
    name: 'Pigment CSS',
    href: 'https://github.com/mui/pigment-css',
    draft: 'herringbone',
    text: 'Zero-runtime CSS-in-JS from the MUI team, with styled, css and sx. In alpha.',
  },
];

export const bundlers: { href: string; name: string; pkg: string }[] = [
  { name: 'Vite', href: '/bundlers/vite', pkg: '@wyw-in-js/vite' },
  {
    name: 'webpack',
    href: '/bundlers/webpack',
    pkg: '@wyw-in-js/webpack-loader',
  },
  { name: 'Next.js', href: '/bundlers/nextjs', pkg: '@wyw-in-js/nextjs' },
  {
    name: 'Rspack',
    href: '/bundlers/rspack',
    pkg: '@wyw-in-js/webpack-loader',
  },
  { name: 'Rollup', href: '/bundlers/rollup', pkg: '@wyw-in-js/rollup' },
  { name: 'esbuild', href: '/bundlers/esbuild', pkg: '@wyw-in-js/esbuild' },
  { name: 'Bun', href: '/bundlers/bun', pkg: '@wyw-in-js/bun' },
  {
    name: 'Parcel',
    href: '/bundlers/parcel',
    pkg: '@wyw-in-js/parcel-transformer',
  },
  { name: 'Svelte', href: '/bundlers/svelte', pkg: '@wyw-in-js/rollup' },
  { name: 'No bundler', href: '/cli', pkg: '@wyw-in-js/cli' },
];
