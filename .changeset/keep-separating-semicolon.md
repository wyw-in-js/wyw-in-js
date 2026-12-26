---
'@wyw-in-js/transform': patch
---

Keep two statements apart when the one between them is removed. In code without semicolons, the `;` in front of a line such as `;[1, 2].forEach(…)` was removed together with an unused constant above it. JavaScript then read that line as a continuation of the statement before it, and the module threw an error or got a wrong value. The same happened in modules that are evaluated at build time.
