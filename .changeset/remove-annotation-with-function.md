---
'@wyw-in-js/transform': patch
---

Remove a `/* @__NO_SIDE_EFFECTS__ */` or `/* @__PURE__ */` comment together with the function or constant it stands before. When only a style needed that declaration, the comment stayed in the output and applied to the next function or call. Bundlers then dropped that call, although it had side effects.
