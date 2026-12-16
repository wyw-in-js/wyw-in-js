---
'@wyw-in-js/transform': patch
---

`getStack` now stops when an entrypoint repeats in the parent chain. A cyclic parent chain (for example a circular import evaluated with `importOverrides`) no longer loops forever and no longer crashes the build with `RangeError: Invalid array length`.
