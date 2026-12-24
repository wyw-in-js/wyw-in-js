import { createStylisPreprocessor } from '../createStylisPreprocessor';

const preprocess = createStylisPreprocessor({ filename: '/src/file.js' });

// `{}` in a key and in its CSS stands for a block with one declaration.
const fill = (css: string) => css.replaceAll('{}', '{top:0;}');

const expectCss = (key: string, css: string) =>
  expect(preprocess('.foo', fill(key))).toBe(fill(css));

describe(':global() selectors', () => {
  describe('keeps the output of keys that already work', () => {
    it.each([
      [':global(.page-ready .panel){}', '.page-ready .panel {}'],
      [':global(.tab::before){}', '.tab::before {}'],
      [':global(){.chip{&:hover{}}}', '.chip:hover {}'],
      [':global(){.chip{&:dir(rtl){}}}', '.chip:dir(rtl) {}'],
      [':global(.g){}', '.g {}'],
      [':global([data-g]){}', '[data-g] {}'],
      ['& :global(.g){}', '.g .foo{}'],
      ['& :global(.a.b){}', '.a.b .foo{}'],
      ['& :global([data-g]){}', '[data-g] .foo{}'],
      [':global(){.g{.n{}}}', '.g .n {}'],
      [':global(){.a{}.b{}}', '.a {}.b {}'],
      ['& :global(){.a{}.b{}}', '.a .foo{}.b .foo{}'],
      [':global(){@media print{html{}}}', '@media print{html {}}'],
      ['.page & :global(.x){}', '.x .page .foo{}'],
      [':global(.a), :global(.b){}', '.a ,.b {}'],
      ['&:hover{:global(.chip){}}', '.chip {}'],
      ['& :global(.dark){:dir(rtl) &{}}', '.dark :dir(rtl) .foo{}'],
      ['&:dir(rtl){& :global(.dark){}}', '.dark .foo:dir(rtl){}'],
      [
        '&:dir(rtl){& :global(.dark), & :global(.b){}}',
        '.dark .foo:dir(rtl),.b .foo:dir(rtl){}',
      ],
      [
        '&:dir(rtl){& :global(.dark){@media print{}}}',
        '@media print{.dark .foo:dir(rtl){}}',
      ],
      [
        '&:dir(rtl){& :global(.dark), & :global(.b){@media print{}}}',
        '@media print{.dark .foo:dir(rtl),.b .foo:dir(rtl){}}',
      ],
      [
        '&:where(:dir(rtl)){& :global(.dark){}}',
        '.dark .foo:where(:dir(rtl)){}',
      ],
      [
        '&:where(:dir(rtl)){& :global(.dark), & :global(.b){}}',
        '.dark .foo:where(:dir(rtl)),.b .foo:where(:dir(rtl)){}',
      ],
      [
        '&:where(:dir(rtl)){& :global(.dark){@media print{}}}',
        '@media print{.dark .foo:where(:dir(rtl)){}}',
      ],
      [
        '&:where(:dir(rtl)){& :global(.dark), & :global(.b){@media print{}}}',
        '@media print{.dark .foo:where(:dir(rtl)),.b .foo:where(:dir(rtl)){}}',
      ],
      [':global(){.g{&:dir(rtl){}}}', '.g:dir(rtl) {}'],
      [':global(){.g:dir(rtl)::before{}}', '.g:dir(rtl)::before {}'],
      [':global() .a{& > *{}}', '.a>* {}'],
      [':global() .a{/* & */ &.b{}}', '.a.b {}'],
      [':global(){.a{/* & */ &.b{}}}', '.a.b {}'],
      [':global() .a{&:hover /* a & b */{}}', '.a:hover {}'],
      [':global() .a{.b{}}', '.a .b {}'],
      [':global() .a{&:dir(rtl){}}', '.a:dir(rtl) {}'],
      ["& :global(.a[title='&']){}", ".a[title='&'] .foo{}"],
      [":global() .a /* it's */{}", '.a {}'],
      [':global() .g &{}', '.g .foo {}'],
      [':global(){& .x{}}', '.x {}'],
      [':global(){& > .g{}}', '.g {}'],
      ['& :global(){.g{&:hover{}}}', '.g:hover .foo{}'],
      ['& :global(){.g{& .i{}}}', '.g .i .foo{}'],
      ['& :global(){.g{:dir(rtl) &{}}}', '.g :dir(rtl) .foo{}'],
      ['& :global(){.a, .b{}}', '.a .foo,.b .foo{}'],
      ['& :global() .g{}', '.g .foo{}'],
      ['& :global(.dark) &{}', '.dark .foo{}'],
      ['&:hover{&:focus{& :global(.dark){}}}', '.dark .foo:hover:focus{}'],
      ['.z, :global(.b){}', '.foo .z,.b {}'],
      [':global(.g[title=":global("]){}', '.g[title=":global("] {}'],
      ['@media print{:global(){html{}}}', '@media print{html {}}'],
      [':global(){@layer x{.g{&:hover{}}}}', '@layer x{.g:hover {}}'],
      ['.foo :global(.chip){}', '.chip {}'],
      ['.foo :global() body{}', 'body {}'],
      ['.foo:hover :global(.chip){}', '.chip {}'],
      [':global() ::before{}', '::before {}'],
      [':global(){&{.a{}}}', '.a {}'],
      [':global(){&{& .a{}}}', '.a {}'],
      [':global(){&, .x{.a{}}}', '.a ,.x .a {}'],
      ['& :global(){.dark &{.a{}}}', '.a .dark .foo{}'],
      [':global(){*, *:before{}}', '* ,*:before {}'],
      ['& :global(){.dark & .x{}}', '.x .dark .foo{}'],
      ['& :global(){.g{.p &{.q &{}}}}', '.g .q .p .foo{}'],
      ['& :global(.dark) &{:dir(rtl) &{}}', '.dark :dir(rtl) .foo{}'],
      ['& :global(.dark)&{}', '.dark .foo{}'],
      [
        '@media print{&:dir(rtl){& :global(.dark){}}}',
        '@media print{.dark .foo:dir(rtl){}}',
      ],
      [
        '&:dir(rtl){@media print{& :global(.dark), & :global(.b){}}}',
        '@media print{.dark .foo:dir(rtl),.b .foo:dir(rtl){}}',
      ],
      [':dir(rtl) &{& :global(.dark){}}', '.dark :dir(rtl) .foo{}'],
      ['&:dir(rtl) .i{& :global(.dark){}}', '.dark .foo:dir(rtl) .i{}'],
      [
        '&:dir(rtl), &:hover{& :global(.dark){}}',
        '.dark .foo:dir(rtl),.dark .foo:hover{}',
      ],
      ['&:dir(rtl){& :global(){.dark{}}}', '.dark .foo:dir(rtl){}'],
      [':global(){.g{&:where(:dir(rtl)){}}}', '.g:where(:dir(rtl)) {}'],
      [
        ':global(){.g:where(:dir(rtl)){&::before{}}}',
        '.g:where(:dir(rtl))::before {}',
      ],
      ['& :global([data-t="x,y"]){}', '[data-t="x,y"] .foo{}'],
      ['& :global(:is(.a, .b)){}', ':is(.a, .b) .foo{}'],
      [':global(.a){:global(){}}', '.a {}'],
      ['& :global(.dark){& :global(){}}', '.dark .foo{}'],
      ['& > :global(.x){}', '.x {}'],
      ['&:hover :global(.x){}', '.x {}'],
      ['.page :global(.chip){}', '.chip {}'],
      ['&.s:global(.on){}', '.on {}'],
      [':global(.a &){}', '.a & {}'],
      [':global(&.a){}', '&.a {}'],
      [':global(& .a){}', '& .a {}'],
      [':global(&){}', '& {}'],
      [':global(:is(.a, &)){}', ':is(.a, &) {}'],
      ['& :global(.a &){}', '.a & .foo{}'],
      ['& :global(){}', ' .foo{}'],
      ['& :global(){:dir(rtl) &{}}', ' :dir(rtl) .foo{}'],
    ])('%s', expectCss);
  });

  describe('prints the selectors in the brackets without comments and extra spaces', () => {
    it.each([
      [':global(.a, .b){}', '.a ,.b {}'],
      ['& :global(.a /* (b) */){}', '.a .foo{}'],
      ['& :global(.a /* ( */ .b /* ) */){}', '.a .b .foo{}'],
      ["& :global(.a /* ' */ .b /* ' */){}", '.a .b .foo{}'],
      [':global( .a ){}', '.a {}'],
      ['& :global( .a ){}', '.a .foo{}'],
      ['.foo :global(.a, .b){}', '.a ,.b {}'],
      ['.foo :global( .a ){}', '.a {}'],
      [':global(.a, .b){&{}}', '.a ,.b {}'],
      [':global( .a ){&{}}', '.a {}'],
      ['& :global(.a /* , */ .b){}', '.a .b .foo{}'],
      [':global(.a /* :global(.b) */){}', '.a {}'],
      [':global(.a, .b){:global(){}}', '.a ,.b {}'],
      [':global(.a, .b) :global(){}', '.a ,.b {}'],
      [':global( .a ){:global() :global(){}}', '.a {}'],
    ])('%s', expectCss);
  });

  it('leaves keys without :global( as stylis gives them', () => {
    const keys = [
      '&:hover{}',
      '.a{}',
      '.a &{}',
      '& + &{}',
      '& > .a{}',
      '> .a{}',
      '&.a, .b &, .c{}',
      '.a, .b{&:hover, .c{}}',
      '&:hover{&:focus{.a &{}}}',
      '&:is(.a, .b){}',
      '&:not(&.a){}',
      '&:where(:dir(rtl))::before{}',
      '&::before, &::after{}',
      '&:before{}',
      '*, *:before{}',
      '&::placeholder{}',
      '.a, .b{&::placeholder{}}',
      '&:read-only{}',
      '&[title="&,"]{}',
      '[title="a, b"] &{}',
      '.sm\\:a{&:hover{}}',
      '.\\31 0{& .b{}}',
      'top:0;&:hover{}bottom:0;',
      '/* :global(.x) */ &:focus{}',
      '@media print{}',
      '@media print{top:0;&:hover{}.a &{}}',
      '&:hover{@media print{@supports (gap:1px){&:focus{}}}}',
      '@layer x{.a{&:hover{}}}',
      '@container (min-width:1px){.a{}}',
      '@keyframes spin{from{}to{}}animation:spin 1s;',
      '@keyframes :global(spin){from{}}&:hover{animation-name: :global(spin);}',
      'animation::global(spin) 1s;',
    ];

    expect(keys.map((key) => preprocess('.foo', fill(key))))
      .toMatchInlineSnapshot(`
      [
        ".foo:hover{top:0;}",
        ".foo .a{top:0;}",
        ".a .foo{top:0;}",
        ".foo+.foo{top:0;}",
        ".foo>.a{top:0;}",
        ".foo >.a{top:0;}",
        ".foo.a,.b .foo,.foo .c{top:0;}",
        ".foo .a:hover,.foo .b:hover,.foo .a .c,.foo .b .c{top:0;}",
        ".a .foo:hover:focus{top:0;}",
        ".foo:is(.a, .b){top:0;}",
        ".foo:not(.foo.a){top:0;}",
        ".foo:where(:dir(rtl))::before{top:0;}",
        ".foo::before,.foo::after{top:0;}",
        ".foo:before{top:0;}",
        ".foo *,.foo *:before{top:0;}",
        ".foo::-webkit-input-placeholder{top:0;}.foo::-moz-placeholder{top:0;}.foo:-ms-input-placeholder{top:0;}.foo::placeholder{top:0;}",
        ".foo .a::-webkit-input-placeholder{top:0;}.foo .a::-moz-placeholder{top:0;}.foo .a:-ms-input-placeholder{top:0;}.foo .a::placeholder{top:0;}.foo .b::-webkit-input-placeholder{top:0;}.foo .b::-moz-placeholder{top:0;}.foo .b:-ms-input-placeholder{top:0;}.foo .b::placeholder{top:0;}",
        ".foo:-moz-read-only{top:0;}.foo:read-only{top:0;}",
        ".foo[title="&,"]{top:0;}",
        "[title="a, b"] .foo{top:0;}",
        ".foo .sm\\:a:hover{top:0;}",
        ".foo .\\31 0 .b{top:0;}",
        ".foo{top:0;bottom:0;}.foo:hover{top:0;}",
        ".foo:focus{top:0;}",
        "@media print{.foo{top:0;}}",
        "@media print{.foo{top:0;}.foo:hover{top:0;}.a .foo{top:0;}}",
        "@media print{@supports (gap:1px){.foo:hover:focus{top:0;}}}",
        "@layer x{.foo .a:hover{top:0;}}",
        "@container (min-width:1px){.foo .a{top:0;}}",
        ".foo{-webkit-animation:spin-foo 1s;animation:spin-foo 1s;}@-webkit-keyframes spin-foo{from{top:0;}to{top:0;}}@keyframes spin-foo{from{top:0;}to{top:0;}}",
        "@-webkit-keyframes spin{from{top:0;}}@keyframes spin{from{top:0;}}.foo:hover{-webkit-animation-name:spin;animation-name:spin;}",
        ".foo{-webkit-animation:spin 1s;animation:spin 1s;}",
      ]
    `);
  });

  describe('keeps the selectors of the issue', () => {
    it.each([
      [':global(.chip){&:hover{}}', '.chip:hover {}'],
      [':global(.chip){& .icon{}}', '.chip .icon {}'],
      [':global(.chip){&[data-state="open"]{}}', '.chip[data-state="open"] {}'],
      [':global(.tab)::before{}', '.tab::before {}'],
      [':global(.dark) &{}', '.dark .foo {}'],
      [':global(.page-ready) :global(.panel){}', '.page-ready .panel {}'],
      [':global(){.chip{:dir(rtl) &{}}}', ':dir(rtl) .chip {}'],
      [
        ':global(){.chip{[data-theme="dark"] &{}}}',
        '[data-theme="dark"] .chip {}',
      ],
    ])('%s', expectCss);
  });

  describe('keeps a condition in front of &', () => {
    it.each([
      [':global() .a{.b &{}}', '.b .a {}'],
      [':global() .a{:not(.b) &{}}', ':not(.b) .a {}'],
      [':global() .a{&:hover{.b &{}}}', '.b .a:hover {}'],
      [':global() .a{@media print{.b &{}}}', '@media print{.b .a {}}'],
      [':global() .a{.b{.c &{}}}', '.c .a .b {}'],
      [':global() .a, &:hover{.b &{}}', '.b .a ,.b .foo:hover{}'],
      [':global() .a{&:hover, .b &{}}', '.a:hover ,.b .a {}'],
      [':global() .a{/* x */ .b &{}}', '.b .a {}'],
      [':global() .a &{.b &{}}', '.b .a .foo {}'],
      [':global() .a{:dir(rtl) &{}}', ':dir(rtl) .a {}'],
      [':global() .a{& + &{}}', '.a+.a {}'],
      [':global() .a{& &{}}', '.a .a {}'],
      [':global() .a{&:not(&.b){}}', '.a:not(.a.b) {}'],
      [':global() .a{&:is(.b, &){}}', '.a:is(.b, .a) {}'],
      [
        ':global() .a{@media print{:dir(rtl)  &{}}}',
        '@media print{:dir(rtl) .a {}}',
      ],
    ])('%s', expectCss);
  });

  describe('keeps what follows or is nested under :global(<selector>)', () => {
    it.each([
      [':global(.a) .b{}', '.a .b {}'],
      [':global(.a){&.b{}}', '.a.b {}'],
      [':global(.a){> .b{}}', '.a >.b {}'],
      [':global(.a){.b{.c{&:hover{}}}}', '.a .b .c:hover {}'],
      [':global(.chip){:dir(rtl) &{}}', ':dir(rtl) .chip {}'],
      [':global(.a){&:hover{:dir(rtl) &{}}}', ':dir(rtl) .a:hover {}'],
      [':global(.a){& + &{}}', '.a+.a {}'],
      [':global(.a){&:is(:hover, :focus){}}', '.a:is(:hover, :focus) {}'],
      [':global(.a){&:hover, &:focus{}}', '.a:hover ,.a:focus {}'],
      [':global(.a){:is(.x, .y) &{}}', ':is(.x, .y) .a {}'],
      [':global(.a):hover &{}', '.a:hover .foo {}'],
      [':global(.dark) &:hover{}', '.dark .foo:hover {}'],
      [':global(.dark) &{&:hover{}}', '.dark .foo:hover {}'],
      [':global(.dark) &{:dir(rtl) &{}}', ':dir(rtl) .dark .foo {}'],
      [':global(.a) > :global(.b)::after{}', '.a>.b::after {}'],
      [':global(.a) & :global(.b){}', '.a .foo .b {}'],
      [':global(.a){:global(.b){}}', '.a .b {}'],
      [':global(.a){& :global(.b){}}', '.a .b {}'],
      [':global(.a){:global(){.b{}}}', '.a .b {}'],
      [':global( .a )::before{}', '.a::before {}'],
      [':global(.a){top:0;&:hover{}}', '.a {}.a:hover {}'],
      ['.foo :global(.a):hover{}', '.a:hover {}'],
      [':global(.dark) .foo{}', '.dark .foo {}'],
      [':global(.dark)&{}', '.dark.foo {}'],
      [':global(.a):not(&){}', '.a:not(.foo) {}'],
      [':global(.a){&:where(:dir(rtl)){}}', '.a:where(:dir(rtl)) {}'],
      [
        ':global(.a){&:where(:dir(rtl))::before{}}',
        '.a:where(:dir(rtl))::before {}',
      ],
      [':global(.a /* c */){&:hover{}}', '.a:hover {}'],
      [':global(.a /* c */)::before{}', '.a::before {}'],
      [':global(.a,){&:hover{}}', '.a:hover {}'],
      [':global(.a){&:global(.b){}}', '.b.a {}'],
      [':global(.a){&:global(body){}}', 'body.a {}'],
      [':global(.a){&::before{&:global(.on){}}}', '.on.a::before {}'],
    ])('%s', expectCss);
  });

  describe('keeps the styled element in & :global() and &:global()', () => {
    it.each([
      ['& :global(.dark){&:hover{}}', '.dark .foo:hover{}'],
      ['& :global(.dark){.icon{}}', '.dark .foo .icon{}'],
      ['& :global(.dark)::before{}', '.dark .foo::before{}'],
      ['& :global(.dark):hover{}', '.dark .foo:hover{}'],
      ['& :global(.dark) .icon{}', '.dark .foo .icon{}'],
      ['& :global(.dark){& + &{}}', '.dark .foo+.foo{}'],
      ['& :global(.dark){& :global(.b){}}', '.dark .b .foo{}'],
      ['& :global(.dark){:global(.b){}}', '.dark .b {}'],
      ['& :global(.a) :global(.b){}', '.a .foo .b{}'],
      ['&:global(.on){}', '.on.foo {}'],
      ['&:global([data-g]){}', '[data-g].foo {}'],
      ['&:global(body){}', 'body.foo {}'],
      ['&:global(.on)::before{}', '.on.foo::before {}'],
      ['&:global(.on){&:hover{}}', '.on.foo:hover {}'],
      ['&:global(.on){:dir(rtl) &{}}', ':dir(rtl) .on.foo {}'],
      ['&:hover{&:global(.on){}}', '.on.foo:hover {}'],
      ['&::before{&:global(.on){}}', '.on.foo::before {}'],
      ['& .i{&:global(.on){}}', '.foo .on.i {}'],
      ['& span{&:global(.on){}}', '.foo span.on {}'],
      ['.page &:global(.on){}', '.page .on.foo {}'],
      ['&:global(){.g{}}', '.g.foo {}'],
      ['&:global(){.g .h{}}', '.g .h.foo {}'],
      ['&:global(){.g{&:hover{}}}', '.g:hover.foo {}'],
      ['&:global(){.g::before{}}', '.g.foo::before {}'],
      ['&:global(){.g{:dir(rtl) &{}}}', ':dir(rtl) .g.foo {}'],
      ['& span{&:global(.x .y){}}', '.foo .x span.y {}'],
      ['& span{&:global(){.g .n{}}}', '.foo .g span.n {}'],
      ['& .\\31 0{&:global(.on){}}', '.foo .on.\\31 0 {}'],
      ['&:global(.a /* c */){}', '.a.foo {}'],
      ['&:global(.a::before){}', '.a.foo::before {}'],
      ['&:global(.a:before){}', '.a.foo:before {}'],
      ['&:global(){&::before{}}', '.foo::before {}'],
      ['& :global(.dark):not(&.x){}', '.dark .foo:not(.foo.x){}'],
      ['& :global(.dark):hover &{}', '.dark:hover .foo{}'],
      [
        '& :global(.dark):hover &{:dir(rtl) &{}}',
        '.dark:hover :dir(rtl) .foo{}',
      ],
      ['& :global(){.g{:is(.x, &) .i{}}}', ':is(.x, .g) .i .foo{}'],
      ['& :global(){&.b{:hover &{}}}', '.b :hover .foo{}'],
      ['& :global(.dark){:global(.a, .b){}}', '.dark .a ,.dark .b {}'],
      ['& :global(){:global(.a, .b)&{}}', ' .a.foo, .b.foo{}'],
    ])('%s', expectCss);
  });

  describe('resolves keys of a :global() block', () => {
    it.each([
      [':global(){.a{& + &{}}}', '.a+.a {}'],
      [':global(){.a, .b{:dir(rtl) &{}}}', ':dir(rtl) .a ,:dir(rtl) .b {}'],
      [':global(){.a{.b &, &:hover{}}}', '.b .a ,.a:hover {}'],
      [':global(){.g{:global(.x){}}}', '.g .x {}'],
      [':global(){:global(.x){}}', '.x {}'],
      [':global(){:global(> .x){}}', '.x {}'],
      [':global(){& :global(> .x){}}', '.x {}'],
      [':global(){:global(> .x) .y{}}', '.x .y {}'],
      ['& :global(){:global(> .x){}}', '.x .foo{}'],
      [':global(){:has(:global(> .x)) .y{}}', ':has(> .x) .y {}'],
      ['&:global(){.dark &{}}', '.dark .foo {}'],
      ['&:global(){.dark &{&:hover{}}}', '.dark :hover.foo {}'],
      [':global():root{}', ':root {}'],
      [':global().g{}', '.g {}'],
      [':global(){.dark & .x{}}', '.dark .x {}'],
      [':global(){&::selection{}}', '::selection {}'],
      [':global(){&:hover, .x{}}', '.x {}'],
      [':global(){[data-theme="dark"] &{.a{}}}', '[data-theme="dark"] .a {}'],
      [':global(){.dark &{& .a{}}}', '.dark .a {}'],
      [':global(){.dark &{:dir(rtl) &{.a{}}}}', ':dir(rtl) .dark .a {}'],
      [':global(){.dark &, .g{.a{}}}', '.dark .a ,.g .a {}'],
      [':global(){&.dark{.a{}}}', '.dark .a {}'],
      ['&:global(){&{.a{}}}', '.a.foo {}'],
      ['&:global(){.dark &{.a{}}}', '.dark .a.foo {}'],
      [':global(){@media print{.dark &{.a{}}}}', '@media print{.dark .a {}}'],
      ['.z, :global(){}', '.foo .z{}'],
      [':global(){:global(){.a{}}}', '.a {}'],
      [':global(){&:before{}}', ':before {}'],
      [':global():before{}', ':before {}'],
      [':global(){.dark &::before{}}', '.dark ::before {}'],
      [':global(){&::before{:dir(rtl) &{}}}', ':dir(rtl) ::before {}'],
    ])('%s', expectCss);
  });

  describe('resolves each item of a selector list', () => {
    it.each([
      ['& :global(.a, .b){}', '.a .foo,.b .foo{}'],
      [':global(.b), & :global(.a){}', '.b ,.a .foo{}'],
      ['& :global(.a), :global(.b){}', '.a .foo,.b {}'],
      [':global(.a, .b){&:hover{}}', '.a:hover ,.b:hover {}'],
      [':global(.a, .b)::before{}', '.a::before ,.b::before {}'],
      [':global(.a, .b){:dir(rtl) &{}}', ':dir(rtl) .a ,:dir(rtl) .b {}'],
      [':global(.a) :global(.b, .c){}', '.a .b ,.a .c {}'],
      ['&:global(.a, .b){}', '.a.foo ,.b.foo {}'],
      ['.z, :global(.b){&:hover{}}', '.foo .z:hover,.b:hover {}'],
      ['&, :global(.b){.i{}}', '.foo .i,.b .i {}'],
      ['& :global(.a /* , */ .b){&:hover{}}', '.a .b .foo:hover{}'],
    ])('%s', expectCss);
  });

  describe('reads a list that starts with an empty item', () => {
    it.each([
      [', :global(.a){}', '.a {}'],
      [', &:global(.a){}', '.a.foo {}'],
      ['&:hover{, & :global(.dark){}}', '.dark .foo:hover{}'],
      [', .b, :global(.c) &{}', '.foo .b,.c .foo {}'],
      ['/* c */, :global(.a){}', '.a {}'],
      [',, :global(.a){}', '.foo,.a {}'],
      [', :global(.a){&:hover{}}', '.a:hover {}'],
      ['.a, .b{, :global(.c) &{}}', '.c .foo .a ,.c .foo .b {}'],
      ['.a{@media print{, :global(.b) &{}}}', '@media print{.b .foo .a {}}'],
      ['@MEDIA print{, .a, :global(.b){}}', '@MEDIA print{.a,.b {}}'],
    ])('%s', expectCss);
  });

  describe('resolves through at-rules', () => {
    it.each([
      ['@media print{:global(.a){&:hover{}}}', '@media print{.a:hover {}}'],
      [
        '@media print{& :global(.dark){&:hover{}}}',
        '@media print{.dark .foo:hover{}}',
      ],
      [
        ':global(.a){@media print{top:0;&:hover{}}}',
        '@media print{.a {}.a:hover {}}',
      ],
      [
        ':global(.a){@media print{:dir(rtl) &{}}}',
        '@media print{:dir(rtl) .a {}}',
      ],
      [
        ':global(.a){@supports (gap:1px){&:hover{}}}',
        '@supports (gap:1px){.a:hover {}}',
      ],
      [
        ':global(.a){@container (min-width:1px){.b{}}}',
        '@container (min-width:1px){.a .b {}}',
      ],
      [':global(.a){@layer x{&:hover{}}}', '@layer x{.a:hover {}}'],
      [
        ':global(.a){@media print{@supports (gap:1px){&:hover{}}}}',
        '@media print{@supports (gap:1px){.a:hover {}}}',
      ],
      [
        ':global(){@media print{.g{:dir(rtl) &{}}}}',
        '@media print{:dir(rtl) .g {}}',
      ],
    ])('%s', expectCss);
  });

  describe('unwraps :global() inside other brackets and leaves strings alone', () => {
    it.each([
      ['&:not(:global(.dark)){}', '.foo:not(.dark){}'],
      [':is(:global(.a), .b) &{}', ':is(.a, .b) .foo{}'],
      ['&:hover, &:not(:global(.dark)){}', '.foo:hover,.foo:not(.dark){}'],
      ['&:not(:global(.a, .b)){}', '.foo:not(.a, .b){}'],
      [':global(.a){&:not(:global(.b)){}}', '.a:not(.b) {}'],
      [':global(.a :global(.b)){}', '.a .b {}'],
      ['&[title=":global(x)"]{}', '.foo[title=":global(x)"]{}'],
      ['[title=":global(x)"] &{}', '[title=":global(x)"] .foo{}'],
      [
        ':global(.g[title=":global("]){&:hover{}}',
        '.g[title=":global("]:hover {}',
      ],
      [':global(.g){&[title="a, & b"]{}}', '.g[title="a, & b"] {}'],
      [':global(.sm\\:a){&:hover{}}', '.sm\\:a:hover {}'],
      [':not(:global(.a)) & :global(.b){}', '.b :not(.a) .foo{}'],
      [':global(.a):is(:hover, :global(.b)){}', '.a:is(:hover, .b) {}'],
      ['&:has(> :global(.a)){}', '.foo:has(> .a){}'],
      ['&:where(:global(.dark) *){}', '.foo:where(.dark *){}'],
      [
        ':is(:global(.a), [title="x & y"]) &{}',
        ':is(.a, [title="x & y"]) .foo{}',
      ],
    ])('%s', expectCss);
  });

  describe('keeps two words apart that only a comment separates', () => {
    it.each([
      [':global(:nth-child(2n/**/of .a)){}', ':nth-child(2n/**/of .a) {}'],
      [
        ':global(:nth-child(even/**/of :global(.a, .b))){}',
        ':nth-child(even/**/of .a, .b) {}',
      ],
      [
        ':global(:nth-child(even/* a *//* b */of :global(), .a)){}',
        ':nth-child(even/**/of .a) {}',
      ],
      [':global([t=x/* c */i]){}', '[t=x/**/i] {}'],
      [':global(::part(a/* */b)){}', '::part(a/**/b) {}'],
      [':global(.a/* c */.b /* d */ .c){}', '.a.b .c {}'],
      [':global(:nth-child(2n /* c */of .a)){}', ':nth-child(2n of .a) {}'],
    ])('%s', expectCss);
  });

  describe('reads an escaped & as a character', () => {
    it.each([
      [':global(.a):not(.b\\&1){}', '.a:not(.b\\&1) {}'],
      [':global(.a):not(.b\\&c){}', '.a:not(.b\\&c) {}'],
      [':global(.a):is(.b\\&c,){}', '.a:is(.b\\&c,) {}'],
      ['& :global(.\\[\\&_p\\]\\:mt-4){}', '.\\[\\&_p\\]\\:mt-4 .foo{}'],
    ])('%s', expectCss);
  });

  describe('prefixes the resolved selector', () => {
    it.each([
      [
        ':global(.tab)::placeholder{}',
        '.tab::-webkit-input-placeholder {}.tab::-moz-placeholder {}.tab:-ms-input-placeholder {}.tab::placeholder {}',
      ],
      [':global(.f){&:read-only{}}', '.f:-moz-read-only {}.f:read-only {}'],
      [
        ':global(){&::placeholder{}}',
        '::-webkit-input-placeholder {}::-moz-placeholder {}:-ms-input-placeholder {}::placeholder {}',
      ],
    ])('%s', expectCss);
  });

  describe('prints a pseudo-element with the colons it was written with', () => {
    it.each([
      [':global(){&::before{}}', '::before {}'],
      [':global()::after{}', '::after {}'],
      [':global(){&::before, &::after{}}', '::before ,::after {}'],
      [':global(){*, &::before{}}', '* ,::before {}'],
      [':global(){&::first-letter{}}', '::first-letter {}'],
      [':global()::after{&:hover{}}', '::after:hover {}'],
      [':global(){&{&::before{}}}', '::before {}'],
      [':global(){@media print{&::before{}}}', '@media print{::before {}}'],
      ['& :global(){&::before{}}', '::before .foo{}'],
    ])('%s', expectCss);
  });

  describe('prints no rule for a key that names no element', () => {
    it.each([
      [':global(){&:hover{}}', ''],
      [':global(){:global(.a) &{}}', ''],
      [':global(){}', ''],
      [':global(){:dir(rtl) &{}}', ''],
      [':global(){&.dark{}}', ''],
      [':global(){&{}}', ''],
      [':global() :global(){}', ''],
      [':global(){@media print{&:hover{}}}', ''],
      [':global(.a) > :global(){}', ''],
      ['& :global(.a) > :global(){}', ''],
      ['&:not(:global()){}', ''],
      ['&:not(:global()){.b{}}', ''],
      [':global(){:not(&){.b{}}}', ''],
      [':global(){& > :global(){}}', ''],
      ['&:hover, &:is(:global()){}', '.foo:hover{}'],
      ['&:has(> :global()){}', ''],
      [':global(:global()){}', ''],
      [':global(:global( ), :global()){}', ''],
      [':global(,){}', ''],
      ['&:not(:global(:global())){}', ''],
      ['&:not(:global(,)){}', ''],
      [':nth-child(1 of :global()){}', ''],
      ['&:nth-last-child(-n + 3 of :global()){}', ''],
      ['&:not(:nth-child(1 of :global())){}', ''],
      [':is(:global())&:global(.a){}', ''],
      [':global(){&:hover, .x{}}', '.x {}'],
      [':global(){&:hover{top:0;.x{left:0;}}}', ':hover .x {left:0;}'],
      [':global(.a) > :global(){top:0;.b{left:0;}}', '.a>.b {left:0;}'],
    ])('%s', (key, css) => {
      expectCss(key, css);
      expect(preprocess('.foo', fill(key))).not.toMatch(/(^|[{};])\s*\{/);
    });
  });

  describe('prints no empty selector in an at-rule that has no rule around it', () => {
    // Stylis takes only the lower-case names of the conditional at-rules for
    // those that keep the rule around them
    it.each([
      ['@MEDIA print{&:global(){}}', ''],
      ['@MEDIA print{& :global(){}}', ''],
      ['@page{&:global(){}}', ''],
      ['&{&:global(){@MEDIA print{&:global(){}}}}', ''],
      ['@MEDIA print{&:global(), :global(.a){}}', '@MEDIA print{.a {}}'],
      ['@MEDIA print{&:global(){&{}}}', ''],
      ['@MEDIA print{&:global(){.a{}}}', '@MEDIA print{.a {}}'],
      ['@MEDIA print{& :global(){.a{}}}', '@MEDIA print{.a  {}}'],
      ['@MEDIA print{.a > &:global(){}}', ''],
      ['@MEDIA print{.a &:global(){}}', '@MEDIA print{.a {}}'],
      ['@MEDIA print{.a & :global(.b){}}', '@MEDIA print{.b .a {}}'],
      ['@MEDIA print{& :global(.b){.a &{}}}', '@MEDIA print{.b .a {}}'],
      [
        '@MEDIA print{:global(.a) + &:global() ~ .b{}}',
        '@MEDIA print{.a+.b {}}',
      ],
      ['@MEDIA print{.a &:global(.b){}}', '@MEDIA print{.b.a {}}'],
      ['@MEDIA print{&:not(:global(.a)){}}', '@MEDIA print{:not(.a) {}}'],
    ])('%s', expectCss);
  });

  describe('prints the styled element in a block that has it', () => {
    it.each([
      ['&:global(){}', '.foo {}'],
      ['& :global(){&:hover{}}', ':hover .foo{}'],
      ['& :global(){:is(&, .x) .i{}}', ':is(.x) .i .foo{}'],
      [':global(){.dark & :global(){}}', ' .dark .foo{}'],
      ['.a &:global(){}', '.a .foo {}'],
      ['.a{&:global(){}}', '.foo .a {}'],
      ['& :global(){&.a{}}', '.a .foo{}'],
      ['&:global(){&:hover{}}', ':hover.foo {}'],
      ['&:global(){.a &{> :global(){}}}', '.a .foo {}'],
    ])('%s', expectCss);
  });

  describe('keeps the space of .a & in every key nested below it', () => {
    it.each([
      ['&:global(){.dark &{.app > &{}}}', '.app>.dark .foo {}'],
      ['&:global(){.dark &{.app + &{}}}', '.app+.dark .foo {}'],
      ['&:global(){.dark &{.app ~ &{}}}', '.app~.dark .foo {}'],
      ['&:global(){.dark &{.app&{}}}', '.app.dark .foo {}'],
      ['&:global(){.dark &{:is(.app) > &{}}}', ':is(.app)>.dark .foo {}'],
      [
        '&:global(){.dark &{.app > &, .x &{}}}',
        '.app>.dark .foo ,.x .dark .foo {}',
      ],
      ['&:global(){.dark &{.app > &{&{}}}}', '.app>.dark .foo {}'],
      ['&:global(){.dark &{.app > &{&:hover{}}}}', '.app>.dark :hover.foo {}'],
      ['&:global(){.dark &{.app > &{.b > &{}}}}', '.b>.app>.dark .foo {}'],
      ['&:global(){.dark &{.app &{.b > &{}}}}', '.b>.app .dark .foo {}'],
      // The neighbours: a space, a text behind &, another end of the enclosing
      // key, and the other blocks
      ['&:global(){.dark &{.app &{}}}', '.app .dark .foo {}'],
      ['&:global(){.dark &{&.app{}}}', '.dark .app.foo {}'],
      ['&:global(){.dark &{& > .app{}}}', '.dark .app.foo {}'],
      ['&:global(){.dark &{.app > &{.b{}}}}', '.app>.dark .b.foo {}'],
      ['&:global(){.app > &{}}', '.app>.foo {}'],
      ['&:global(){.dark > &{.app > &{}}}', '.app>.dark>.foo {}'],
      ['&:global(){& .dark{.app > &{}}}', '.app>.dark.foo {}'],
      ['&:global(){.dark&{.app > &{}}}', '.app>.dark.foo {}'],
      ['& :global(){.dark &{.app > &{}}}', ' .app>.dark .foo{}'],
      [':global(){.dark &{.app > &{.b{}}}}', '.app>.dark .b {}'],
      ['& :global(.a){.dark &{.app > &{}}}', '.a .app>.dark .foo{}'],
      ['&:global(.on){.dark &{.app > &{}}}', '.app>.dark .on.foo {}'],
      [':global(.a) &{.dark &{.app > &{}}}', '.app>.dark .a .foo {}'],
    ])('%s', expectCss);
  });

  describe('reads a form feed as a space', () => {
    it.each([
      ['&:global(){.dark\f&{}}', '.dark .foo {}'],
      ['&:global(){.dark\f&{.app > &{}}}', '.app>.dark .foo {}'],
      ['&:global(){.dark &{.app\f&{}}}', '.app .dark .foo {}'],
      ['& :global(.dark\f.app){}', '.dark .app .foo{}'],
      ['&\f:global(.dark){}', '.dark .foo{}'],
      [':global(.dark)\f&{}', '.dark .foo {}'],
      ['&:global(){.dark\f>\f&{}}', '.dark > .foo {}'],
    ])('%j', expectCss);
  });

  describe('keeps a combinator behind an & that has text in front of it', () => {
    it.each([
      [':global(){.dark& .icon{}}', '.dark .icon {}'],
      [':global(){.dark& > .icon{}}', '.dark>.icon {}'],
      [':global(){.dark& + .icon{}}', '.dark+.icon {}'],
      [':global(){:is(.dark)& .icon{}}', ':is(.dark) .icon {}'],
      [':global(){:not(.dark& .icon){}}', ':not(.dark .icon) {}'],
      ['&:global(){.dark& .icon{}}', '.dark .icon.foo {}'],
      ['&:global(){.dark& > &{}}', '.dark>.foo {}'],
      ['&:global(){.dark& &{}}', '.dark .foo {}'],
      ['& :global(){&.dark& .icon{}}', '.dark .icon .foo{}'],
      // Nothing stands in front of it
      [':global(){& > .icon{}}', '.icon {}'],
      [':global(){.dark > & > .icon{}}', '.dark>.icon {}'],
      [':global(){.dark &{.app& > .icon{}}}', '.app.dark .icon {}'],
    ])('%s', expectCss);
  });

  describe('keeps the combinator between the brackets and & apart from &', () => {
    it.each([
      ['& :global(.dark) > &{}', '.dark> .foo{}'],
      ['& :global(.dark) > &{& + &{}}', '.dark> .foo+.foo{}'],
      ['& :global(.dark) > &{&:not(&.x){}}', '.dark> .foo:not(.foo.x){}'],
      ['& :global(.dark) + &{:dir(rtl) &{}}', '.dark+ :dir(rtl) .foo{}'],
      ['& :global(.dark) ~ &{:global(.b){}}', '.dark~ .b {}'],
      ['& :global(.dark):hover > .b &{& + &{}}', '.dark:hover>.b .foo+.foo{}'],
    ])('%s', expectCss);
  });

  describe('does not depend on the declarations of the enclosing rule', () => {
    it.each([
      // The styled element that `:global(<selector>)` drops comes back
      [':global(.a){& :global(){}}', '.a .foo{}'],
      [':global( .a ){& :global(){}}', '.a .foo{}'],
      [':global(.a /* c */){& :global(){}}', '.a .foo{}'],
      [':global(.a){&:global(){}}', '.a.foo {}'],
      [':global(.a, .b){& :global(){}}', '.a .foo,.b .foo{}'],
      [':global(.a){& :global(){.b{}}}', '.a .b .foo{}'],
      [':global(.a){.b{& :global(){}}}', '.a .b .foo{}'],
      ['.page :global(.a){& :global(){}}', '.a .foo .page{}'],
      ['& > :global(.a){& :global(){}}', '.a .foo{}'],
      ['&:hover :global(.a){& :global(){}}', '.a .foo:hover{}'],
      [':global(){.a{& :global(){}}}', '.a .foo{}'],
      ['& :global(.p){:global(.a){& :global(){}}}', '.p .a .foo{}'],
      ['& :global(.p){:global(){& :global(){}}}', '.p .foo{}'],
      ['& :global(.p) > :global(){:global(){& :global(){}}}', ''],
      [':global(){.dark &{& :global(){}}}', '.dark .foo{}'],
      // It is in the selector already
      [':global(.a) &{& :global(){}}', '.a .foo {}'],
      ['&:global(.a){& :global(){}}', '.a.foo {}'],
      ['& :global(.a){& :global(){}}', '.a .foo{}'],
      ['& :global(.a){&:global(){}}', '.a .foo{}'],
      ['& :global(.a){:global(){}}', '.a .foo{}'],
      ['& :global(.a){&:hover{:global(){}}}', '.a .foo:hover{}'],
      ['& :global(.a){:global(){.b{}}}', '.a .foo .b{}'],
      [':global(.a){:global(){}}', '.a {}'],
      // The text in front of & is a condition on the element
      [':global(.dark){:dir(rtl) &:global(){}}', '.dark :dir(rtl) .foo{}'],
      ['.page :global(.a){&:global(){}}', '.a.foo {}'],
      // Below a global selector & is that selector
      [':global(.a){& :global(.b){}}', '.a .b {}'],
      [':global(.a){&:global(.b){}}', '.b.a {}'],
      // The same when the styled element is a part of it
      ['&:global(.on){& :global(.dark){}}', '.on.foo .dark {}'],
      [':global(.x) &{& :global(.dark){}}', '.x .foo .dark {}'],
      ['&:global(.on){:global(.dark) &{}}', '.dark .on.foo {}'],
    ])('%s', (key, css) => {
      expectCss(key, css);

      const nested = key.indexOf('{') + 1;
      const enclosing = preprocess('.foo', `${key.slice(0, nested)}left:0;}`);
      expect(
        preprocess(
          '.foo',
          fill(`${key.slice(0, nested)}left:0;${key.slice(nested)}`)
        )
      ).toBe(enclosing + fill(css));
    });
  });

  describe('takes out :global() without joining the text around it', () => {
    it.each([
      [':global(.a){:global():hover{}}', '.a :hover {}'],
      [':global(.a){:global().b{}}', '.a .b {}'],
      [':global(.a){& :global().b{}}', '.a .b {}'],
      [':global(.a){& :global() .b{}}', '.a .b {}'],
      [':global(.a){&:global().b{}}', '.a.b {}'],
      [':global(.a){.x:global() .b{}}', '.a .x .b {}'],
      [':global(){.a{:global()::before{}}}', '.a ::before {}'],
      [':global(){&:global()::before{}}', '::before {}'],
      [':global(){& :global().b{}}', '.b {}'],
      ['& :global(.a){& :global().b{}}', '.a .foo .b{}'],
      [':global(){.dark & :global(){.a{}}}', '.a .dark .foo{}'],
    ])('%s', expectCss);
  });

  describe('merges every &:global(<selector>) of a key', () => {
    it.each([
      [':global(.dark) &:global(body){}', '.dark body.foo {}'],
      [':global(.dark) &:global(.on)::before{}', '.dark .on.foo::before {}'],
      [':global(.a){:global(.x) &:global(body){}}', '.x body.a {}'],
      [':global(.dark) &:global(.b, .c){}', '.dark .b.foo ,.dark .c.foo {}'],
      [':is(&:global(body), .x) .i{}', ':is(body.foo, .x) .i{}'],
    ])('%s', expectCss);
  });

  describe('takes :global() out of a key below & :global(<selector>)', () => {
    it.each([
      ['& :global(.dark){:dir(rtl) &:global(){}}', '.dark :dir(rtl) .foo{}'],
      ['& :global(.dark){:dir(rtl) & :global(){}}', '.dark :dir(rtl) .foo{}'],
      ['& :global(.dark){:global(){:dir(rtl) &{}}}', '.dark :dir(rtl) .foo{}'],
      ['& :global(.dark){&:global(){:dir(rtl) &{}}}', '.dark :dir(rtl) .foo{}'],
      [
        '& :global(.dark){& :global(){:dir(rtl) &{}}}',
        '.dark :dir(rtl) .foo{}',
      ],
      ['& :global(.dark){:global(){&:hover{}}}', '.dark .foo:hover{}'],
      ['& :global(.dark){& :global(){&:hover{}}}', '.dark .foo:hover{}'],
      ['& :global(.dark){&:global(){&::before{}}}', '.dark .foo::before{}'],
      ['& :global(.dark){.p :global(){}}', '.dark .foo .p{}'],
      ['& :global(.dark){& .c :global(){}}', '.dark .foo .c{}'],
      ['& :global(.dark){.p :global(){.b{}}}', '.dark .foo .p .b{}'],
      ['& :global(.dark){.x&:global(){}}', '.dark .x.foo{}'],
      ['& :global(.dark){:global(){> &{}}}', '.dark >.foo{}'],
      ['& :global(.a){.b &{&:global(){&{}}}}', '.a .b .foo{}'],
      ['& :global(.a){.b &{&:global(){.d &{}}}}', '.a .d .b .foo{}'],
    ])('%s', expectCss);
  });

  describe('keeps the styled element after a condition below a global selector', () => {
    it.each([
      [':global(.dark){:dir(rtl) & :global(){}}', '.dark :dir(rtl) .foo{}'],
      [':global(.dark){:dir(rtl) &:global(){}}', '.dark :dir(rtl) .foo{}'],
      [
        ':global(.dark){:dir(rtl) &:global(){&:hover{}}}',
        '.dark:hover :dir(rtl) .foo{}',
      ],
      [':global(.a){.x&:global(){}}', '.x.a.foo {}'],
      [':global(.a){&&:global(){}}', '.a.a.foo {}'],
      [':global(.a){&:global()&:global(){}}', '.a.a.foo {}'],
      [':global(.a){> &:global(){}}', '.a >.foo{}'],
      ['.page :global(.a){&:global(){}}', '.a.foo {}'],
      ['.page :global(.a){:dir(rtl) &:global(){}}', '.a :dir(rtl) .foo{}'],
      ['&:hover :global(.a){&:global(){}}', '.a.foo {}'],
      [
        ':global(.a, .b){:dir(rtl) & :global(){}}',
        '.a :dir(rtl) .foo,.b :dir(rtl) .foo{}',
      ],
      [':global(){&:global(){}}', '.foo {}'],
      [':global(){.dark &{&:global(){}}}', '.dark .foo {}'],
      ['& :global(){& &{}}', ' .foo{}'],
    ])('%s', expectCss);
  });

  describe('trims what is joined inside other brackets', () => {
    it.each([
      ['&:is(&:global( .on )){}', '.foo:is(.on.foo){}'],
      ['&:not(:global(.a ).w){}', '.foo:not(.a.w){}'],
      [':global(:global(.a ).w){}', '.a.w {}'],
      [':global(:global( .a /* c */ ):hover){}', '.a:hover {}'],
    ])('%s', expectCss);
  });

  describe('leaves out only the parts that :global() leaves empty', () => {
    it.each([
      ['&:not(:global() .dark){}', '.foo:not(.dark){}'],
      ['&:not(&:global()){}', '.foo:not(.foo){}'],
      ['&:hover, &:is(.a, :global()){}', '.foo:hover,.foo:is(.a){}'],
      ['&:not(:global(.a, :global())){}', '.foo:not(.a){}'],
      [
        '&:nth-child(2n + 1 of :global(), .a){}',
        '.foo:nth-child(2n + 1 of .a){}',
      ],
      [
        '&:nth-child(even of :global(.a), &){}',
        '.foo:nth-child(even of .a, .foo){}',
      ],
      [':global(.a, :global()){}', '.a {}'],
      [':global(:global(), .a){}', '.a {}'],
      [':global(.a,){}', '.a {}'],
      [':global(.a):global(:global()){}', '.a {}'],
      [':global(.a){:global(:global()){}}', '.a {}'],
      [':global(:global()) .a{}', '.a {}'],
      ['& :global(:global()){.a{}}', '.a .foo{}'],
    ])('%s', expectCss);
  });

  describe('puts the enclosing selector in front of a leading combinator', () => {
    it.each([
      [':global(.a){> &{}}', '.a>.a {}'],
      [':global(.a){+ &{}}', '.a+.a {}'],
      [':global(.a){> &{&:hover{}}}', '.a>.a:hover {}'],
      [':global(.a){> :not(&){}}', '.a>:not(.a) {}'],
      [':global() &{~ &{}}', '.foo~.foo {}'],
      // Nothing stands in front of it in a block
      [':global(){> & .icon{}}', '.icon {}'],
      [':global(){> .g{}}', '.g {}'],
      [':global(){> &{.icon{}}}', '.icon {}'],
      ['& :global(.p){:global(.a){> &{}}}', '.p .a>.a {}'],
      ['.a{> &:global(.b){}}', '.foo .a>.foo .b.a {}'],
      ['&:not(:global(.a)){> &{}}', '.foo:not(.a)>.foo:not(.a){}'],
      ['> & :global(.a){}', '.a >.foo{}'],
      ['> & :global(.a){& + &{}}', '.a >.foo+.foo{}'],
      ['> & :global(.a) + &{}', '.a+ .foo>.foo{}'],
      ['> &{& :global(.b) > &{}}', '.b> .foo{}'],
      ['> &{.a& :global(.b) > &{}}', '.b> .a>.foo{}'],
      ['> &{.a & :global(.b) > &{}}', '.b> .a >.foo{}'],
      ['> & :global(.a):not(&){}', '.a >.foo:not(.foo){}'],
      ['& :global(.a){> &{& + &{}}}', '.a >.foo+.foo{}'],
      ['& :global(.a) + &{~ &{}}', '.a+ .foo~.foo{}'],
      ['> & :global(){.a{}}', '.a >.foo{}'],
      ['& :global(){.a{> &{}}}', '.a >.foo{}'],
      ['~ & > :global(.a){& :global(){}}', '.a ~.foo{}'],
      ['> & :global(){}', ' .foo{}'],
      // The same in the brackets
      [':global(> .a){}', '.a {}'],
      [':global(> .a){:global()&{}}', '.a {}'],
      ['& :global(> .a){}', '.a .foo{}'],
      ['&:global(> .a){}', '.a.foo {}'],
      [':global(.a){&:global(+ .b){}}', '.b.a {}'],
      ['& :global(.a){:global(> .b){}}', '.a > .b {}'],
      ['&:has(:global(> .a)){}', '.foo:has(> .a){}'],
      [':global(.a){:global(~ .b) &{}}', '.a~ .b .a {}'],
      [':global(.a){:global(.b, > .c) &{}}', '.b .a ,.a> .c .a {}'],
      [':global(.a){:global(.b, + .c)&{}}', '.b.a ,.a+ .c.a {}'],
      ['& :global(.a) + &{:global(+ .b){}}', '.a+ .b {}'],
      [':global(){:not(& :global(+ .a)) .b{}}', ':not(.a) .b {}'],
      [':global(){:not(& > .a){}}', ':not(.a) {}'],
      [':global(){:not(.b, & + .a){}}', ':not(.b, .a) {}'],
      [':global(){:global(.c):not(& ~ .a){}}', '.c:not(.a) {}'],
      ['&:global(){:is(& > .a){}}', ':is(.a).foo {}'],
      ['& :global(){:has(& > .a){}}', ':has(.a) .foo{}'],
    ])('%s', expectCss);
  });

  describe('applies a list inside other brackets to every part', () => {
    it.each([
      [':not(&:global(.a, .b)){}', ':not(.a.foo, .b.foo){}'],
      [':nth-child(1 of :global(.a, .b)){}', '.foo :nth-child(1 of .a, .b){}'],
      [
        ':global(.a){&:nth-last-child(odd of .b, :global(.c, .d)){}}',
        '.a:nth-last-child(odd of .b, .c, .d) {}',
      ],
      ['&:not(:global(.a, .b):hover){}', '.foo:not(.a:hover, .b:hover){}'],
      [':global(:global(.a, .b):hover, .c){}', '.a:hover ,.b:hover ,.c {}'],
    ])('%s', expectCss);
  });

  describe('keeps a type selector at the start of its compound', () => {
    it.each([
      ['*{&:global(body){}}', '.foo body {}'],
      ['*{&:global(body.x){}}', '.foo body.x {}'],
      ['span{&:global(*){}}', '.foo span {}'],
      ['*{&:global(*.x){}}', '.foo *.x {}'],
      [':global(span){[title]&{}}', 'span[title] {}'],
      [':global(.a){&*{}}', '.a {}'],
      ['& :global(){*&{:global(.a)&{}}}', ' *.a.foo{}'],
      ['& :global(){i:global()&{[t]&{}}}', ' i[t].foo{}'],
      [':global(*){&&{}}', '* {}'],
      [':global(svg|a){&:global(svg|a){}}', 'svg|a {}'],
      [':global(*){*&{}}', '* {}'],
      [':global(*){&:global()&{}}', '* {}'],
      [':global(body){&&{}}', 'body {}'],
      [':global(body){:global(*)&{}}', 'body {}'],
      [':global(*){:global(body)&{}}', 'body {}'],
      [':global(i)[t]{&&{}}', 'i[t][t] {}'],
      [':global(i){& > &&{}}', 'i>i {}'],
      [':global(i){:not(i:is(:global(.a))&){}}', ':not(i:is(.a)) {}'],
    ])('%s', expectCss);
  });

  describe('prints a selector that is invalid as written', () => {
    it.each([
      [':global(.tab::before){.icon{}}', '.tab::before .icon {}'],
      [':global(.a){:global(::before)&{}}', '::before.a {}'],
      [':global(body){i&{}}', 'ibody {}'],
      [':global(body){&:global(html){}}', 'bodyhtml {}'],
      [':global(.a) > > .b{}', '.a>>.b {}'],
      [':global(.a){&:not(> .b){}}', '.a:not(> .b) {}'],
      [':global(.a){&:is(> .b){}}', '.a:is(> .b) {}'],
      [':global(.a):not([t=&]){}', '.a:not([t=&]) {}'],
      [':global(svg|a){&:global(svg|b){}}', 'svg|asvg|b {}'],
      [':global(.a):not(){}', '.a:not() {}'],
      [':global(.a){&:is(){}}', '.a:is() {}'],
    ])('%s', expectCss);
  });

  it('resolves the copies that the prefixer makes of a list in an at-rule', () => {
    expectCss(
      '@media print{:global(.tab), .x{&::placeholder{}}}',
      [
        '@media print{.tab::-webkit-input-placeholder {}}',
        '@media print{.tab::-moz-placeholder {}}',
        '@media print{.tab:-ms-input-placeholder {}}',
        '@media print{.tab::placeholder {}}',
        '@media print{.foo .x::-webkit-input-placeholder{}}',
        '@media print{.foo .x::-moz-placeholder{}}',
        '@media print{.foo .x:-ms-input-placeholder{}}',
        '@media print{.foo .x::placeholder{}}',
      ].join('')
    );
  });

  it('resolves rules between declarations at every level', () => {
    expectCss(
      ':global(.a){top:0;@media print{top:0;@supports (gap:1px){top:0;&:hover{}}}}',
      '.a {}@media print{.a {}@supports (gap:1px){.a {}.a:hover {}}}'
    );
  });

  it('prints nothing for a part that Stylis cuts out of a comment', () => {
    expectCss(':global(.a /* ) */, .b){}', '.a ,.b {}');
    expectCss(':global(.a /* ) */, .b){&{}}', '.a ,.b {}');
    expectCss(
      ':global(.a /* ) */, .b){&:hover{.c{}}}',
      '.a:hover .c ,.b:hover .c {}'
    );
  });

  it('resolves lists on three levels in order', () => {
    expectCss(
      ':global(.a), :global(.b, .c){& .d, :dir(rtl) &{}}',
      '.a .d ,.b .d ,.c .d ,:dir(rtl) .a ,:dir(rtl) .b ,:dir(rtl) .c {}'
    );
  });

  it('resolves keys around kept comments', () => {
    const preprocessWithComments = createStylisPreprocessor({
      filename: '/src/file.js',
      keepComments: true,
    });

    expect(
      preprocessWithComments(
        '.foo',
        ':global(.a){/* :global(.z) */&:hover{/* note */}}'
      )
    ).toBe('.a {/* :global(.z) */}.a:hover {/* note */}');
  });

  it('keeps :global() in animation names next to :global() selectors', () => {
    expectCss(
      ':global(.a){@keyframes :global(spin){from{}}&:hover{animation-name: :global(spin);}}',
      '@-webkit-keyframes spin{from{}}@keyframes spin{from{}}.a:hover {-webkit-animation-name:spin;animation-name:spin;}'
    );
  });
});
