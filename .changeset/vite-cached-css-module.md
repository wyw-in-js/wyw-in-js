---
'@wyw-in-js/vite': patch
---

Resolve the generated `<module>.wyw-in-js.css` import of a module that a transform cache serves without running the plugin's transform, as vitest 5 does on a rerun. The stylesheet is produced by transforming the module it is named after, instead of failing with "Cannot find module".
