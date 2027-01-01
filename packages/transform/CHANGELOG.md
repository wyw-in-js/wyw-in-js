# @wyw-in-js/transform

## 2.11.0

### Minor Changes

- Bump versions

### Patch Changes

- 3a212ea: Fix the build error "Empty parenthesized expression" for a call of `memo`, `forwardRef` or a function named in `hocs` that stands after an operator, such as `flag && memo(Component)`. The build stopped when a file with such a call had to run at build time, for example the ES module of `mobx-react-lite`. Since 2.9.1 this also happened after React Fast Refresh, which dev servers apply, when a component in `observer` uses a hook. Such a call is replaced by a function without parentheses before the file runs, and that text was not valid after an operator. It is now in parentheses there, and a semicolon goes in front of a call that starts a statement, so that code without semicolons stays valid. Nothing else in the prepared code changes.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.11.0
  - @wyw-in-js/shared@2.11.0

## 2.10.0

### Minor Changes

- ed11831: Processors can set `static sourceOnly = true` to handle a call or tagged template without extracting or evaluating its arguments. Read the original module and the exact range from `this.astService.usage`, then use `usage.expression(text)` to build a replacement in the same language as the module. Calls in one file can share imports through `addNamedImport` and `addDefaultImport`.

### Patch Changes

- fda9246: Explain under Bun 1.4 too that a `.ts` config file must not use top-level await. The build stopped there with only a syntax error, such as "Unexpected identifier 'load'". Under Node.js the same happened for some forms, such as `export default { displayName: await load() }`.
- 93bef2e: Styles that import constants from a file that exports many of them separately are processed faster when the constants are plain strings or numbers: `export const gap = 8`. This gives back part of the time that 2.9.1 added to styles that are evaluated at build time. The generated code and CSS are the same as before.
- a35dd8d: Fix wrong CSS after an optional chain in a style. `` css`color: ${theme?.color}; margin: ${gap};` `` gave `margin` the value of `color`, without an error, and moved the values of every later style in the file. A template literal without values in a TypeScript file and self-closing JSX did the same, as a value of a style or as the argument of `styled()`. The values after one of the three, in that style and in the later styles of the file, change to what the source says; a `styled` component can also get a lost style function back.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.10.0
  - @wyw-in-js/shared@2.10.0

## 2.9.1

### Patch Changes

- 0f2f500: Styles that refer to a component no longer depend on the order in which a dev server with React Fast Refresh compiles the files. When the file of the component was compiled first, `${Card.Title}` failed with the `hybrid` and `execute` strategies, and `styled(Inner)` failed with the `static` strategy when `Inner` was a wrapped component, such as `observer(…)`. `styled(Inner)` now also works when `Inner` is a `memo(…)` component with a hook in the same file.
- 77617c5: Keep loading the CSS of a file when a class from it is used in styles only and the same import also names a type: `import { box, type Props } from './box'`. The import was left with the type, so it disappeared together with the types, and the styles of `./box` were lost without an error. This affected bundlers that give TypeScript source to WyW-in-JS, such as webpack, Rspack and Next.js. The same is fixed for a type without the `type` keyword, for a class that is otherwise used only in `typeof box`, and for a file that has another variable with the name of the class.
- 6caad8a: Keep loading the CSS of a class that is used in a style when the style is evaluated at build time. For example, with `import { box, double } from './box'` and `const width = double(2)`, the style `` css`.${box} { width: ${width}px; }` `` lost `import './box'`, so the CSS of `./box` could be missing without an error. The same is fixed for a class that reaches the style through a function or an array, and with `eval.strategy: 'execute'` also through a constant or an object. The order of the kept imports can change: they stand in the order in which the styles read the classes.
- b2d6ddd: Fix builds with worker threads (the `parallel` option, or `--workers` of the CLI) under Bun 1.3.5. `vite build` failed with "Unexpected early exit", the CLI exited with code 0 and printed no error when a style failed, and other builds ended two seconds late.
- 5cdda16: Fix builds that became about three times longer with every further call of a local helper with a constant, such as `rem(gutter)`, in one file. Ten such calls took seconds, and twenty did not finish.
- e60ecbb: Keep two statements apart when the one between them is removed. In code without semicolons, the `;` in front of a line such as `;[1, 2].forEach(…)` was removed together with an unused constant above it. JavaScript then read that line as a continuation of the statement before it, and the module threw an error or got a wrong value. The same happened in modules that are evaluated at build time.
- 38ae972: Fix the build error "Expected a semicolon or an implicit semicolon after a statement" for a `styled` call that is the body of an arrow function or starts a statement, such as ``const make = () => styled(Button)`…` ``.
- 1526877: Remove a `/* @__NO_SIDE_EFFECTS__ */` or `/* @__PURE__ */` comment together with the function or constant it stands before. When only a style needed that declaration, the comment stayed in the output and applied to the next function or call. Bundlers then dropped that call, although it had side effects.
- f7c406a: Warn when a style uses the declared value of an imported object, and the file that declares the object may change it later: `export const o = { a: 5 }; const q = o; q.a = 7;`. With the `hybrid` (default) and `static` strategies such a style gets `5`, while the program computes `7`. The same holds for a `let` variable that is assigned in a block or a loop. wyw-in-js 3.0 will use the final value, so with `hybrid` the CSS of such a style can change, or its build can stop, and `static` will stop the build.

  The generated CSS and code are the same as before. The warning names the object and, where it is known, one line that may change it; after you repair that line, the next build can name another one. It is printed once, or once per worker with `parallel`, and only when a style uses the declared value.

  To remove the warning, give the object its final value where it is declared. If the line is a call that only reads the object, pass it a copy in that call: `log({ ...o })`.

- da3c1af: Warn when a style does not get the real value of `process.env.NODE_ENV`. With the `hybrid` (default) and `static` strategies, `process.env.NODE_ENV === 'production' ? 'red' : 'blue'` gives `blue` in a production build, unless the bundler has already put the value into the code. The reason is that a comparison, `typeof` and the left side of `??`, `||` and `&&` count every `process.env` variable as not set. wyw-in-js 3.0 will read the real `NODE_ENV` there, as `execute` does today, so the CSS of such a style can change, or its build can stop.

  The generated CSS and code are the same as before. The warning names the file, the expression and, where it is known, the line. It is printed once for each place, or once per worker with `parallel`, and only when the real value gives another result there.

  To get the real value now, write a comparison with `String(process.env.NODE_ENV)` for `hybrid`, or set `eval.strategy` to `execute`. In `${process.env.NODE_ENV !== 'production' && '…'}` also write `? '…' : ''` instead of `&& '…'`: with the real value it gives `false`, and that stops a production build.

## 2.9.0

### Minor Changes

- b684138: Rebuild modules restored from the webpack persistent cache when the wyw-in-js config file in use changes, or when a config file appears that the search finds before it. `@wyw-in-js/transform` exports the experimental `getWywConfigDependencies` for integrations.

### Patch Changes

- 8480277: Fix stale CSS after an edit when a module that was not transformed before is the first to import the edited file, directly or through a barrel. Modules that already imported the file could keep the CSS of its previous version until its next edit or a restart, and behind an `export *` barrel the new module could get the previous value too. An edit made while the edited file was being evaluated could be missed in the same way.

  For code that uses `TransformCacheCollection` directly: `checkFreshness` now reports an edit that was made before an export list, a barrel manifest, or an entrypoint without a new source text was stored for the same file. It no longer reports an edit that was undone before the check when an export list, a barrel manifest, or an entrypoint without any source text was stored in between.

  Not covered: some edits behind re-exports. For example, when the edited file is itself a barrel that now defines the value, a new importer can still get the previous value on its first transform.

- 664d1f5: Keep the parts of a selector with `:global()` that the CSS preprocessor dropped. In a rule for `.component`:

  - `:global(.chip) { &:hover {} }` gave `.chip`, now `.chip:hover`;
  - `:global(.dark) & {}` gave `.dark`, now `.dark .component`;
  - `&:global(.on) {}` gave `.on`, now `.on.component`.

  What to look for:

  - Most changed rules get narrower and more specific. If a page relied on the wider rule, write that selector: `:global(.dark) {}`.
  - Some rules that had no effect now apply, such as those with `:global(<selector>)` only inside other brackets: `&:not(:global(.dark)) {}` printed nothing, now `.component:not(.dark)`.
  - Some rules reach other elements. Below `:global(.a)` or `&:global(.on)`, `&` is that selector: `:global(.a) { top: 0; & :global(.b) {} }` gave `.a .component`, now `.a .b`, also outside the component. `&:global(.on) { & :global(.dark) {} }` gave `.on`, now `.on.component .dark`: a `.dark` element inside the component. For the component inside `.dark`, write `:global(.dark) &` in that block.
  - Some invalid selectors used to pass, because the invalid part was dropped. Lightning CSS refuses them now, and Vite 8 minifies CSS with it by default, so its production build fails: `:global(.tab::before) { .icon {} }` gave `.tab::before`, now `.tab::before .icon`. A valid key with `:global(` below `> &` fails the same way, because stylis prints it with a leading combinator.

  Text before the first `:global(…)` outside other brackets, in a selector and those around it, is still dropped, unless it ends with `&`: `&:hover :global(.tooltip) {}` gives `.tooltip` for the whole page; `&:hover .tooltip {}` keeps the condition.

  The version of `@wyw-in-js/transform` counts, not that of a bundler adapter such as `@wyw-in-js/vite`.

- 07d8e42: Read a `.js` file as JSX when the plain JavaScript grammar rejects it with an error that does not name JSX, such as `Unexpected token` for JSX returned by a `list.map()` callback inside `{}`. The build failed on such a file.
- f5304ac: Build a JavaScript module that exports a name itself and also has an `export *` from a barrel that brings the same name. The own export hides the other one, as the language specifies. The build could fail with `Duplicated export`. The same error is gone for two `export *` whose barrels bring the same name.
- 4743e27: Fix a case of stale CSS in watch mode after an edit of a file that is imported through a shared module, such as a barrel. When a file that uses other exports of the shared module was rebuilt first, files that use the edited value could keep the CSS of its previous version.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.9.0
  - @wyw-in-js/shared@2.9.0

## 2.8.1

### Patch Changes

- 0e05b62: A transform cache that lives across rebuilds (webpack and Rspack watch, a long-lived host session, a shared `TransformCacheCollection`) now applies consecutive edits of a runtime value two imports away from a styled module rebuilt after each edit; before, its CSS stayed one edit behind from the second edit. A new module that imports a cached module gets the latest edit of that module's dependencies, a repeated transform after such an edit takes the results from the cache instead of recomputing the chain, and loader code from `loadDependencyCode` that follows a disk edit no longer makes the next transform prepare and evaluate the importing module again.
- e1f1db7: Builds no longer hang, run out of memory or fail with `RangeError: Invalid array length` when files evaluated at build time import each other in a cycle, for example with `importOverrides` configured.
- 3f89206: Treat `import type X from '…'` and `import type * as X from '…'` as type-only when collecting the dependencies of a template. Such a declaration no longer creates an import binding, so a template that reads a local value of the same name declared above it, as in `const Theme = { color: 'blue' }` followed later by `import type Theme from './theme'`, gets the local value instead of the value exported by the imported module.

## 2.8.0

### Minor Changes

- 24c1e13: The `onWarning` callback of the experimental host session now gets the context of the call a warning belongs to as its second argument. The warnings of a call that rejects are no longer lost: they reach `onWarning` in order, with the context of that call, before the call rejects with its error. A warning that arrives after its call has settled gets the context of the newest call in flight or of the last settled one.

  An exception thrown by `onWarning` is ignored, so a rejected call keeps its own error and its later warnings still reach `onWarning`.

