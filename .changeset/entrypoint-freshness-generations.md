---
'@wyw-in-js/transform': patch
---

A transform cache that lives across rebuilds (webpack and Rspack watch, a long-lived host session, a shared `TransformCacheCollection`) now applies every edit of a runtime value that a styled module reads through another module, also the second and later edits in a row; before, the CSS stayed one edit behind. A new module that imports a cached module gets the latest edit of that module's dependencies, a repeated transform after such an edit takes the results from the cache instead of recomputing the chain, and loader code from `loadDependencyCode` that follows a disk edit no longer makes the next transform prepare and evaluate the importing module again.
