---
'@wyw-in-js/transform': patch
---

Resolve values re-exported through `export *` statically. A name that exactly one star source exports explicitly no longer needs the build-time evaluator, and `eval.strategy: 'static'` no longer fails on it. A name that two star sources provide, `default`, and a name behind a star source that cannot be read statically (unresolved, ignored, or a CommonJS module) still go to the evaluator, as before. For such a value, `result.dependencies` lists the absolute path of every file of the chain and of every star source that was checked, so an edit of a neighbouring star source invalidates it.

A static resolution that failed is retried after an edit of a star source it checked or of a file of its export chain that could not be resolved, instead of being reused until the process restarts.

An import from a barrel whose `export *` chain reaches an ignored module deeper than the first level no longer fails the build with `… is ignored, its exports cannot be collected`; the import stays on its original path.
