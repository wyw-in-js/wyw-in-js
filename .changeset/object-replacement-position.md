---
'@wyw-in-js/transform': patch
---

Fix the build error "Expected a semicolon or an implicit semicolon after a statement" for a `styled` call that is the body of an arrow function or starts a statement, such as ``const make = () => styled(Button)`…` ``.
