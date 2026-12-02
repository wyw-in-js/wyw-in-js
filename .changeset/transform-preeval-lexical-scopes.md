---
'@wyw-in-js/transform': patch
---

Bind local names by the scopes of JavaScript and TypeScript when removing browser code before evaluation and when folding `require` specifiers. A catch parameter, a `for` head, a `switch` case, a class `static` block, a `var` hoisted out of a block, an enum and its members, a namespace and `import x = require()` now declare names where the language declares them. A local named `window` or `document` in one of these places is evaluated as the local value instead of being replaced, and it no longer hides a read of the global elsewhere in the file. A function declared in a block is bound in that block only, as in an ES module, so `require(p)` next to it folds an outer constant `p`.

TypeScript enum bodies, namespace bodies and `export =` are runtime code now. A browser global read there is replaced with `undefined`, the shaker keeps the declarations they refer to, and a template inside a namespace reads the bindings of the namespace.

A build that read a browser global at build time only because a local declaration leaked out of its scope now fails: for example, `for (const window of items) {}` used to hide a later top-level `window.innerWidth`, which is now replaced with `undefined` like any other read of the global.