- 26882ae: Add an experimental host session API for bundler integrations: `createHostSession`, `createHostEngine`, `HostSessionClosedError` and their types. An integration opens one session per compiler or plugin instance. The session loads and normalizes the options once and keeps one evaluation cache key, one cache and one eval runner for all of its calls, so integrations no longer pass stable keys with each call. Each call returns a normalized output: code, CSS, resolved dependencies and warnings. `invalidate(files)` picks up edits of the config file and of `wyw-in-js.tags` in a `package.json` without a restart, and `close()` disposes the eval runner. `createHostEngine({ workers })` runs sessions in the worker pool, and keeps a session on the calling thread when a worker cannot take what it needs (functions in the options, a loader, an event emitter). The API is marked `@experimental`: it is meant for wyw-in-js integrations and may change in a minor release.

  The `asyncResolveKey` and `evalBrokerScope` options of `transform()` are now marked `@deprecated` in favour of the host session. They keep working and print no warning.

### Patch Changes

- bf7c6c2: The second argument of `TransformCacheCollection.checkFreshness` is now optional. Without it the cache checks the file of the request id without its `?query` and `#hash`; a path passed as the second argument is still the one that is checked.
- 206cc3a: `TransformCacheCollection.invalidateForFile(id)` now also evicts the cached entries of every `?query` and `#hash` variant of the same file. Each variant still has its own `consumeInvalidation` cursor.
- 155346f: The cache key salt now includes `tagResolver`, `babelOptions` and `rules`: changing one of them between `transform()` calls on a shared cache resets the cache, as other option changes already do. Functions in these options are compared by their source text, so equal options created anew give the same key.
- 6332a23: The eval runner now resolves, normalizes and applies `importOverrides` with the same code as the prepare stage and the eval broker, instead of keeping its own copy. That code is exported from `@wyw-in-js/shared` for wyw-in-js packages only and is not a public API. What changes for builds:

  - When several `importOverrides` patterns match an import reached by evaluated code, the most specific pattern wins, as documented, instead of the longest one.
  - A `mock` is resolved from the importing file first, so the `imports` field (`#name`) and the self-reference of the importer's package now work in the prepare stage and for imports in evaluation; then it is resolved from the files that imported it, with extensions and `index` files tried, which a `require()` in evaluated code did not do before. When export conditions are configured (`conditionNames` or `oxcOptions.resolver.conditionNames`), a user mock is resolved with them; a mock that names the import itself, such as the default `react` mocks of `@wyw-in-js/nextjs`, keeps Node's conditions. The CSS changes when a mock resolves to a different module than before.
  - A `require()` of a package import (`#name`) in evaluated code is resolved instead of failing with `Cannot find module ''`.
  - With export conditions configured, a `require()` in evaluated code is resolved by the same resolver as imports, with its `tsconfig` handling and its order of extensions, so it can load another file than before; a subpath of a conditional `exports` pattern with an explicit extension that does not exist is now found the way imports find it.
  - When a bundler or custom resolver returns an id without an extension that does not exist on disk, the original specifier of an import is resolved again with the conditions of an import, so a package with conditional `exports` can give another file.
  - A module with a runtime fallback (a module that evaluation loads with Node instead of the resolver of the build) in it or below it is evaluated again instead of being served from the exports cached by an earlier evaluation, as long as that cache lives. Its side effects run again.
  - `dependencies` and `dependencyResolutions` of the result change: runtime fallbacks of the root are no longer lost after the first rebuild or with `unknown: 'allow'`; the file a fallback of the root loaded (the mock target for a mock) is added to `dependencyResolutions` when the specifier has no resolution yet, and to `dependencies` by path, outside `node_modules`, when the bundler resolved the specifier to another file; runtime fallbacks of other evaluated modules are added by path; and a dynamic import that the root executed stays in `dependencies` after a rebuild.

  Snapshots that print the `dependencies` of a result, such as the Linaria testkit snapshots, can change.

- f998875: The eval broker, the eval runner and the Babel preset now share one codec for the values, errors and `eval.globals` that cross the eval protocol, instead of keeping a copy each. An error thrown while a module is evaluated now reaches the build with its original `name` and its whole chain of `cause` errors, where it used to lose its name and the causes created by the evaluated code; the same holds for error values exported by evaluated modules. The Babel preset reports an invalid `eval.globals` value with the same messages as `@wyw-in-js/transform`. The codec is exported from `@wyw-in-js/shared` for wyw-in-js packages only and is not a public API.
- 6b86a7e: Update `happy-dom` to `^21.0.4`, which fixes GHSA-c8p4-j97h-3vg8 and GHSA-834v-8h66-3h79. With `happy-dom` 21, code evaluated at build time no longer loads external stylesheets or iframe pages: `<link rel="stylesheet">` and `<iframe>` elements it creates fire an `error` event instead of sending a request.
- fc7ba89: Stop keeping every earlier version of an edited module in memory. A dev server that edits a file imported by styled modules used to grow by the size of its code and syntax tree on every edit, with or without a shared `TransformCacheCollection`, until the process ran out of memory. The parse cache now keeps at most 16 versions of each file, the static resolution caches of a cache collection keep one version per file, and `invalidateForFile` also clears the static resolution entries of that file.
- f02fdc9: The eval runner starts faster: it no longer loads `debug` and `find-up` at startup. Functions passed in `eval.globals` or returned by `overrideContext` are restored in the eval runner with access to the Node.js modules `fs`, `path`, `vm`, `NativeModule`, `createRequire`, `pathToFileURL`, `Console` and `Writable`, and no longer see the runner's internal variables. A line on the runner's stdout that is valid JSON but not a protocol message is now reported as a warning and skipped.
- 56b9d83: Bind local names by the scopes of JavaScript and TypeScript when removing browser code before evaluation and when folding `require` specifiers. A catch parameter, a `for` head, a `switch` case, a class `static` block, a `var` hoisted out of a block, an enum and its members, a namespace and `import x = require()` now declare names where the language declares them. A local named `window` or `document` in one of these places is evaluated as the local value instead of being replaced, and it no longer hides a read of the global elsewhere in the file. A function declared in a block is bound in that block only, as in an ES module, so `require(p)` next to it folds an outer constant `p`.

  TypeScript enum bodies, namespace bodies and `export =` are runtime code now. A browser global read there is replaced with `undefined`, the shaker keeps the declarations they refer to, and a template inside a namespace reads the bindings of the namespace.

  A build that read a browser global at build time only because a local declaration leaked out of its scope now fails: for example, `for (const window of items) {}` used to hide a later top-level `window.innerWidth`, which is now replaced with `undefined` like any other read of the global.

- 56d61c7: Resolve values re-exported through `export *` statically. A name that exactly one star source exports explicitly no longer needs the build-time evaluator, and `eval.strategy: 'static'` no longer fails on it. A name that two star sources provide, `default`, and a name behind a star source that cannot be read statically (unresolved, ignored, or a CommonJS module) still go to the evaluator, as before. For such a value, `result.dependencies` lists the absolute path of every file of the chain and of every star source that was checked, so an edit of a neighbouring star source invalidates it.

  A static resolution that failed is retried after an edit of a star source it checked or of a file of its export chain that could not be resolved, instead of being reused until the process restarts.

  An import from a barrel whose `export *` chain reaches an ignored module deeper than the first level no longer fails the build with `… is ignored, its exports cannot be collected`; the import stays on its original path.

- Updated dependencies
  - @wyw-in-js/processor-utils@2.8.0
  - @wyw-in-js/shared@2.8.0

## 2.7.2

### Patch Changes

- 7790c2a: Share one abort listener per cache epoch signal between the action steps that wait on it, instead of adding and removing a listener for every step. Adding or removing a listener costs as much as the number of listeners already on the signal, so with many transforms in flight at once, as when a bundler starts every transform together, each step got slower as more steps waited. A waiting step still stops with the same error when its epoch is retired.
- 6ba80b8: Update `minimatch` to 11.0.5 in `@wyw-in-js/shared` and `@wyw-in-js/transform`. The 9.x line has no fix for the denial-of-service advisory GHSA-g3hv-75wg-m249 (globparts amplification), which is fixed only in 11.0.1 and later. Feature flag globs and `importOverrides` keys match as before.
- 8cc57ad: Evaluate module-level values that a function, constructor, method or callback changes while the module loads, instead of resolving them statically. Previously the default `hybrid` strategy (and `static`) took such a value as its initial declaration, so `let size = 0; function init() { size += 5; } init();` produced `0` in the CSS without any error or warning. Now `hybrid` evaluates these values and `static` fails with its usual message about values it could not resolve. Values that only code running later can change, such as an exported setter or a helper that passes an object to `Object.keys`, are still resolved statically.
- 0ec3af7: Evaluate code with DOM emulation (`features.happyDOM`, on by default) in a single JavaScript realm. Previously the global `Object`, `Array`, `TypeError` and other built-in constructors came from the build process while object and array literals and errors thrown by the engine came from the evaluation context, so checks such as `({}).constructor === Object`, `[] instanceof Array` or `error instanceof TypeError` were `false` in evaluated code. They now give the same results as with `happyDOM: false`; the host `Buffer` and `Uint8Array` are still provided. Where happy-dom's `Window` does not get the built-ins of its evaluation context, as on StackBlitz, the previous window is still used.
- 57bab97: Keep the build process alive when the eval runner exits during a write to its stdin. A failed write (for example `EPIPE` after the runner was killed) now only rejects that write: the `'error'` event that Node emits after the write callback no longer crashes the process with `Unhandled 'error' event`, and the failed write queue no longer leaves an unhandled promise rejection behind.
- fda0c70: Keep a call to a function or class whose body replaces an outer binding with a plain `=` assignment, such as `let n = 0; function init() { n = 5; } init(); export const V = n;`. Previously the shaker treated the call as free of side effects and removed it, so build-time evaluation silently read the initial value of the binding (`0` instead of `5`). Compound assignments, updates and property writes were already kept; assignments to a local variable or a parameter of the callable are still removed.
- b9fc1dc: Keep statements that read `new.target` when a module is prepared for evaluation. Previously every such statement was removed as if it read `import.meta`, so constructors that branch on `new.target`, or set `this.name = new.target.name` and `Object.setPrototypeOf(this, new.target.prototype)` in an `Error` subclass, behaved differently at build time: an interpolation evaluated to `undefined`, threw, or got the wrong value. Only statements that read `import.meta` are removed now.
- c9bbbaa: Decide whether a file imports a processor from its top-level import declarations when they are all the imports it has, instead of walking the whole module. A file whose text has no `require`, no `\u` escape, no namespace import and no other `import` keyword (`import()`, `import.meta`, nested declarations) is now answered from `program.body` alone, which makes the check cheaper for the many modules of a project that use no processor. Other files are walked as before, and the answer does not change.
- b844f5b: Treat an SSR `typeof` check as `"undefined"` during build-time evaluation also when its operand is in parentheses or under a TypeScript wrapper, such as `typeof(window)`, `typeof (window as any)`, `typeof window!` or `typeof (window satisfies object)`. Previously only the bare `typeof window` form was folded, so these forms took the browser branch when styles were evaluated.
- 6de4d25: Read a module `var` that an interpolation uses above its declaration with the value evaluation sees. Interpolations run at the end of the module, so `${color ?? 'blue'}` above `var color = 'red'` now gives `red` in `eval.strategy` `hybrid` and `static`, as it does in `execute`; the same applies to `||`, `&&`, `typeof`, comparisons, plain reads and functions called from an interpolation. An initializer such as `const c = color ?? 'blue'` above the `var` runs at its declaration and now gives `blue`, as evaluation does, instead of `red`.

  When the value of the `var` where the code runs is not statically known, for example because it is assigned again later or passed to a function the static evaluator cannot prove pure, `hybrid` leaves the expression to evaluation. `static` keeps the value earlier versions computed and warns once for each such place; the warning becomes an error in 3.0.

