---
'@wyw-in-js/transform': patch
---

Keep loading the CSS of a class that is used in a style when the style is evaluated at build time. For example, with `import { box, double } from './box'` and `const width = double(2)`, the style `` css`.${box} { width: ${width}px; }` `` lost `import './box'`, so the CSS of `./box` could be missing without an error. The same is fixed for a class that reaches the style through a function or an array, and with `eval.strategy: 'execute'` also through a constant or an object. The order of the kept imports can change: they stand in the order in which the styles read the classes.
