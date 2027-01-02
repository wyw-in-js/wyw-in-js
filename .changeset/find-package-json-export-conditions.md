---
'@wyw-in-js/shared': patch
---

Find a package's `package.json` under Node when its `exports` expose an entry only through `import` or omit the bare package name. Processors that declare their tags in `package.json` are now recognized instead of being silently ignored.