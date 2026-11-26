---
'@wyw-in-js/transform': patch
---

The second argument of `TransformCacheCollection.checkFreshness` is now optional. Without it the cache checks the file of the request id without its `?query` and `#hash`; a path passed as the second argument is still the one that is checked.
