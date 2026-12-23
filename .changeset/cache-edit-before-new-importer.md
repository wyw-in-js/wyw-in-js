---
'@wyw-in-js/transform': patch
---

Fix stale CSS after an edit when a module that was not transformed before is the first to import the edited file, directly or through a barrel. Modules that already imported the file could keep the CSS of its previous version until its next edit or a restart, and behind an `export *` barrel the new module could get the previous value too. An edit made while the edited file was being evaluated could be missed in the same way.

For code that uses `TransformCacheCollection` directly: `checkFreshness` now reports an edit that was made before an export list, a barrel manifest, or an entrypoint without a new source text was stored for the same file. It no longer reports an edit that was undone before the check when an export list, a barrel manifest, or an entrypoint without any source text was stored in between.

Not covered: some edits behind re-exports. For example, when the edited file is itself a barrel that now defines the value, a new importer can still get the previous value on its first transform.
