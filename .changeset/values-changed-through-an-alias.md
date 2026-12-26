---
'@wyw-in-js/transform': patch
---

Notice that a file changes its exported object through another name: `export const o = { a: 5 }; const q = o; q.a = 7;`. A style in another file got the declared value `5`. The same holds for an element of a list or an object, a destructured member that is changed by an assignment, `Object.assign` or a function of the same file, a `for…of` loop, a block, an alias inside a called function, and a function of the same file that changes its parameter. The default `eval.strategy` "hybrid" now evaluates such a value. "static" keeps the declared value and warns once per place.
