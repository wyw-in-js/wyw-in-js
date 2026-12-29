---
'@wyw-in-js/processor-utils': minor
'@wyw-in-js/transform': minor
---

Processors can set `static sourceOnly = true` to handle a call or tagged template without extracting or evaluating its arguments. Read the original module and the exact range from `this.astService.usage`, then use `usage.expression(text)` to build a replacement in the same language as the module. Calls in one file can share imports through `addNamedImport` and `addDefaultImport`.
