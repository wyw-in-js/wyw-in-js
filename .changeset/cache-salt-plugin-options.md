---
'@wyw-in-js/transform': patch
---

The cache key salt now includes `tagResolver`, `babelOptions` and `rules`: changing one of them between `transform()` calls on a shared cache resets the cache, as other option changes already do. Functions in these options are compared by their source text, so equal options created anew give the same key.
