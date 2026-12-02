---
'@wyw-in-js/transform': patch
---

`TransformCacheCollection.invalidateForFile(id)` now also evicts the cached entries of every `?query` and `#hash` variant of the same file. Each variant still has its own `consumeInvalidation` cursor.
