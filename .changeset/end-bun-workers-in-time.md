---
'@wyw-in-js/transform': patch
---

Fix builds with worker threads (the `parallel` option, or `--workers` of the CLI) under Bun 1.3.5. `vite build` failed with "Unexpected early exit", the CLI exited with code 0 and printed no error when a style failed, and other builds ended two seconds late.
