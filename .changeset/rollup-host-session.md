---
'@wyw-in-js/rollup': patch
---

The Rollup plugin now transforms files through the host session of `@wyw-in-js/transform`, one session per Rollup build graph, instead of calling `transform()` with a cache and resolver keys of its own. The output code, the CSS modules and the watched files stay the same. Processor diagnostics and the warnings of the transform, those of a failed transform included, go through `this.warn`, so `--failAfterWarnings` and an `onwarn` handler that throws see them and can fail the build.
