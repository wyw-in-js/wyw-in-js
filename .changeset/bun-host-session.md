---
'@wyw-in-js/bun': patch
---

The Bun plugin now transforms files through the host session of `@wyw-in-js/transform`, one session per `Bun.build`, and closes it when the build ends. The eval runner of a build no longer outlives it, and two builds that share a plugin instance no longer share a cache.
