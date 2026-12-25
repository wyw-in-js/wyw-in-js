---
'@wyw-in-js/transform': patch
---

Build a JavaScript module that exports a name itself and also has an `export *` from a barrel that brings the same name. The own export hides the other one, as the language specifies. The build could fail with `Duplicated export`. The same error is gone for two `export *` whose barrels bring the same name.
