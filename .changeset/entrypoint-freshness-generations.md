---
'@wyw-in-js/transform': patch
---

A transform cache that lives across rebuilds (webpack and Rspack watch, a long-lived host session, a shared `TransformCacheCollection`) now applies consecutive edits of a runtime value two imports away from a styled module rebuilt after each edit; before, its CSS stayed one edit behind from the second edit. A new module that imports a cached module gets the latest edit of that module's dependencies, a repeated transform after such an edit takes the results from the cache instead of recomputing the chain, and loader code from `loadDependencyCode` that follows a disk edit no longer makes the next transform prepare and evaluate the importing module again.
