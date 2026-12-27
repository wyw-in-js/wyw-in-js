---
'@wyw-in-js/vite': patch
---

Keep `'use client'` and other directives at the top of the chunks of a `preserveModules` build. In ES module output the import of the extracted CSS was written above them, so React no longer saw a client component there. The import now follows the directives, as the `require()` of CommonJS output already did. In both formats, comments around a directive and a missing semicolon after it no longer matter.
