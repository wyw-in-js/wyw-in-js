---
'@wyw-in-js/transform': patch
---

Explain under Bun 1.4 too that a `.ts` config file must not use top-level await. The build stopped there with only a syntax error, such as "Unexpected identifier 'load'". Under Node.js the same happened for some forms, such as `export default { displayName: await load() }`.
