---
'@wyw-in-js/transform': patch
---

Keep the parts of a selector with `:global()` that the CSS preprocessor dropped. In a rule for `.component`:

- `:global(.chip) { &:hover {} }` gave `.chip`, now `.chip:hover`;
- `:global(.dark) & {}` gave `.dark`, now `.dark .component`;
- `&:global(.on) {}` gave `.on`, now `.on.component`.

What to look for:

- Most changed rules get narrower and more specific. If a page relied on the wider rule, write that selector: `:global(.dark) {}`.
- Some rules that had no effect now apply, such as those with `:global(<selector>)` only inside other brackets: `&:not(:global(.dark)) {}` printed nothing, now `.component:not(.dark)`.
- Some rules reach other elements. Below `:global(.a)` or `&:global(.on)`, `&` is that selector: `:global(.a) { top: 0; & :global(.b) {} }` gave `.a .component`, now `.a .b`, also outside the component. `&:global(.on) { & :global(.dark) {} }` gave `.on`, now `.on.component .dark`: a `.dark` element inside the component. For the component inside `.dark`, write `:global(.dark) &` in that block.
- Some invalid selectors used to pass, because the invalid part was dropped. Lightning CSS refuses them now, and Vite 8 minifies CSS with it by default, so its production build fails: `:global(.tab::before) { .icon {} }` gave `.tab::before`, now `.tab::before .icon`. A valid key with `:global(` below `> &` fails the same way, because stylis prints it with a leading combinator.

Text before the first `:global(…)` outside other brackets, in a selector and those around it, is still dropped, unless it ends with `&`: `&:hover :global(.tooltip) {}` gives `.tooltip` for the whole page; `&:hover .tooltip {}` keeps the condition.

The version of `@wyw-in-js/transform` counts, not that of a bundler adapter such as `@wyw-in-js/vite`.
