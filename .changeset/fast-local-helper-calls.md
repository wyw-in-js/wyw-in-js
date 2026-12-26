---
'@wyw-in-js/transform': patch
---

Fix builds that became about three times longer with every further call of a local helper with a constant, such as `rem(gutter)`, in one file. Ten such calls took seconds, and twenty did not finish.
