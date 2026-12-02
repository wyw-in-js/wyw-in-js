---
'@wyw-in-js/transform': minor
---

The `onWarning` callback of the experimental host session now gets the context of the call a warning belongs to as its second argument. The warnings of a call that rejects are no longer lost: they reach `onWarning` in order, with the context of that call, before the call rejects with its error. A warning that arrives after its call has settled gets the context of the newest call in flight or of the last settled one.

An exception thrown by `onWarning` is ignored, so a rejected call keeps its own error and its later warnings still reach `onWarning`.