- 6842439: Report pipeline and evaluation telemetry through an observer, so that the transform, the cache and the eval broker no longer branch on whether telemetry is enabled. Without a registered reporter the observer does nothing; with one, the telemetry records keep their keys and values.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.7.2
  - @wyw-in-js/shared@2.7.2

## 2.7.1

### Patch Changes

- 4a2f37a: Avoid constructing binding-pattern caches for plain identifiers and empty declaration lists for other AST nodes while checking whether processor names are shadowed.

  Reuse the traversal ancestor stack and take an independent snapshot only when a processor usage is found, instead of copying the chain for every visited AST node.

- 537452e: Raise the minimum versions of dependencies with known security advisories: `minimatch` to 9.0.7 in `@wyw-in-js/shared` and `@wyw-in-js/transform`, and `happy-dom` to 20.8.9 in `@wyw-in-js/transform`, so a fresh install can no longer resolve the vulnerable releases.
- a0779fd: Keep the helpers that the default values and computed keys of a destructuring declaration call when that declaration stays in the output. Previously such a helper was removed when a processor template also used it, and the module threw a `ReferenceError` when it ran.
- d2f847c: Keep a destructuring declaration, and the helpers it calls, when only some of its bindings are consumed by a processor and the rest are still used at runtime. Previously the whole declaration was removed as soon as one binding was only used in a template, leaving the other bindings undefined in the emitted code.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.7.1
  - @wyw-in-js/shared@2.7.1

## 2.7.0

### Minor Changes

- 6a552a2: An explicit `configFile` can now be a `.mts` or `.cts` file, and a `.ts` one can load without the TypeScript compiler API (TypeScript 7 ships none) or use `import.meta`: a runtime that strips types itself (Node.js 22.18+ and 23.6+, Bun) loads such files with `require()`. Node.js only strips erasable syntax: no `enum`, and relative imports name their extension.

### Patch Changes

