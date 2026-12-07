---
'@wyw-in-js/transform': patch
---

Treat `import type X from '…'` and `import type * as X from '…'` as type-only when collecting the dependencies of a template. Such a declaration no longer creates an import binding, so a template that reads a local value of the same name declared above it, as in `const Theme = { color: 'blue' }` followed later by `import type Theme from './theme'`, gets the local value instead of the value exported by the imported module.
