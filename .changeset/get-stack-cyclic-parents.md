---
'@wyw-in-js/transform': patch
---

Builds no longer hang, run out of memory or fail with `RangeError: Invalid array length` when files evaluated at build time import each other in a cycle, for example with `importOverrides` configured.