- 17231eb: Fix an `AbortError: superseded` failure in concurrent cold builds on a shared cache when a loader changes a module's code before wyw, for example Storybook's `react-docgen-loader`, which appends `Component.__docgenInfo = …` to component modules (#422). While such a module waited for its own evaluation, other transforms that needed it replaced its cache entry with a new entrypoint of the same code, and after a few restarts the module failed to build. A request that the module being transformed already covers is now served by that module, so it keeps its cache entry and finishes. A module whose code changes on disk or in the loader output is still restarted or rejected as before.
- e648d68: Fix exponential time in the entrypoint loop check. When many modules share deep dependencies, walking every ancestor path took exponentially long and could block the main thread. Each ancestor is now visited once.
- e5ccc73: Fix interpolation functions that declare variables with destructuring, such as `${({ size }) => { const { radius } = sizes[size]; return radius; }}`. They no longer fail with "local snapshot depends on executed side effects that cannot be safely hoisted": a declaration inside the function runs when the function is called, so nothing has to be hoisted for it.
- 421b261: When options keep transforms on the main thread, the warning names the options that cannot be sent to a worker (the first five, and how many more), not only the first one, and suggests a config file only for the options a config file can hold: options that only the plugin reads, such as a `preprocessor` function, are named without that advice.
- 5fbefdf: Checking which options can be sent to a worker no longer throws `RangeError: Maximum call stack size exceeded` on an option that refers to itself, such as a `window` stub in `eval.globals` whose `self` points back at it.
- 5c87ccd: Stop treating calls to local bindings that shadow a processor import as processor usages. A parameter or inner variable that happens to share the imported name is no longer matched as a processor call.
- e0518dc: Compile `.ts` config files in memory instead of through cosmiconfig's loader, which writes the output to a shared `<name>.cjs` next to the config, on Node.js and Bun alike. Worker threads loading the same config at once (`parallel`) no longer delete that file under each other, and a read-only config directory works.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.7.0
  - @wyw-in-js/shared@2.7.0

## 2.6.0

### Minor Changes

- f216037: Deprecate more public API that the transform pipeline ignores or no longer needs. Everything keeps working in 2.x and is removed in 3.0.

  - The `asyncResolve`, `evalBroker` and `evalCacheKey` fields of the first argument of `transform()`. `transform()` ignores them: pass the resolver as its third argument. The `loadAndParseFn` field is deprecated together with the `LoadAndParseFn` type.
  - The `TransformCacheCollection` methods `beginUnknownGraphRecovery`, `beginSupersedeStormRecovery` and `createGraphTraversalToken`, which the pipeline does not call.
  - The `useWeakRefInEval` feature flag. It affects only the deprecated `Module` evaluator; in 3.0 the flag will have no effect.

- ed2a380: Deprecate public exports of `@wyw-in-js/transform` that the transform pipeline no longer needs. They keep working in 2.x and will be removed in 3.0.

  - `Module` and `DefaultModuleImplementation`: the legacy in-process evaluator. `transform()` evaluates modules in a separate runner process and never constructs `Module`. Constructing `Module` now emits a one-time `DeprecationWarning` with the code `WYW_MODULE_DEPRECATED`. `UnprocessedEntrypointError` and `isUnprocessedEntrypointError` are thrown only by this evaluator and are deprecated with it.
  - The `customHandlers` argument of `transform()`, together with `baseHandlers`, `asyncResolveImports` and `syncResolveImports`. They replace internal stages of the action runner, which is not a stable API. To observe stages, pass an `eventEmitter`. Passing `customHandlers` emits a one-time `DeprecationWarning` with the code `WYW_CUSTOM_HANDLERS_DEPRECATED`.
  - Internal helpers and types: `Entrypoint`, `EvaluatedEntrypoint`, `IEvaluatedEntrypoint`, `ParentEntrypoint`, `ITransformFileResult`, `parseFile`, `LoadAndParseFn`, `prepareCode`, `withDefaultServices`, `Services`, `isNode`, `getVisitorKeys`, `VisitorKeys` and `peek`. To type the first argument of `transform()`, use `Parameters<typeof transform>[0]` instead of `Services`.

  Nothing is removed, and runtime behavior is unchanged apart from the new warnings.

- a8e53b1: Add opt-in worker threads for transforms. The Vite, esbuild and Bun plugins and the webpack loader accept `parallel: true` (up to four workers) or a worker count, and the CLI accepts `--workers <count>`. Each worker keeps its own cache, a file always returns to the worker that transformed it first, and module resolution still goes through the bundler on the main thread. Options are sent to the workers as data, so function options must be defined in a wyw-in-js config file; with function options or debug reporting, transforms stay on the main thread and a warning explains why. Workers split the parsed-AST cache budget of one process between them and start with a 1.5 GB heap limit, which is raised when a worker runs out of memory. `@wyw-in-js/transform` also exports the underlying `TransformWorkerPool` and the `createParallelTransforms` helper for wyw-in-js integrations; they are experimental and may change in a minor release.

### Patch Changes

- 208752d: Keep vendor prefixes and the `display` normalization in CSS written by the CLI. With `outputFilename` set, the `url()` rewrite stopped the Stylis prefixer, so CLI output had no vendor prefixes and multi-keyword `display` values such as `flex inline` stayed as written. The CLI now writes the same CSS as the bundler plugins with the same options. To keep declarations unprefixed, pass `--no-prefixer`.

  Add `--prefixer` (`--no-prefixer`), `--keep-comments`, `--keep-comments-pattern` and `--preprocessor` to the CLI. They match the `prefixer`, `keepComments` and `preprocessor` options of the bundler plugins. A custom preprocessor function cannot be set from the CLI.

- 0c150e8: Keep the bundler aliases when the config file sets `oxcOptions`. Bundler integrations pass the aliases of the bundler config to the native resolver through `oxcOptions.resolver.alias`, but `oxcOptions` from the config file replaced them, so `eval.resolver: 'native'` and the native step of `'hybrid'` could not resolve aliased imports. These aliases now stay, and `oxcOptions.resolver.alias` entries from the config file take precedence over them, as documented. Other `oxcOptions` fields from the config file still replace those passed to the plugin.
- b45dde6: Treat an empty string returned by the bundler resolver during the prepare stage as an unresolved import, as evaluation already did. Such an import is now ignored and retried once, like any other unresolved import, instead of staying in the dependency list with an empty resolved id. The same applies to a resolver that returns `undefined` instead of `null`.

  Read the result of `eval.customResolver` once, `id` before `external`, in both the prepare stage and evaluation. Results built from getters or proxies now see the same reads on every path.

- 89ad489: Use the Oxc pipeline for every entrypoint returned by a custom `loadAndParseFn`, whatever evaluator it reports. Previously, an evaluator other than the built-in Oxc shaker made the prepare, collect and export collection stages throw `matched a legacy evaluator`. The `ast` such a function returns is no longer read. Rules whose `action` names a non-Oxc evaluator are still rejected when the file is loaded. The `loadAndParseFn` option of `transform()` is deprecated and will be removed in 3.0.
- ca0383f: Add file extensions to relative imports in the published type declarations. The packages are ES modules, so with `moduleResolution` set to `node16` or `nodenext` TypeScript could not resolve imports such as `./debug/fileReporter`: types re-exported from those modules were missing, or became `any` when `skipLibCheck` hid the errors. The declarations now import `./debug/fileReporter.js` and `./parallel/index.js`, like the runtime files do.
- 3514a83: Evaluate template literals exactly as written. Code prepared for evaluation no longer collapses blank lines, rewrites lines starting with `const ` to `var `, or drops a comma before a closing brace across the whole module text, so these rewrites no longer change the contents of multi-line template literals used in styles.
- 4baf51c: Honor `conditionNames` when the eval runner resolves a module itself: a `require()` reached by evaluated code, the re-resolution of an extensionless resolved id, and a bare external id now use the configured export conditions (or `oxcOptions.resolver.conditionNames`) like the rest of eval-time resolution, instead of Node's defaults. Without configured conditions, resolution is unchanged.

  The eval runner no longer exits on a malformed input line: it reports the line on stderr and skips it.

- e8d3627: Keep the eval runner working when evaluated code writes to `process.stdout`. The runner talks to the build process over its stdout, and a module that reached the real `process.stdout` (through `require('process')`, or `require('console')`, which returns the original console) could corrupt a message, so the build waited until the eval timeout. Such output now goes to stderr with a `[wyw-runner:host stdout]` prefix, like other console output of the runner.
- 4a1eaa6: Evaluate `.js` dependencies that contain JSX and `.cts` dependencies with TypeScript syntax. Preparing such a module for evaluation stripped it as plain JavaScript and failed with "Unexpected JSX expression" or a syntax error. A `.js` file is now stripped as JSX only when the plain JavaScript grammar rejects its JSX, as the parser already does, so the output for other files does not change.
- fd5d24b: Report every module an evaluated value depends on in `dependencies`, not only the file's direct imports. When a value is computed at build time through a chain such as `index.ts` → `theme.ts` → `palette.ts`, `palette.ts` is now listed by its resolved path, so bundlers in watch mode rebuild the file when it changes. Direct imports are reported as before. Modules inside `node_modules` are not listed.
- d1e41d0: Retry a transform instead of failing with `superseded` when concurrent transforms that share a cache disturb its root module. The root is restarted when another transform evicts it from the cache, including the eviction of a later generation that superseded it, and when another transform widens it into a new generation while it is being evaluated. Action publication fences now report a removed publication as an eviction. Previously, `wyw-in-js --parallel` could fail when a file was evaluated as a dependency of other files while its own transform was in progress, and builds that shared one cache across concurrent transforms, for example two Vite builds with one plugin instance, could fail intermittently under load.
- c91e169: Fix `AbortError: superseded` failures and repeated cache invalidation in builds where a loader changes a module's code before wyw, for example Storybook's `react-docgen-loader`, which appends `Component.__docgenInfo = …` to component modules (#422). When such a module was transformed after other modules had read it from disk, the difference between the loader output and the file was handled like an edit of the file: every module importing it, directly or through other modules, was invalidated, including transforms waiting for evaluation, and a module could fail to build once its retries ran out. With Rspack in watch mode, modules importing such a module could also keep stale CSS after one of its dependencies was edited. While the file on disk still has the bytes its importers read, the loader output now replaces only the module's own cache entries: cold builds with such loaders no longer invalidate unchanged modules again and again and are faster, and that Rspack rebuild gets fresh CSS. The loader output still counts as a change if, before it arrives, the file was edited after its importers read it or was passed to `invalidateForFile`.

  Also restart, instead of failing with `AbortError: superseded`, a transform on a shared cache when another transform evicts its module right after the module was prepared while an importing module waits for that preparation.

- de397bb: Fix missing CSS of a styled module that re-exports a value with `export { … } from` and also uses that value in its own styles, for example `export { accent } from './theme'` next to ``export const button = css`background: ${accent};` ``, also when the value is renamed, as in `export { accent as tone } from './theme'`, or is the default export, as in `export { default } from './theme'`. When a module that imports it was evaluated first through the same cache, which is the order bundler plugins usually use, the evaluation of the styled module itself reused the narrow re-export module built for that importer. The module then produced no CSS and no error, on the first build and on later rebuilds. Such a module is now evaluated from its own code.
- 0b38a19: Fix `AbortError: superseded` when a styled module is transformed after a module that imports it has already evaluated all of its exports through the same cache. Bundler plugins usually transform the importer first, so such a module failed to build, on the first build and after every edit, when its importer read every value it exports and at least one of them needs evaluation: for example `import { accent, style } from './A'` where `A` exports `accent = (() => 'blue')()` next to a `css` class, an object of classes with a computed member, a tokens object with a computed property, or a namespace import that reads every export. The module now reuses that evaluation and extracts its CSS. The same error could also fail a styled module transformed at the same time as a module that imports it after an edit of a dependency they share, for example in a watch rebuild: the importer found the module outdated and created it again for its own import. The module's transform now restarts on that entry instead.
- 192e441: Avoid repeated shared-cache recovery for static-analysis dependencies and ignored assets while retaining strict graph checks for executable JavaScript. Keep loaded source separate from filesystem freshness evidence and invalidate every affected consumer after a shared dependency changes.

  Retain the JavaScript supplied by preceding bundler transforms when concurrent analysis reads TypeScript from disk, including repeated builds using the same cache.

  Retry a transform up to three times when dependency invalidation evicts its active root, while preserving publication checks for unrelated replacements.

  Detect same-size filesystem edits with unchanged mtime during ordinary freshness probes by checking the complete file stat fingerprint with nanosecond timestamps, including writes within one millisecond.

  Preserve supersede errors and retries across analysis, action creation, and evaluation runner callbacks. Prevent same-instance reentrant module evaluation from deadlocking. Bound retries caused by other cache owners to 100, with owned and total counts on convergence errors.

- 7191313: Remove control statements whose bodies become empty during dangerous-code removal, fixing invalid syntax for brace-less bodies (#428) and preventing emptied loops from running indefinitely during build-time evaluation. Preserve conditional branches and loop bodies that still contain useful code, as well as loops that were already empty in the original source.
- 192e441: Dispose the eval broker of a transform-owned cache when the transform finishes. With `features.globalCache: false`, or when a caller passes no `cache`, `transform()` mints a `TransformCacheCollection` for that one call and the broker registry keys the eval runner by it. Bundler plugins only dispose brokers of the caches they own, so every such transform leaked a `runner.js` child process and `vite build` never exited (#429). The plugin-owned cache path and `evalBrokerScope` are unchanged.
- c3c0215: Count a namespace import stored as an object property value (`export const theme = { colors: tokens }`) as a use of the whole namespace. It was recorded as a side-effect-only import, so build-time evaluation could drop the imported module's exports and read `undefined` through the property. Identifiers that only name an object key or a member (`{ tokens: 1 }`, `x.tokens`) no longer keep the whole namespace.
- 2055843: Fix build-wide failures of a shared `TransformCacheCollection` (`@wyw-in-js/webpack-loader` and any other consumer that keeps one cache per compilation) in 2.5.0. Six defects, each reproducible in a large Storybook/Rspack build and each fatal for every transform in flight:

  - `UnknownDependencyGraphResetError` for a file that was only read, never loaded. Static preeval and side-effect provenance register the files they read (a value behind a barrel, the target of `styled(Component)` resolved as an opaque runtime component) as invalidation dependencies through `checkFreshness`. Such a file never gets an entrypoint or a dependency snapshot, so `didDependencyChange` reported it as an unknown graph on every check; the fail-closed recovery cleared the whole cache and could never converge. The hops of a re-export chain have the opposite problem: static preeval publishes an analysis root for each of them (`Entrypoint.createRoot(hop, [imported])` in `resolveDependency`) that only resolves imports and never starts processing, so its graph never completes and the first re-check of every importing module reset the cache once more. The cache now tracks which files it has published as entrypoints in the current lifecycle, and entrypoints record whether processing ever started; an invalidation or barrel-manifest dependency that was never published, or whose live entrypoint never started processing, is verified by its content hash alone. Module-graph edges, modules that started processing and evicted once-published modules stay fail-closed.
  - `UnknownDependencyGraphResetError` after a spurious eviction. A bundler loader hands `transform()` the output of the loaders before it, so the `loaded` code of an entrypoint routinely differs from the bytes on disk. The first fs read of such a file compared the disk hash against the `loaded` hash, reported a change, evicted the entrypoint and forgot its snapshot. The cache now captures a separate hash of the raw disk bytes when it first accepts loaded code. Freshness probes compare disk bytes against that baseline, preserving transformed entrypoints while detecting edits even when mtime is unchanged. Republishing loaded code does not replace the baseline; virtual files without one remain conservative.
  - `UnknownDependencyGraphResetError` for asset imports. An ignored entrypoint (`import bg from './bg.svg'`, or any file matched by an ignore rule) is never processed, so `transformed` stays false for its whole life and `isEntrypointGraphIncomplete` treated it as an unfinished graph forever. Ignored entrypoints now count as complete, empty graphs; their content hash is still verified, and their dependency snapshot is retained on eviction.
  - `AbortError: superseded` escaping from a transform whose own entrypoint was never superseded. Static preeval resolves a value imported through another file on an analysis root for that file (`Entrypoint.createRoot(importer, [imported])` in `resolveDependency`). Concurrent transforms resolving different exports of the same barrel create competing analysis roots and supersede each other; since 2.5.0 `resolveImports` aborts for the superseded root, and the abort handlers of `processEntrypoint` and `workflow` only restart their own entrypoint. `resolveDependency` now continues on the superseding generation, which shares the pending resolve tasks.
  - `UnknownDependencyGraphResetError` for a module that a concurrent transform is still processing. A dependency check that walked into the partially filled dependency map of an in-flight module treated the unverifiable transitive graph as a change and evicted every module on the path, including the in-flight one. An evicted in-flight module never gets a dependency snapshot and its transform result lands on an object the cache no longer holds, so the file stays a once-published module without a graph for the rest of the lifecycle and the next bundler request for any reader resets the cache. An unknown graph is now reported to the caller without evicting anything; only a verified change evicts. A file that a reader only read (invalidation dependency) is a hash-verified leaf while a concurrent transform processes it as a module, exactly as when it was never loaded.
  - `UnknownDependencyGraphResetError` after a root created without code. On-demand eval preparation and analysis roots create entrypoints without bundler code; `loadAndParse` reuses the loaded code of the cached generation for them, but the new generation hashed that code as the disk content. The mismatch with the real disk hash looked like an edit: it evicted the cached generation, forgot its dependency snapshot and flipped the fs hash, so the next check of an importer found an unfinished module without a graph. Such a root now carries the reused code as loaded code.

- 147b603: Warn once per process about options that do not work as written. The options are still applied as before, so the output does not change.

  - `eval.resolver: 'custom'` without `eval.customResolver`: imports in evaluated code cannot be resolved. This will be an error in wyw-in-js 3.0.
  - `rules` set both in the config file and in the plugin options with different values: the config file `rules` are used, and the plugin `rules` are ignored. In wyw-in-js 3.0, the plugin options will take precedence.
  - `prefixer`, `keepComments` or `preprocessor` in the config file: they are read only from the plugin options or CLI flags, so they have no effect there.

- 8a71c24: Treat an option set to `undefined` as not set. Before, `undefined` replaced the default or the value from the config file:

  - `eval.resolver: undefined` left evaluation without a resolver, so every import failed with "Unable to resolve" (or became `undefined` with `errors: 'loose'`); it now resolves through the bundler, the default.
  - `eval.require: undefined` turned an import that reached the native resolver fallback into a build error instead of the default warning.
  - `eval.errors`, `eval.runtime` and `importLoaders` entries set to `undefined` now get their defaults as well.
  - A top-level plugin option set to `undefined` no longer replaces the value from the config file. With `outputMetadata: true` in the config file, the CLI now writes metadata without `--output-metadata`. If a plugin passes, for example, `classNameSlug` or `displayName` as `undefined`, the value from the config file now applies, which can change generated class names.

  `features` flags are merged as before.

- ced6f3c: Fix `Unexpected JSX expression` errors on `.js` dependencies that contain JSX. The eval broker's static-module check, barrel analysis, the `__wywPreval` export and CommonJS emit parsed code on their own and skipped the `.js` JSX fallback used by the rest of the pipeline. They now go through the shared parse cache, so they accept the same syntax and reuse an existing parse of the same code instead of parsing it again. `parseFile` also accepts JSX in `.js` files and still returns a fresh AST that the caller owns.

  Pipeline telemetry reports the internal parses as cached requests; `uncachedRequests` now counts only `parseFile` calls.

- df2c701: Stop repeating config-file discovery for every transformed module. The Vite plugin now passes one options object per environment, so normalized options are reused across files, and `loadWywOptions` remembers the discovered config file (or its absence) per working directory for adapters that still build options per module. A remembered config file that disappears is searched for again; a config file created after the first transform is picked up after a restart.
- 43a9d3e: Speed up CSS extraction for files with many styled components. The rules of all processors in a file are merged in place instead of copying the accumulated set for every processor, which scaled quadratically, and the Stylis preprocessor builds its plugin chain once per file instead of once per rule. The generated CSS is unchanged.
- d057bdb: Run the CommonJS emit of the transform stage only when its output is read. The stage converted every transformed root and dependency to CommonJS, but only the in-process `Module` evaluator reads that code; transforms that evaluate through the eval broker prepare their own code and never needed it. `Entrypoint.transformedCode` returns the same code as before, computed on first access. `EvaluatedEntrypoint.transformResultCode` of a cached entrypoint is now `null` unless that code was read before the module was evaluated; read `Entrypoint.transformedCode` instead. Both members are deprecated.
- b554719: Return root modules without processor imports before creating an entrypoint. A root that the Oxc shaker would handle, imports nothing mapped to a processor and has no `__wywPreval` export cannot produce artifacts, yet it previously ran the full preeval and prepare stages before the workflow discarded the result. The check reuses the parse cache; files ignored by `rules` or `extensions` keep their previous handling, and transforms with custom handlers still run the full pipeline. When another module depends on such a file, it is loaded from disk and analyzed on demand, as it already was whenever the importer was transformed first.
- f39ed31: Determine whether processor tags are referenced with a single walk per program instead of one walk per tag. Files with many styled components no longer scale quadratically in the preeval and collect passes.
- 34338ac: Treat TypeScript expression wrappers (`as`, `!`, `satisfies` and `<T>` assertions) as runtime code during dangerous-code removal. Browser globals reached through them, such as `(window as any).innerWidth` or `document!.body`, are now stubbed like a bare `window.innerWidth` instead of reaching build-time evaluation and failing with `window is not defined`. Members assigned through a wrapped `window` are recognized as browser globals too. Type-only positions such as annotations, generic arguments and `typeof` in types are still ignored.
- b67771d: Rewrite relative `url()` paths for `preprocessor: 'none'` when `outputFilename` is set, as the default Stylis preprocessor does. With `--preprocessor none`, the CLI now writes CSS whose relative `url()` paths point at the assets from the CSS file in `--out-dir`. Callers of `transform()` that pass `preprocessor: 'none'` together with `outputFilename` get the rewritten paths too. Bundler plugins do not set `outputFilename` and are not affected. A custom preprocessor function still gets the original paths.
- ffad22e: Validate processor classes when a tag is looked up. A processor module whose default export is not a class extending `BaseProcessor` is now skipped with a one-time warning that names the file, the tag and the export, instead of being treated as a processor (any function) and failing later, or being silently ignored (a missing default export). This warning will become an error in wyw-in-js 3.0. Processors built against a different copy of `@wyw-in-js/processor-utils` are still recognized.

  Resolve tag processors relative to the importing file. When different packages of a monorepo resolve different versions of a processor package, each importer now gets the processor (and the `wyw-in-js.tags` mapping) of the version it resolves, instead of the version that was looked up first.

- b775d3a: Fall back to JSON parsing when Oxc cannot allocate its raw-transfer buffer, and keep using JSON for subsequent parses. This fixes builds failing with `Array buffer allocation failed` on systems with limited allocation capacity.

  Report the switch through the parser debug namespace. Pipeline telemetry schema version 2 adds `rawTransferFallbackAttempts` and includes JSON retries in physical parser attempts and byte totals without inflating logical requests or errors.

- 274bf8e: Separate static processor results from executable evaluation artifacts. Fully resolved static roots now generate and prepare evaluation code only when execution is requested, avoiding unused pruning, tree-shaking, and CommonJS emission while preserving dependency tracking and runtime output.

  Reduce repeated AST traversals, source hashing, and line-array copying during the remaining transform stages.

- f7216c8: Fold a computed `require()` specifier during build-time evaluation only through `const` bindings, resolved in the scope where they are declared. Previously a reassigned `let` or `var` kept its initial value, so `let p = './a.js'; p = './b.js'; require(p)` loaded `./a.js`, and a variable shadowed inside a function or block could be read from an outer scope. Specifiers that cannot be proven constant now take the runtime `require()` fallback instead of folding to a wrong module.
- 192e441: Recover shared transform and evaluation caches as one transaction when a dependency graph is incomplete or a supersede storm is detected. Recovery now retires the complete cache epoch, clears completed and in-flight state, resets every evaluation broker that serves the cache, and gives stale concurrent transform attempts a fresh entrypoint and action context when they retry. The transform that detects a terminal supersede storm still reports that diagnostic. Late work from the retired epoch cannot publish into the rebuilt cache, while a bounded retry budget reports graphs that do not converge.

  Transforms that share a cache also hold a semantic cache-key lease for their full retry lifecycle. Compatible sessions can still run concurrently, while incompatible independent transform sessions are applied in FIFO order without clearing cache state underneath an active transform. A nested transform with incompatible cache semantics fails closed instead of waiting in a dependency cycle.

  Typed cache-recovery errors, codes, and guards are exported from `@wyw-in-js/transform` so integrations can identify failures without relying on error messages.

  Rollup now supplies separate graph-scoped identities for its resolver and dependency loader, allowing recursive dependency transforms to re-enter the same cache lease without losing Rollup's shared-cache handoff while keeping later Rollup graphs isolated.

  Parcel transforms now keep their transform cache and resolver-derived semantic session local to each asset lifecycle while sharing one detached evaluation runner across concurrent assets and disposing it when the batch settles. This preserves concurrent asset transforms without allowing asset-local resolver callbacks—or resolver configuration changes during watch mode—to rotate or reuse another asset's cache state, and avoids accumulating child processes.

- 48cf995: Fix the shaker hanging on minified bundles. In a function that runs when the module loads, many reassignments of a few short names form a dense alias graph, and resolving an alias walked every path of that graph, so the work grew exponentially. A minified polyfill bundle that did not finish within a minute now takes about 0.1 s. With the default `rules`, such files in `node_modules` are not shaken; a bundle vendored into the project or `rules` that shake `node_modules` could hit it. The shaken output does not change.
- a4c78c0: Keep a side-effect import of a file in evaluated code when `importOverrides` sets `mock` or `noShake` for it under its documented key, the root-relative path of the resolved file (for example `'./src/polyfill.ts'` for `import './polyfill'`). The shaker looked such overrides up only by the specifier as written and dropped the import. A kept import now runs during evaluation, or its mock does.
- 55d9925: Move helpers that adapters kept their own copies of into `@wyw-in-js/shared`: `stripQueryAndHash` and `parseRequest`, `isPlainObject`, `canonicalizeForHash`, `normalizeInputSourceMap`, and the CSS constants shared by the Next.js plugin and the Turbopack loader (`WYW_CSS_MODULE_EXTENSION`, `WYW_CSS_OUTPUT_QUERY`). Adapters and transform now import them. The Babel preset option checks and the Next.js config merging now accept plain objects created in another realm (for example by a `vm` context), as transform already did.
- be05359: Treat side-effect imports such as `import './polyfill'` as runtime imports when deciding whether a dependency module is statically evaluatable. Such modules are no longer widened to all exports during evaluation.

  Fall back to the `hybrid` eval strategy in every stage when `eval.strategy` is left undefined, for example `eval: { strategy: undefined }`. Previously the static resolver treated it as `execute` while the other stages used `hybrid`, so imported values that could be resolved statically were evaluated instead.

  Pass static resolution options through object spreads, so `{ ...helper() }` with a helper from `staticBindings` resolves statically like other helper calls.

- 29296bc: Treat `undefined` as a known value when statically evaluating template interpolations. Values such as `{ accent: undefined }`, `[undefined]`, `flag ? undefined : value` and calls with an `undefined` or `void 0` argument no longer stop static evaluation, so interpolations like `${theme.accent ?? 'red'}` resolve without build-time evaluation. The handling of `process.env` reads is unchanged.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.6.0
  - @wyw-in-js/shared@2.6.0

## 2.5.1

### Patch Changes

- ed2b607: Fix CSS source map line offsets for multi-line rules. The map generated by `@wyw-in-js/transform` placed every rule on its own line by index, which is wrong as soon as a rule spans several lines: a multi-line comment kept with `keepComments`, a backslash-newline string continuation, or `preprocessor: 'none'`. The generated line is now derived from the emitted CSS. In `@wyw-in-js/turbopack-loader`, wrapping selectors in `:global()` changes the line count (a split selector list duplicates its body, a multi-line selector collapses to one line), so the loader now remaps the generated lines of that map to the wrapped CSS. In query output mode the map is returned to Turbopack from the loader, which is the only way Turbopack picks up a CSS source map; it does not read `sourceMappingURL` comments.

  `@wyw-in-js/turbopack-loader` gains `source-map` as a runtime dependency for the rebuild. Sidecar output mode keeps the inline `sourceMappingURL` comment, which Turbopack ignores; only query mode reaches Turbopack. Turbopack itself drops loader source maps in production builds unless `productionBrowserSourceMaps` is enabled, so the map is visible in `next dev` and in builds with that flag.

## 2.5.0

### Minor Changes

- 2d589b5: Keep later static interpolations resolvable when opaque calls receive immutable primitive values or fresh containers built only from them. Specific calls and constructors can also be declared side-effect-free with a `/*#__PURE__*/` or `/*@__PURE__*/` annotation; static evaluation errors point to eligible call sites and show the exact placement.
- 50299a4: Add root-scoped pipeline counters to file reporter output without changing transform results.
- cf44565: Add evaluation broker, cache, preparation, and transport counters to file reporter output.
- 522df8b: Reuse the Turbopack eval child process across files without sharing resolver or transform-cache semantics between loader invocations. Switching resolver semantics now recreates the runner's VM context and clears its WyW-managed modules and broker caches while retaining the child process, so concurrent server/client transforms of the same file cannot resolve through each other's loader context or observe top-level globals created by the other's evaluated modules. Node built-ins, environment values, and external module instances remain process-scoped. Advanced integrations can opt into full cache, module, and VM-context reuse with a `resolverScopeKey` only when the complete transform and eval configuration, aliases, conditions, and compilation graph semantics match. Importer paths are also stripped of query and hash before deriving the resolve context.

### Patch Changes

- 59ab82d: Run actions and entrypoint lifecycle updates with the services of the transform run that created them, instead of the services captured when an entrypoint first entered a shared cache. This prevents reused entrypoints from applying an earlier importer's filename, source map, output path, warning handler, or event emitter to the current file. Nested actions inherit their parent's run services by default, while internal analysis actions can retain their intentionally isolated cache and telemetry scope.
- 08daf08: Keep answering resolve and load requests from a fire-and-forget dynamic import after its evaluation has finished. The eval broker scoped request liveness to the entrypoint that was active when the request arrived, so a `RESOLVE` sent right before `EVAL_RESULT` and delivered in the same stdout chunk was silently dropped once the eval completed. The runner then waited for that answer forever and the next load for the same semantic session never started, which surfaced as sporadic eval timeouts on busy machines. Liveness is now scoped by the semantic session (runner, session id, request epoch, services and cache generation); the next entrypoint still invalidates stale continuations through the request epoch.
- 1421841: Parsing is cheaper on large projects. Compatible parses on supported runtimes now receive Oxc ASTs via the raw-transfer buffer instead of JSON, parse results are shared across filenames with equivalent parser semantics and across compatible source types, and cache lookups no longer allocate whole-file key strings.
- 82ffa16: Reload invalidated evaluation modules even when their importing module's source is unchanged.
- d8e2903: Stop reporting a false `PrevalPayload disagreement` for `styled(X)` targets whose evaluated and static values describe the same selector chain. The hybrid evaluator spells a proven opaque component as a bare function stub, while the static resolver spells it as `null`; these representations are now treated as equivalent only for helpers that the static analysis identified as opaque and for matching generated `__wyw_meta` chains. Static precedence is unchanged, and malformed metadata, extra value fields, or genuine selector drift are still reported.
- 4aaea17: Prevent an unbounded supersede loop from growing a bundler process until it runs out of memory without weakening dependency invalidation. If an entrypoint replacement is evicted while it is still processing, retain the last complete dependency snapshot. When no complete graph exists, keep invalidating conservatively and restart transform and evaluation caches before rebuilding, so a warm evaluated module can never hide a changed transitive dependency.

  As a final fail-closed safeguard, stop more than 100 identical-source, non-widening supersedes within a true sliding 10 second window with a diagnostic error. Unchanged retries remain blocked instead of reusing stale output; the guard resets after a successful transform, a real source edit, or a quiet window, and cleans up inactive filename counters.

- Updated dependencies
  - @wyw-in-js/processor-utils@2.5.0
  - @wyw-in-js/shared@2.5.0

## 2.4.4

### Patch Changes

- 155d867: Treat opaque calls as capability-bounded during mutation analysis, keeping later static interpolations eligible when direct imported member arguments resolve to immutable primitives. Calls can still invalidate object-valued arguments; ambient writes through globals, closures, or the callee's own imports remain the application author's responsibility.

## 2.4.3

### Patch Changes

- 00eb7c3: Preserve resolved transform dependency paths so the Turbopack loader can register them without resolving package specifiers a second time.

## 2.4.2

### Patch Changes

- 73f5ed6: Bound OXC invocation analysis and conservatively retain statement-local effects when callable provenance exceeds its work budget.
- 1dbff79: Include extracted CSS rules in transform metadata.
- aefa541: Avoid expanding direct imported calls through the opaque imported-result callable cohort during OXC shaking.
- 2898739: Fix an `Unexpected module status 0` assertion thrown while evaluating a re-export barrel that the broker had to take over. When a barrel's native load fails part-way — for example because one of its re-exported siblings is an unsupported asset — Node's ESM registry is left holding an uninstantiated job for the children that were already resolved during linking. The runner then loaded those children with a synchronous `require()`, which trips Node's require-ESM bridge assertion, and that failed `require()` also poisons the entry for any later `import()`, so it cannot be retried. External modules reached through an `import` or `dynamic-import` edge are now loaded with `import()` instead, while JSON and native `.node` assets stay on `require()`. `eval.require` policy and its `require-fallback` diagnostic still apply to those loads, CommonJS externals keep exposing exports that are assigned dynamically (which `import()` alone cannot see), and Node builtin imports continue through the existing builtin path.
- 12cbf6d: Handle compact `:global()` values in animation declarations.
- 201aa13: Preserve CSS-producing module imports with execute evaluation.

## 2.4.1

### Patch Changes

- f1a3a2e: Preserve serializable fields of evaluated objects when unrelated nested fields cannot cross the eval IPC boundary, and prioritize processor metadata before treating objects as CSS data. Unsupported nested fields remain strict errors when accessed, while direct unsupported values are still rejected.
- aa5ec73: Fix a broker/runner cache desync error thrown for the first eval-time load of a module that legitimately shakes down to zero runtime bytes (e.g. a types-only module reached through a barrel's `export *`). The broker previously used an empty `code` string to mean both "here is real, empty content" and "nothing to ship, reuse your cache," so genuinely empty modules were misread as the latter and rejected by the runner on first load. `code` is now omitted from the LoadResult when nothing should be shipped, and only that omission is treated as a signal to reuse a cached variant.
- 349e39b: Include named and wildcard re-export edges (`export { x } from './y'`, `export * from './y'`) in the eval import map, and compute that map for ignored (verbatim-shipped) modules too instead of always returning `null`. The compiled code for a re-exporting barrel keeps these statements verbatim — a wildcard target can't be selectively pruned without knowing its exports — but the import map built from it previously only tracked `import` declarations. Downstream `only`-merging could silently reuse a narrower cached variant of the re-exported target than the barrel actually needs, dropping exports a consumer reaches only through the barrel. Eval preparation and the shaker now share the same import-map conversion so those dependency views cannot diverge again.
- 3c260a5: Stop repeatedly invalidating cached transforms after an unchanged dependency entrypoint is evicted. Retain a lightweight dependency graph snapshot so transitive file changes are still detected without keeping the full entrypoint alive.
- e525ac6: Preserve static values when processor expressions are nested inside opaque wrappers. Mutation analysis now projects their eval-time replacements through surrounding containers while retaining hazards from other wrapper inputs and processor interpolations.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.4.1

## 2.4.0

### Minor Changes

- 8eb2759: Resolve statically imported values through complete object and array destructuring patterns.

### Patch Changes

- a41083a: Keep interpolation values evaluator-owned when `eval.strategy` is set to `execute`.
- 30a7b3b: Preserve static values and processor replacements when runtime-only component code is removed during evaluation. Separate evaltime and runtime processor paths so removed code cannot poison static analysis, and reuse their shared analysis across both phases.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.4.0
  - @wyw-in-js/shared@2.4.0

## 2.3.1

### Patch Changes

- b222196: Preserve valid Vite React Fast Refresh modules when processor replacements add build-time imports.

## 2.3.0

### Minor Changes

- 8d69b74: Processor manifests can now declare `preeval-call` semantics: the manifest
  points at the package's own preeval module and export, and when every call
  input is statically known the transform invokes that function with the
  resolved arguments — the processor's static value becomes the exact value
  the eval path would have produced.

      "semantics": {
        "kind": "preeval-call",
        "module": "./preeval-runtime.js",
        "export": "preevalCss"
      }

  This keeps processors with dual-domain values (a runtime class string vs a
  structured eval-time descriptor) on a single source of truth instead of
  re-encoding their value logic in the engine's declarative vocabulary. The
  module resolves relative to the manifest, results must be plain
  serializable data, and any load failure, thrown error, or non-serializable
  result falls back to the eval path with full diagnostics. Older engines
  treat the unknown kind as no semantics and stay on the JS implementation
  path.

### Patch Changes

- Updated dependencies
  - @wyw-in-js/processor-utils@2.3.0
  - @wyw-in-js/shared@2.3.0

## 2.2.0

### Minor Changes

- 7cded5b: Static-first processor pipeline: processor parameters that are statically
  analyzable are now computed by the transform and passed to processors
  directly, without executing modules at build time.

  - The transform builds a per-file static plan before processor scheduling.
    Literals, constant objects, enum-like exports, re-export chains, and
    processor-produced values that can be proven statically are resolved ahead
    of time; everything else falls back to the eval path with unchanged output.
  - Processor packages can point a `wyw-in-js.tags` entry at a JSON manifest
    (`{ "version": 1, "name": "...", "implementation": "./processor.js",
"semantics": { ... } }`). Declarative semantics (`css-template`,
    `styled-target`, `style-object-call`, `css-var-call`,
    `token-contract-call`, `class-name-call`) let the pipeline compute a
    processor's static value — including for imports of that value in other
    files — while the JS processor implementation stays the authoritative
    source of artifacts, diagnostics, and runtime replacement.
  - Modules whose processor inputs are fully static are no longer executed
    during evaluation, so their module-level side effects no longer run at
    build time.
  - Evaluation results now travel as a single structured `PrevalPayload`. If
    you implement custom workflow handlers: the internal `eval` action now
    yields `PrevalPayload | null` (previously `[ValueCache, string[]] | null`)
    and `collect` receives `{ prevalPayload }` (previously `{ valueCache }`).

  Emitted CSS — class-name hashes, selector text, rule content — and
  diagnostics are unchanged. Rule declaration order is not guaranteed and may
  shift in rare cases.

### Patch Changes

- Updated dependencies
  - @wyw-in-js/processor-utils@2.2.0
  - @wyw-in-js/shared@2.2.0

## 2.1.6

### Patch Changes

- 3932f6c: Preserve aliased export bindings during preevaluation when their source depends on browser-only globals.

## 2.1.5

### Patch Changes

- ff60699: Fix memory retention in webpack watch mode by clearing completed transform action graphs and avoiding cached loader context references.

## 2.1.4

### Patch Changes

- 32be9b7: Preserve module-level bindings that are referenced before their declaration when runtime cleanup removes CSS-only dependencies.

## 2.1.3

### Patch Changes

- 4c30180: Fix build-time evaluation for styled runtime wrappers that attach symbol-keyed metadata.

## 2.1.2

### Patch Changes

- 987207c: Fix eval runner crashes when external ESM packages import CSS or other assets from node_modules.

## 2.1.1

### Patch Changes

- d4f6d2b: Improve `eval.strategy: "static"` failure diagnostics. Errors now lead with the source expression the developer wrote (e.g. `themeVars.panelBg`) instead of bare `_exp` codegen placeholders, surface the specific per-value reason the resolver determined (unanalyzable import, non-serializable value, missing/undefined export, or runtime function call), and group values by shared cause with `(×N)` dedupe so a real build no longer prints hundreds of near-identical low-signal lines.

## 2.1.0

### Minor Changes

- cfe67d4: Add a typed `processors` option channel for processor package options.

### Patch Changes

- 644183d: Fix Oxc parsing for `.js` files that contain JSX before downstream JSX transforms run.
- 3f05651: Relax OXC dependency ranges to accept compatible versions newer than the tested minimum.
- ca2d7e6: Allow bundler adapters to provide loaded dependency source during evaluation.

  The Rollup adapter now loads resolved dependencies through Rollup before WyW falls back to reading source from disk. This keeps evaluation aligned with earlier Rollup plugins, including TypeScript transforms, when imported values are needed for CSS extraction.

- Updated dependencies
  - @wyw-in-js/processor-utils@2.1.0
  - @wyw-in-js/shared@2.1.0

## 2.0.2

### Patch Changes

- 246006b: Fix static evaluation of object member interpolations when sibling object properties contain same-file processor templates.

## 2.0.1

### Patch Changes

- f186b4c: Avoid extracting duplicate CSS rules for same-file processor bindings that are referenced from another processor template inside a local scope.

## 2.0.0

### Major Changes

- 2524aa4: Release WyW-in-JS v2.

  The v2 release moves the published packages to an ESM-only, Oxc-backed transform and evaluation pipeline and requires Node.js >= 22.0.0.

  Breaking changes and migration notes from v1:

  - CommonJS package entrypoints were removed. Migrate configs and tooling to ESM (`import()` / `.mjs`).
  - The transform path now uses Oxc for parsing, analysis, pre-evaluation rewrites, shaking, collection, and code generation. `@wyw-in-js/babel-preset` remains available as a deprecated compatibility wrapper around the Oxc pipeline.
  - Build-time evaluation now runs through the async ESM evaluator (`vm.SourceTextModule` + runner RPC).
  - The default value resolver is `eval.strategy: "hybrid"`: WyW tries static-first resolution for provable values and falls back to evaluator execution for values that still need runtime module evaluation. Use `eval.strategy: "execute"` for evaluator-only compatibility, or `eval.strategy: "static"` to reject evaluator fallback.
  - The previous top-level `evaluate` option is replaced by `eval.strategy`.
  - Eval IPC and config handling are stricter: unsupported `__wywPreval`, `eval.globals`, and inline non-serializable preset/plugin options now fail with explicit migration errors instead of being silently coerced.
  - `require()` inside eval follows the configured `eval.require` fallback behavior (`warn-and-run`, `error`, or `off`).
  - CSS rule emission order can differ from v1 for equivalent extracted rule sets because the static-first/Oxc pipeline can process preserved imports and rules in a different order. Projects that rely on cascade ties between generated rules should make precedence explicit in selector specificity, composition, or source structure.

  Migration guide: https://wyw-in-js.dev/migration/v2

### Minor Changes

- 2524aa4: Add native Oxc-backed import resolution for build-time evaluation.

  Hybrid eval resolution now tries a custom resolver first, then native resolution, then the bundler resolver. Native resolution is powered by `oxc-resolver`, discovers `tsconfig.json` by default, and receives static string aliases from Vite, esbuild, webpack, and Next Turbopack integrations while preserving explicitly configured `oxcOptions.resolver.alias` entries.

- 2524aa4: Expose the public Oxc configuration surface used by the v2 transform path.

  This introduces `oxcOptions` and per-rule `EvalRule.oxcOptions` so projects and bundler integrations can configure parser, transform, and resolver behavior for the Oxc-backed pipeline.

- 2524aa4: Add a supported processor diagnostics API that lets library-owned processors emit structured non-fatal warnings through WyW.

  This adds:

  - `BaseProcessor.addDiagnostic()` and typed diagnostics helpers in `@wyw-in-js/processor-utils`
  - normalized `diagnostics` output from `@wyw-in-js/transform`
  - diagnostics reporting in `@wyw-in-js/vite` and `@wyw-in-js/cli`

  Existing hard failures and metadata sidecar behavior stay intact.

- 2524aa4: Enable static-first value resolution by default with `eval.strategy: "hybrid"`.

  WyW can now resolve many imported literals, fixed objects, compiled TypeScript enum objects, zero-argument helper returns, compound component aliases, processor metadata values, and static metadata helper chains without starting the evaluator or loading the full module graph.

  The default `hybrid` mode keeps evaluator fallback for values that are not statically provable. Use `eval.strategy: "execute"` for evaluator-only compatibility and `eval.strategy: "static"` to reject fallback.

  Add `staticBindings` config for declaring additional statically-known imported values and pure helper functions.

- 2524aa4: Add an optional processor static evaluation contract. Processors can now describe statically known values as serializable values, class names, selector chains, runtime callbacks, opaque components, or unresolved values with reasons.

  The transform static evaluator now consumes this contract before falling back to legacy eval-time replacement metadata, so processors can provide their own static semantics without relying on transform-specific metadata shapes.

- 2524aa4: Add opt-in metadata manifest output across `@wyw-in-js/shared`, `@wyw-in-js/transform`, `@wyw-in-js/vite`, and `@wyw-in-js/cli`.

  When `outputMetadata` is enabled:

  - `@wyw-in-js/transform` now returns normalized, public metadata alongside the existing transform result.
  - `@wyw-in-js/vite` emits `.wyw-in-js.json` sidecar assets during build.
  - `@wyw-in-js/cli` writes matching `.wyw-in-js.json` sidecar files and supports an `--output-metadata` flag.

  This keeps default JS/CSS output unchanged while exposing stable metadata artifacts for CLI, Vite, and transform consumers.

### Patch Changes

- 2524aa4: Add optional JSONL debug output for evaluator payloads and transform perf spans.

  `eval-files.jsonl` records shipped evaluator code and serialized or stringified value details. `perf-spans.jsonl` records transform perf spans so evaluator and transform costs can be analyzed alongside action, dependency, and entrypoint logs.

- 2524aa4: Improve evaluator diagnostics and recovery for transient missing imports.

  Missing imports during evaluation now report the importing file, requested specifier, resolved path, and original error cause. The evaluator also evicts modules left in failed VM states and refreshes broker-side load tracking, so a subsequent evaluation can recover after the missing file is created instead of rethrowing stale module status errors.

- 2524aa4: Stabilize the v2 Oxc-backed transform and evaluator path for v1-compatible output.

  This covers import/order preservation, export shaking, CommonJS and live-binding emit, runtime source map composition, processor-added imports, hoisted template dependencies, React wrapper handling, Node 22 parse compatibility, dependency graph cache invalidation, and hot-path parse/cache performance.

- Updated dependencies
  - @wyw-in-js/processor-utils@2.0.0
  - @wyw-in-js/shared@2.0.0

## 2.0.0-alpha.2

### Patch Changes

- ccaf03e: Improve transform performance by caching OXC visitor keys, reusing cleanup parses, bypassing disabled emitter instrumentation, and updating OXC packages.

## 2.0.0-alpha.1

### Minor Changes

- 4fce392: Rename the eval resolver mode from `node` to `native` and resolve native eval imports with `oxc-resolver`. Hybrid eval resolution now tries the custom resolver, then native resolution, then the bundler resolver.

  Native eval resolution now discovers `tsconfig.json` by default. Vite, esbuild, webpack, and Next Turbopack integrations forward static string aliases from their bundler config into native resolver options, while preserving explicitly configured `oxcOptions.resolver.alias` entries.

- 0b44ada: Add an optional processor static evaluation contract. Processors can now describe statically known values as serializable values, class names, selector chains, runtime callbacks, opaque components, or unresolved values with reasons.

  The transform static evaluator now consumes this contract before falling back to legacy eval-time replacement metadata, so processors can provide their own static semantics without relying on transform-specific metadata shapes.

### Patch Changes

- 32cdb0b: Add optional eval payload debug JSONL output, including shipped code and serialized or stringified value details for log analysis.
- dc4e7f0: Improve evaluation diagnostics and recovery for transient missing imports.

  Missing imports during evaluation now report the importing file, requested specifier, resolved path, and original error cause. The evaluator also evicts modules left in failed VM states and refreshes broker-side load tracking, so a subsequent evaluation can recover after the missing file is created instead of rethrowing stale module status errors.

- df797cd: Lower explicit resource management syntax in ESM build output so the v2 package
  can be parsed on Node 22. The previous v2 alpha build left raw
  `using abortSignal` declarations in `@wyw-in-js/transform` ESM artifacts.
- a227252: Add `perf-spans.jsonl` to debug output so transform perf spans can be analyzed alongside action, dependency, and entrypoint logs.
- cb47dc2: Treat React `forwardRef` and `memo` as default code-remover HOCs, and inline same-file null component bases during Oxc static import value resolution.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.0.0-alpha.1
  - @wyw-in-js/shared@2.0.0-alpha.1

## 2.0.0-alpha.0

### Major Changes

- bd2a46a: WyW-in-JS packages are now ESM-only and require Node.js >= 22.0.0.

  Breaking changes in v2:

  - CJS `require()` package entrypoints were removed; migrate configs/tooling to ESM (`import()` / `.mjs`).
  - Eval moved to the async ESM runner-based pipeline (`vm.SourceTextModule` + broker RPC), which is now the default path in v2.
  - Eval IPC and Babel preset config handling are stricter:
    - unsupported values in `__wywPreval` now fail explicitly instead of being silently coerced through JSON
    - function-valued preset/plugin options are supported when loaded from config files, while inline non-serializable options now error with migration guidance
    - `eval.globals` encoding and invalidation are more predictable and reject unsupported values earlier
  - `require()` inside eval now follows fallback semantics controlled by `eval.require` (`warn-and-run` / `error` / `off`).

  This release also updates the published bundler integrations, adapter coverage,
  and migration/docs around the v2 evaluator contract, and includes cache and
  warm-runner reuse fixes to keep the new evaluator on the expected performance
  path.

  Migration guide: https://wyw-in-js.dev/migration/v2

- d553b68: Complete the v2 Oxc migration across the core transform and evaluator pipeline.

  This cutover moves the runtime transform path to the Oxc-backed implementation, including module analysis, preeval rewrites, dangerous-code removal, processor application, template dependency extraction, shaker, collect, emit, and the async ESM evaluator flow.

  The public configuration contract is now Oxc-first, with `oxcOptions`, `EvalRule.oxcOptions`, and the `hybrid` resolver mode available across the updated packages. Processor integrations now rely on the engine-neutral `AstService` surface, and the migration includes cache, concurrency, and hot-path performance fixes needed to keep downstream behavior stable after the cutover. `@wyw-in-js/babel-preset` stays available only as a deprecated compatibility wrapper around the Oxc pipeline.

### Minor Changes

- 7754792: Expose the public Oxc configuration surface for the v2 transform path.

  This introduces `oxcOptions`, per-rule `EvalRule.oxcOptions`, and the opt-in `hybrid` eval resolver mode contract used by the Oxc-first pipeline. The default resolver remains `bundler`.

- 69004e7: Add a supported processor diagnostics seam that lets library-owned processors emit structured non-fatal warnings through WyW.

  This adds:

  - `BaseProcessor.addDiagnostic()` and typed diagnostics helpers in `@wyw-in-js/processor-utils`
  - normalized `diagnostics` output from `@wyw-in-js/transform`
  - diagnostics reporting in `@wyw-in-js/vite` and `@wyw-in-js/cli`

  Existing hard failures and metadata sidecar behavior stay intact.

- 1a72b47: Inline statically resolvable imported literals, fixed objects, compiled TypeScript enum objects, zero-argument helper returns, compound component alias metadata, same-module and post-declaration alias metadata, primitive processor metadata, and static metadata helper chains during Oxc pre-evaluation. Static-first value resolution is enabled by default with `eval.strategy: "hybrid"`, while `eval.strategy: "static"` rejects evaluator fallback.

  Cache per-file static metadata pre-evaluation results so multiple static exports from the same module do not repeat the same processor pre-evaluation work.

- 69004e7: Add opt-in metadata manifest output across `@wyw-in-js/shared`, `@wyw-in-js/transform`, `@wyw-in-js/vite`, and `@wyw-in-js/cli`.

  When `outputMetadata` is enabled:

  - `@wyw-in-js/transform` now returns normalized, public metadata alongside the existing transform result.
  - `@wyw-in-js/vite` emits `.wyw-in-js.json` sidecar assets during build.
  - `@wyw-in-js/cli` writes matching `.wyw-in-js.json` sidecar files and supports an `--output-metadata` flag.

  This keeps default JS/CSS output unchanged while exposing stable metadata artifacts for CLI, Vite, and transform consumers.

### Patch Changes

- d553b68: Fix several remaining Oxc parity gaps around processor-added imports, hoisted template dependencies, CommonJS export analysis, runtime source map composition, and live-binding CommonJS emit behavior.
- Updated dependencies
  - @wyw-in-js/processor-utils@2.0.0-alpha.0
  - @wyw-in-js/shared@2.0.0-alpha.0

## 1.0.8

### Patch Changes

- b416a98: Avoid unnecessary reexport expansion for `__wywPreval`-only entrypoints and isolate cached action trees per resolver context to prevent concurrent transform crashes.
- 33e4abf: Revalidate evaluated dependencies against disk during entrypoint freshness checks, and rethrow non-missing filesystem errors instead of treating them as cache invalidations.
- 21ecabf: Handle deleted or renamed dependency files during cache invalidation without swallowing unrelated filesystem errors.
- ba60b51: Add Vite 8 support without dropping Vite 5-7 compatibility, and fix destructured binding evaluation in `@wyw-in-js/transform` on newer Babel versions.

## 1.0.7

### Patch Changes

- 8158b6b: Coalesce `only` updates while a transform is already in flight so expanding export requests does not repeatedly restart the same entrypoint work.
- 6b1a996: Distinguish fully rewritten barrel sources from partial fallbacks during barrel import rewriting and annotate dependency reporting with rewrite phases so post-rewrite graphs are easier to interpret.
- 6a44e71: Extend barrel import rewriting to optimize passthrough exports in mixed modules while preserving fallback imports for local exports that still need the original barrel.
- 2a7b534: Keep invalidation-only dependencies for rewritten barrel imports out of normal dependency merging so optimized imports no longer need `noShake` as much to avoid repeated dependency churn.
- 7a2ec2e: Optimize pure re-export barrel files by caching barrel manifests and rewriting imports to leaf modules before CommonJS emission. This avoids repeated `only` supersede churn on large barrel files while preserving existing runtime behavior for non-optimized paths.
- c0497c3: Fix the transform shaker so exports pruned from output can still remain as local declarations when surviving code depends on them, including chained references, enums, and mixed variable export declarations.
- 26e85ef: Fix transform cache invalidation so entrypoints are evicted when direct or transitive dependencies change, preventing stale eval results from being reused across rebuilds.
- 225d70d: Add support for custom `conditionNames` during eval-time fallback resolution so transform can honor package export conditions in monorepo development setups, while keeping extension retry limited to extensionless subpath requests.
- 6daea8c: Invalidate cached barrel analysis when leaf export sets change, so warm rebuilds do not reuse stale rewritten `export *` output.
- 4fbbd20: Reuse already resolved leaf dependencies after barrel import rewriting so mixed-barrel optimization avoids re-resolving generated direct imports during the rewritten resolve pass.
- e9999e8: Avoid retrying extension guesses for scoped package roots when `conditionNames` is enabled.
- Updated dependencies
  - @wyw-in-js/processor-utils@1.0.5
  - @wyw-in-js/shared@1.0.5

## 1.0.6

### Patch Changes

- 038bf35: Strip Vite React Refresh helpers (`$RefreshReg$`/`$RefreshSig$`) when they are injected as local functions by `@vitejs/plugin-react@5.1.x`, preventing unintended code execution during eval.
- 9142eac: Fix processor skip handling to accept `Symbol('skip')` by description (instead of object identity), and warn once when the symbol identity mismatches `BaseProcessor.SKIP` to help diagnose duplicated dependencies.

## 1.0.5

### Patch Changes

- 3dec017: Fix cache invalidation storms when loader-provided code differs from filesystem code, keep the Vite resolver stable across repeated `configResolved` calls, and avoid eagerly walking dynamic import targets during eval-only runs (prevents `action handler is already set` and improves build performance on large projects).
- a936749: Drop Node.js <20 support (Node 18 is EOL).

  Note: WyW `1.0.0` already effectively required Node 20 in practice; this change makes the support policy explicit and
  aligns docs/CI accordingly.

  If DOM emulation is enabled (`features.happyDOM`), but `happy-dom` cannot be loaded via `require()` (ESM-only), WyW will
  fall back to running without DOM and print a one-time warning with guidance.

- 37d15aa: Fix Babel plugin/preset merging when keys are absolute paths from pnpm store (`node_modules/.pnpm/...`) so different packages don't get treated as duplicates.
- 9e08238: Fix cache invalidation when a file is first read from the filesystem and later provided by a bundler/loader, preventing stale transforms and related Vite build/dev issues.
- 3dec017: Add opt-in warnings to help identify dynamic and slow imports processed during prepare stage, with an `importOverrides.mock` hint for faster evaluation. Also support minimatch patterns in `importOverrides` keys to override groups of imports.
- Updated dependencies
  - @wyw-in-js/processor-utils@1.0.4
  - @wyw-in-js/shared@1.0.4

## 1.0.4

### Patch Changes

- Updated dependencies
  - @wyw-in-js/processor-utils@1.0.3
  - @wyw-in-js/shared@1.0.3

## 1.0.3

### Patch Changes

- a7ece53: Improve eval error diagnostics: when build-time evaluation fails due to browser-only globals (e.g. `window`), include a hint about using `importOverrides` / moving runtime-only code out of evaluated modules.
- d45b9bd: When expanding `export * from` to named re-exports, never include `default` (ESM export-star semantics). This avoids invalid code like duplicate default exports.
- f45e458: Fix shaker crash when removing anonymous default exports like `export default function() {}`.

## 1.0.2

### Patch Changes

- Bump versions
- Updated dependencies
  - @wyw-in-js/processor-utils@1.0.2
  - @wyw-in-js/shared@1.0.2

## 1.0.1

### Patch Changes

- 5882514: Fix publishing so released packages don't contain `workspace:*` dependency ranges (npm install compatibility).
- Updated dependencies
  - @wyw-in-js/processor-utils@1.0.1
  - @wyw-in-js/shared@1.0.1

## 1.0.0

### Major Changes

- 94c5efa: Release **1.0.0** introduces no breaking changes compared to previous releases.

  This release establishes a stable baseline for future development, including upcoming releases focused on performance
  and build-time optimizations.

### Minor Changes

- 62fef83: Fix shaker keeping unused imports in eval bundles (named/namespace/side-effect imports), which could trigger build-time evaluation crashes (e.g. `@radix-ui/react-tooltip`).

  `@wyw-in-js/shared` now passes `importOverrides`/`root` through the evaluator config so the shaker can keep or mock side-effect imports when configured.

  Note: eval bundles for `__wywPreval` now drop `import '...';` side-effect imports by default, to avoid executing unrelated runtime code in Node.js during build. If you rely on a side-effect import at eval time, keep it or stub it via `importOverrides`:

  - `{ noShake: true }` to keep the import (and disable tree-shaking for that dependency).
  - `{ mock: './path/to/mock' }` to redirect the import to a mock module.

### Patch Changes

- 7144b0c: Fix Babel TypeScript transform crashing on `declare` class fields by ensuring `allowDeclareFields` is enabled when using the TypeScript preset/plugin.
- 0477b30: Fix export detection for array destructuring declarations (e.g. `export const [B] = ...`).
- fad6207: Fix config merging with `@babel/core@7.25.7` by avoiding `babel-merge`'s `resolvePreset` regression.
- c26b337: Bump `happy-dom` dependency to `^20.1.0`.
- 485fd7d: Preserve cached exports when evaluating only missing imports to avoid re-running unused code.
- 83d8915: Normalize multi-keyword `display` values (e.g. `flex inline`) before Stylis prefixing to avoid malformed CSS output.
- 265a8d7: Fix `evaluate: true` export caching so additional export requests don’t combine exports from different module executions.
- 9715eee: Fix `export * from` being dropped when the reexport target is ignored (e.g. via `extensions`).
- 45ef60a: Fix missing CSS emission for tags inside named function expressions (e.g. `export const a = function a() { return css\`\`; }`).
- 908968b: Avoid emitting `/*#__PURE__*/` on non-call/new expressions to prevent Rollup warnings during builds.
- d2f5472: Fix shaker removing referenced bindings when dropping unused exports (e.g. object shorthand `{ fallback }`).
- 06e80fb: Fix stale imported object exports during incremental rebuilds when `features.globalCache` is enabled.
- c024a34: Avoid repeated evaluator re-runs for large, statically evaluatable modules by promoting them to wildcard `only` on first entrypoint creation.
- fcb118a: Add a `keepComments` option for the stylis preprocessor to preserve selected CSS comments.
- 64b7698: Prevent concurrent transforms from reusing cached actions with different handler instances by stabilizing resolvers across bundlers.
- d4cefc9: Avoid leaving empty Promise callbacks when dangerous globals are removed.
- 485fd7d: fix: drop unused imports when named and default exports share a binding
- ac44dcc: Avoid retaining unused import specifiers during shaking so eval doesn't load unrelated deps.
- 782e67f: Drop property assignments on shaken exports so eval doesn't touch Storybook globals.
- 870b07b: Handle unknown/dynamic import specifiers without transform-time crashes, add `importOverrides` (mock/noShake/unknown policy), and emit a deduped warning only when eval reaches Node resolver fallback (bundler-native where possible).
- 26ec4a3: Fix handling of import resource queries (e.g. `?raw`, `?url`) to avoid crashes and allow minimal eval-time loaders.
- 2a8ab79: Extend `tagResolver` with a third `meta` argument (`sourceFile`, `resolvedSource`) so custom tag processors can be resolved reliably.
- 4c268ad: Support Vite's `import.meta.env.*` during build-time evaluation.
- Updated dependencies
  - @wyw-in-js/processor-utils@1.0.0
  - @wyw-in-js/shared@1.0.0

## 0.8.1

### Patch Changes

- 691f946: Handle Vite virtual modules like `/@react-refresh` without filesystem lookups to prevent ENOENT in dev.
- b33ed9c: fix(transform): guard cache entries missing initialCode (#144)
- fcfdf52: Avoid infinite recursion when encountering import cycles while invalidating the cache.
- Updated dependencies [7321fd3]
- Updated dependencies [fcfdf52]
  - @wyw-in-js/processor-utils@0.8.1
  - @wyw-in-js/shared@0.8.1

## 0.8.0

### Minor Changes

- 4212218: chore: bump happy-dom to 20.0.10

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@0.8.0
  - @wyw-in-js/processor-utils@0.8.0

## 0.7.0

### Minor Changes

- 168341b: New option `prefixer` that allows disabling the built-in CSS-prefixed.
- 58da575: Ensure cache invalidates correctly when dependency content changes.

### Patch Changes

- Updated dependencies
- Updated dependencies [58da575]
  - @wyw-in-js/processor-utils@0.7.0
  - @wyw-in-js/shared@0.7.0

## 0.6.0

### Minor Changes

- 4c0071d: Configurable code remover can detect and remove from evaluation HOCs and components with specific explicit types.

### Patch Changes

- fc07b6b: The check for unsupported dynamic imports has been moved to the evaluation stage. We don't want to fail if this import is unreachable during evaluation. Fixes #126.
- Updated dependencies [4c0071d]
  - @wyw-in-js/shared@0.6.0
  - @wyw-in-js/processor-utils@0.6.0

## 0.5.5

### Patch Changes

- 830d6df: chore: bump happy-dom to 13.10.1
- fcfc357: chore: bump happy-dom to 14.12.3
- 81bcb65: chore: bump happy-dom to 15.11.0
- Updated dependencies [6bd612a]
  - @wyw-in-js/shared@0.5.5
  - @wyw-in-js/processor-utils@0.5.5

## 0.5.4

### Patch Changes

- 3cadae5: Support for @media selectors inside :global selectors.
- Updated dependencies
  - @wyw-in-js/shared@0.5.4
  - @wyw-in-js/processor-utils@0.5.4

## 0.5.3

### Patch Changes

- 21f175c: Pass `extensions` option to processors
- Updated dependencies [21f175c]
- Updated dependencies
  - @wyw-in-js/processor-utils@0.5.3
  - @wyw-in-js/shared@0.5.3

## 0.5.2

### Patch Changes

- Updated dependencies
- Updated dependencies [9096ba1]
  - @wyw-in-js/shared@0.5.2
  - @wyw-in-js/processor-utils@0.5.2

## 0.5.1

### Patch Changes

- cd7b7f0: Allow conditional usage of WeakRef in Module evalutation through a new feature flag `useWeakRefInEval`
- Updated dependencies
  - @wyw-in-js/shared@0.5.1
  - @wyw-in-js/processor-utils@0.5.1

## 0.5.0

### Minor Changes

- Bump versions

### Patch Changes

- 9d7cb05: Fix an issue when some animation names are not suffixed.
- Updated dependencies [aa1ca75]
  - @wyw-in-js/processor-utils@0.5.0
  - @wyw-in-js/shared@0.5.0

## 0.4.1

### Patch Changes

- 399d5b4: Optimised processing. Up to 2 times faster detection of template literals.
- 3a494ef: Found out that an object spread can be extremely slow. getTagProcessor now works 10 times faster.
- Updated dependencies
  - @wyw-in-js/shared@0.4.1
  - @wyw-in-js/processor-utils@0.4.1

## 0.4.0

### Minor Changes

- 8eca477: Keyframes are now scoped by default. This behaviour can be changed by `:global()`: `@keyframes :global(bar) {…}`, `animation-name: :global(bar);`.

### Patch Changes

- edf8c81: Fix support of :global() selector in nested rules (fixes #42)
- Updated dependencies [c1a83e4]
- Updated dependencies
- Updated dependencies [0af626b]
  - @wyw-in-js/shared@0.4.0
  - @wyw-in-js/processor-utils@0.4.0

## 0.3.0

### Minor Changes

- e2c567a: Export findIdentifiers in main index file

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@0.3.0
  - @wyw-in-js/processor-utils@0.3.0

## 0.2.3

### Patch Changes

- ec051b7: feat: add stylis plugin to handle ":global()"
- 769653f: Sometimes, usages of variables survive the shaker even when their bindings are removed. Fixed.
- Updated dependencies
  - @wyw-in-js/shared@0.2.3
  - @wyw-in-js/processor-utils@0.2.3

## 0.2.2

### Patch Changes

- e1701d5: Fix the regression from callstack/linaria#1373 that messed up with namespaces in CSS.
- 740e336: Fix regression from #19 that kills some exports.
- a8e5da0: Improved shaker strategy for exports fixes some of `undefined` errors.
- Updated dependencies
  - @wyw-in-js/shared@0.2.2
  - @wyw-in-js/processor-utils@0.2.2

## 0.2.1

### Patch Changes

- Bump versions
- Updated dependencies
  - @wyw-in-js/shared@0.2.1
  - @wyw-in-js/processor-utils@0.2.1

## 0.2.0

### Minor Changes

- ca5c2e7: All Linaria-related things were renamed.

### Patch Changes

- 4b869aa: Fixtures generator and enhanced support of different transpilers.
- Updated dependencies [ca5c2e7]
  - @wyw-in-js/processor-utils@0.2.0
  - @wyw-in-js/shared@0.2.0

## 0.1.1

### Patch Changes

- 6f8ae08: Plugin for Rollup.
- Updated dependencies
  - @wyw-in-js/shared@0.1.1
  - @wyw-in-js/processor-utils@0.1.1

## 0.1.0

### Minor Changes

- 02973e1: `@linaria/webpack5-loader` has been moved and renamed into `@wyw-in-js/webpack-loader`. Support for Webpack 4 has been dropped.
- e02d5d2: `@linaria/babel-preset` and `@linaria/shaker` have been merged into `@wyw-in-js/transform`.

### Patch Changes

- Updated dependencies [e02d5d2]
  - @wyw-in-js/processor-utils@0.1.0
  - @wyw-in-js/shared@0.1.0
