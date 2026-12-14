---
'@wyw-in-js/transform': patch
---

`getStack` no longer loops forever when the parent chain of an entrypoint is cyclic (circular imports between evaluated files); it stops at the first repeated entrypoint instead of failing with `RangeError: Invalid array length` or exhausting memory.
