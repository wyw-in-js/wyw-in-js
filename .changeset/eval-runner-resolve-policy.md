---
'@wyw-in-js/shared': patch
'@wyw-in-js/transform': patch
---

The eval runner now resolves, normalizes and applies `importOverrides` with the same code as the prepare stage and the eval broker, instead of keeping its own copy. That code is exported from `@wyw-in-js/shared` for wyw-in-js packages only and is not a public API. What changes for builds:

- When several `importOverrides` patterns match an import reached by evaluated code, the most specific pattern wins, as documented, instead of the longest one.
- A `mock` is resolved from the importing file first, so the `imports` field (`#name`) and the self-reference of the importer's package now work in the prepare stage and for imports in evaluation; then it is resolved from the files that imported it, with extensions and `index` files tried, which a `require()` in evaluated code did not do before. When export conditions are configured (`conditionNames` or `oxcOptions.resolver.conditionNames`), a user mock is resolved with them; a mock that names the import itself, such as the default `react` mocks of `@wyw-in-js/nextjs`, keeps Node's conditions. The CSS changes when a mock resolves to a different module than before.
- A `require()` of a package import (`#name`) in evaluated code is resolved instead of failing with `Cannot find module ''`.
- With export conditions configured, a `require()` in evaluated code is resolved by the same resolver as imports, with its `tsconfig` handling and its order of extensions, so it can load another file than before; a subpath of a conditional `exports` pattern with an explicit extension that does not exist is now found the way imports find it.
- When a bundler or custom resolver returns an id without an extension that does not exist on disk, the original specifier of an import is resolved again with the conditions of an import, so a package with conditional `exports` can give another file.
- A module with a runtime fallback (a module that evaluation loads with Node instead of the resolver of the build) in it or below it is evaluated again instead of being served from the exports cached by an earlier evaluation, as long as that cache lives. Its side effects run again.
- `dependencies` and `dependencyResolutions` of the result change: runtime fallbacks of the root are no longer lost after the first rebuild or with `unknown: 'allow'`; the file a fallback of the root loaded (the mock target for a mock) is added to `dependencyResolutions` when the specifier has no resolution yet, and to `dependencies` by path, outside `node_modules`, when the bundler resolved the specifier to another file; runtime fallbacks of other evaluated modules are added by path; and a dynamic import that the root executed stays in `dependencies` after a rebuild.

Snapshots that print the `dependencies` of a result, such as the Linaria testkit snapshots, can change.
