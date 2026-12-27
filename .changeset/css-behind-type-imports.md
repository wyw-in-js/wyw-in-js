---
'@wyw-in-js/transform': patch
---

Keep loading the CSS of a file when a class from it is used in styles only and the same import also names a type: `import { box, type Props } from './box'`. The import was left with the type, so it disappeared together with the types, and the styles of `./box` were lost without an error. This affected bundlers that give TypeScript source to WyW-in-JS, such as webpack, Rspack and Next.js. The same is fixed for a type without the `type` keyword, for a class that is otherwise used only in `typeof box`, and for a file that has another variable with the name of the class.
