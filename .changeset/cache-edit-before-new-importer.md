---
'@wyw-in-js/transform': patch
---

Fix stale CSS after an edit when a module that was not transformed before is the first to import the edited file, directly or through a barrel. Modules that already imported the file could keep the CSS of its previous version until its next edit or a restart. Behind an `export *` barrel, the new module could get the previous value too. An edit made while the edited file was being evaluated could be missed in the same way. For code that uses `TransformCacheCollection` directly: `checkFreshness` now reports an edit that was made before a value of the same file was added to the cache again. Some edits behind re-exports are not covered: for example, when the edited file is itself a barrel that now defines the value instead of re-exporting it, a new importer can still get the previous value on its first transform.
