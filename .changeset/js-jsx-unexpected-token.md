---
'@wyw-in-js/transform': patch
---

Read a `.js` file as JSX when the plain JavaScript grammar rejects it with an error that does not name JSX, such as `Unexpected token` for JSX returned by a `list.map()` callback inside `{}`. The build failed on such a file.
