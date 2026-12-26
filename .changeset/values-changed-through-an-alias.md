---
'@wyw-in-js/transform': patch
---

Warn when a style uses the declared value of an imported object, and the file that declares the object may change it later: `export const o = { a: 5 }; const q = o; q.a = 7;`. With the `hybrid` (default) and `static` strategies such a style gets `5`, while the program computes `7`. The same holds for a `let` variable that is assigned in a block or a loop. wyw-in-js 3.0 will use the final value, so with `hybrid` the CSS of such a style can change, or its build can stop, and `static` will stop the build.

The generated CSS and code are the same as before. The warning names the object and, where it is known, one line that may change it; after you repair that line, the next build can name another one. It is printed once, or once per worker with `parallel`, and only when a style uses the declared value.

To remove the warning, give the object its final value where it is declared. If the line is a call that only reads the object, pass it a copy in that call: `log({ ...o })`.
