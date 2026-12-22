---
'@wyw-in-js/transform': minor
'@wyw-in-js/webpack-loader': patch
---

Rebuild modules restored from the webpack persistent cache when the wyw-in-js config file in use changes, or when a config file appears that the search finds before it. `@wyw-in-js/transform` exports the experimental `getWywConfigDependencies` for integrations.
