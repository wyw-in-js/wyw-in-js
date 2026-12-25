---
'@wyw-in-js/transform': patch
---

Fix the build error "Expected a semicolon or an implicit semicolon after a statement" for a `styled` call that is the body of an arrow function or starts a statement, such as ``const make = () => styled(Button)`…` ``. Code that stands before such a call after a comma, as in ``(log(), styled(Button)`…`)``, is no longer removed.
