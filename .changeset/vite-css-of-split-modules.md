---
'@wyw-in-js/vite': patch
---

Keep the styles of every module that a route splitter cuts out of one file (`route.tsx?tsr-split=component`, `route.tsx?route-chunk=main`). All of them wrote one CSS module, and only one of them stayed: the styles of the others were missing from the build and from the dev server, and a part could come back with the code of another one. Each part now has a CSS module and a metadata sidecar of its own. The names for files without a query do not change. The style block of a component file no longer removes the metadata sidecar of its script block.
