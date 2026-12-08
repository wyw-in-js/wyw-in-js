---
'@wyw-in-js/vite': patch
---

The Vite plugin now transforms files through the host session of `@wyw-in-js/transform`, one session for the client and one for SSR, instead of calling `transform()` with caches, worker pool and eval runner disposal of its own. The CSS, its file names and the warnings stay the same.

- In `vite build --watch` the CSS no longer stays stale after repeated edits of a dependency that a component imports through another module.
- HMR now refreshes the CSS of a module whose dependency resolves to an id with a `?query` or a `#hash`.
- An `overrideContext` defined in a wyw-in-js config file is now applied under Vite too, on top of the `import.meta.env` of the environment, as in the other bundler integrations. Before, Vite never called it; projects that define it there may get different CSS from what they had.
