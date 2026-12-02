---
'@wyw-in-js/esbuild': patch
---

The esbuild plugin now transforms files through the host session of `@wyw-in-js/transform`, one session per build, closed when the build ends. In watch mode and with `rebuild()`, the CSS no longer stays stale after several edits of a dependency that a component imports through another module. Each rebuild starts with a cold transform cache and, with `parallel`, a new worker pool, so a rebuild without edits takes longer than before.
