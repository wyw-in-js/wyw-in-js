---
'@wyw-in-js/transform': patch
---

Fix the build error "Empty parenthesized expression" for a call of `memo`, `forwardRef` or a function named in `hocs` that stands after an operator, such as `flag && memo(Component)`. The build stopped when a file with such a call had to run at build time, for example the ES module of `mobx-react-lite`. Since 2.9.1 this also happened after React Fast Refresh, which dev servers apply, when a component in `observer` uses a hook. Such a call is replaced by a function without parentheses before the file runs, and that text was not valid after an operator. It is now in parentheses there, and a semicolon goes in front of a call that starts a statement, so that code without semicolons stays valid. Nothing else in the prepared code changes.
