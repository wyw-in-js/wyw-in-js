---
'@wyw-in-js/transform': patch
---

Warn when a style does not get the real value of `process.env.NODE_ENV`. With the `hybrid` (default) and `static` strategies, `process.env.NODE_ENV === 'production' ? 'red' : 'blue'` gives `blue` in a production build, unless the bundler has already put the value into the code. The reason is that a comparison, `typeof` and the left side of `??`, `||` and `&&` count every `process.env` variable as not set. wyw-in-js 3.0 will read the real `NODE_ENV` there, as `execute` does today, so the CSS of such a style can change, or its build can stop.

The generated CSS and code are the same as before. The warning names the file, the expression and, where it is known, the line. It is printed once for each place, or once per worker with `parallel`, and only when the real value gives another result there.

To get the real value now, write a comparison with `String(process.env.NODE_ENV)` for `hybrid`, or set `eval.strategy` to `execute`. In `${process.env.NODE_ENV !== 'production' && '…'}` also write `? '…' : ''` instead of `&& '…'`: with the real value it gives `false`, and that stops a production build.
