---
'@wyw-in-js/processor-utils': minor
---

Declare `outputMetadata` in `IOptions`. The transform already passes it to processors, so a processor can now read `this.options.outputMetadata` without a cast.
