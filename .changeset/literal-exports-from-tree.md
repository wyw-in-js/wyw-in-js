---
'@wyw-in-js/transform': patch
---

Styles that import constants from a file that exports many of them separately are processed faster when the constants are plain strings or numbers: `export const gap = 8`. This gives back part of the time that 2.9.1 added to styles that are evaluated at build time. The generated code and CSS are the same as before.
