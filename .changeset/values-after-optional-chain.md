---
'@wyw-in-js/transform': patch
---

Fix wrong CSS after an optional chain in a style. `` css`color: ${theme?.color}; margin: ${gap};` `` gave `margin` the value of `color`, without an error, and moved the values of every later style in the file. A template literal without values in a TypeScript file and self-closing JSX did the same, as a value of a style or as the argument of `styled()`. The values after one of the three, in that style and in the later styles of the file, change to what the source says; a `styled` component can also get a lost style function back.
