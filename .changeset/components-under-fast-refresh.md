---
'@wyw-in-js/transform': patch
---

Styles that refer to a component no longer depend on the order in which a dev server with React Fast Refresh compiles the files. When the file of the component was compiled first, `${Card.Title}` failed with the `hybrid` and `execute` strategies, and `styled(Inner)` failed with the `static` strategy when `Inner` was a wrapped component, such as `observer(…)`. `styled(Inner)` now also works when `Inner` is a `memo(…)` component with a hook in the same file.
