# @wyw-in-js/webpack-loader

## 2.11.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.11.0
  - @wyw-in-js/transform@2.11.0

## 2.10.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.10.0
  - @wyw-in-js/transform@2.10.0

## 2.9.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.9.1

## 2.9.0

### Minor Changes

- Bump versions

### Patch Changes

- b684138: Rebuild modules restored from the webpack persistent cache when the wyw-in-js config file in use changes, or when a config file appears that the search finds before it. `@wyw-in-js/transform` exports the experimental `getWywConfigDependencies` for integrations.
- Updated dependencies
  - @wyw-in-js/shared@2.9.0
  - @wyw-in-js/transform@2.9.0

## 2.8.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.8.1

## 2.8.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.8.0
  - @wyw-in-js/transform@2.8.0

## 2.7.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.7.2
  - @wyw-in-js/transform@2.7.2

## 2.7.1

### Patch Changes

- 9e0d22b: Forward processor diagnostics from transform results to webpack as warnings, with their severity, category and source location, even when no CSS is extracted. Diagnostics with severity `error` are reported as warnings too, so they do not fail a build.
- Updated dependencies
  - @wyw-in-js/shared@2.7.1
  - @wyw-in-js/transform@2.7.1

## 2.7.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.7.0
  - @wyw-in-js/transform@2.7.0

## 2.6.0

### Minor Changes

- a8e53b1: Add opt-in worker threads for transforms. The Vite, esbuild and Bun plugins and the webpack loader accept `parallel: true` (up to four workers) or a worker count, and the CLI accepts `--workers <count>`. Each worker keeps its own cache, a file always returns to the worker that transformed it first, and module resolution still goes through the bundler on the main thread. Options are sent to the workers as data, so function options must be defined in a wyw-in-js config file; with function options or debug reporting, transforms stay on the main thread and a warning explains why. Workers split the parsed-AST cache budget of one process between them and start with a 1.5 GB heap limit, which is raised when a worker runs out of memory. `@wyw-in-js/transform` also exports the underlying `TransformWorkerPool` and the `createParallelTransforms` helper for wyw-in-js integrations; they are experimental and may change in a minor release.

### Patch Changes

- ca0383f: Add file extensions to relative imports in the published type declarations. The packages are ES modules, so with `moduleResolution` set to `node16` or `nodenext` TypeScript could not resolve imports such as `./debug/fileReporter`: types re-exported from those modules were missing, or became `any` when `skipLibCheck` hid the errors. The declarations now import `./debug/fileReporter.js` and `./parallel/index.js`, like the runtime files do.
- be744b7: Pass extracted CSS directly to the output loader for every cache mode. This prevents Rspack watch builds from emitting the previous build's CSS and removes the dependency on loader execution order.
- 5c8ea4a: Pass extracted CSS source maps through the loader callback when composing CSS loader pipelines. This avoids duplicate inline maps and intermediate source contents when composing extracted stylesheets, while keeping each CSS request tied to its source map. Raw asset modules retain inline CSS maps for source navigation.
- 55d9925: Move helpers that adapters kept their own copies of into `@wyw-in-js/shared`: `stripQueryAndHash` and `parseRequest`, `isPlainObject`, `canonicalizeForHash`, `normalizeInputSourceMap`, and the CSS constants shared by the Next.js plugin and the Turbopack loader (`WYW_CSS_MODULE_EXTENSION`, `WYW_CSS_OUTPUT_QUERY`). Adapters and transform now import them. The Babel preset option checks and the Next.js config merging now accept plain objects created in another realm (for example by a `vm` context), as transform already did.
- Updated dependencies
  - @wyw-in-js/shared@2.6.0
  - @wyw-in-js/transform@2.6.0

## 2.5.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.5.1

## 2.5.0

### Minor Changes

- Bump versions

### Patch Changes

- 1ed0bb5: Keep extracted CSS available when Webpack or Rspack rebuilds generated CSS from persistent cache, when Rspack evaluates loaders in separate or parallel module graphs, when multiple object cache providers process the same resource, and when Windows reports the same file with different path spellings.
- Updated dependencies
  - @wyw-in-js/shared@2.5.0
  - @wyw-in-js/transform@2.5.0

## 2.4.4

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.4.4

## 2.4.3

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.4.3

## 2.4.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.4.2

## 2.4.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.4.1

## 2.4.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.4.0
  - @wyw-in-js/transform@2.4.0

## 2.3.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.3.1

## 2.3.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.3.0
  - @wyw-in-js/transform@2.3.0

## 2.2.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.2.0
  - @wyw-in-js/transform@2.2.0

## 2.1.6

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.1.6

## 2.1.5

### Patch Changes

- ff60699: Fix memory retention in webpack watch mode by clearing completed transform action graphs and avoiding cached loader context references.
- Updated dependencies
  - @wyw-in-js/transform@2.1.5

## 2.1.4

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.1.4

## 2.1.3

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.1.3

## 2.1.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.1.2

## 2.1.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.1.1

## 2.1.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.1.0
  - @wyw-in-js/transform@2.1.0

## 2.0.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.0.2

## 2.0.1

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.0.1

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

### Patch Changes

- 2524aa4: Add native Oxc-backed import resolution for build-time evaluation.

  Hybrid eval resolution now tries a custom resolver first, then native resolution, then the bundler resolver. Native resolution is powered by `oxc-resolver`, discovers `tsconfig.json` by default, and receives static string aliases from Vite, esbuild, webpack, and Next Turbopack integrations while preserving explicitly configured `oxcOptions.resolver.alias` entries.

- Updated dependencies
  - @wyw-in-js/shared@2.0.0
  - @wyw-in-js/transform@2.0.0

## 2.0.0-alpha.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.0.0-alpha.2

## 2.0.0-alpha.1

### Patch Changes

- 4fce392: Rename the eval resolver mode from `node` to `native` and resolve native eval imports with `oxc-resolver`. Hybrid eval resolution now tries the custom resolver, then native resolution, then the bundler resolver.

  Native eval resolution now discovers `tsconfig.json` by default. Vite, esbuild, webpack, and Next Turbopack integrations forward static string aliases from their bundler config into native resolver options, while preserving explicitly configured `oxcOptions.resolver.alias` entries.

- Updated dependencies
  - @wyw-in-js/shared@2.0.0-alpha.1
  - @wyw-in-js/transform@2.0.0-alpha.1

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

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@2.0.0-alpha.0
  - @wyw-in-js/transform@2.0.0-alpha.0

## 1.0.8

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@1.0.8

## 1.0.7

### Patch Changes

- 3e6f7c4: Avoid stale resolver warnings when webpack child entrypoints are reprocessed after an earlier root loader instance has already finished.
- Updated dependencies
  - @wyw-in-js/shared@1.0.5
  - @wyw-in-js/transform@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@1.0.6

## 1.0.5

### Patch Changes

- a936749: Drop Node.js <20 support (Node 18 is EOL).

  Note: WyW `1.0.0` already effectively required Node 20 in practice; this change makes the support policy explicit and
  aligns docs/CI accordingly.

  If DOM emulation is enabled (`features.happyDOM`), but `happy-dom` cannot be loaded via `require()` (ESM-only), WyW will
  fall back to running without DOM and print a one-time warning with guidance.

- Updated dependencies
  - @wyw-in-js/shared@1.0.4
  - @wyw-in-js/transform@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@1.0.3
  - @wyw-in-js/transform@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@1.0.3

## 1.0.2

### Patch Changes

- Bump versions
- Updated dependencies
  - @wyw-in-js/shared@1.0.2
  - @wyw-in-js/transform@1.0.2

## 1.0.1

### Patch Changes

- 5882514: Fix publishing so released packages don't contain `workspace:*` dependency ranges (npm install compatibility).
- Updated dependencies
  - @wyw-in-js/shared@1.0.1
  - @wyw-in-js/transform@1.0.1

## 1.0.0

### Major Changes

- 94c5efa: Release **1.0.0** introduces no breaking changes compared to previous releases.

  This release establishes a stable baseline for future development, including upcoming releases focused on performance
  and build-time optimizations.

### Patch Changes

- 0b87b81: Add official Next.js integration via `withWyw()` and make `@wyw-in-js/webpack-loader` compatible with Next.js CSS extraction.
- 16a64ad: Document the `prefixer: false` option to disable vendor prefixing in bundler plugins.
- 63c4d7e: Fix Rsbuild/Rspack dev HMR where extracted CSS updates could apply one edit behind.
- 790e73b: Fix `cacheProvider` object instances so extracted CSS is read from the same cache instance by the internal output loader.
- fcb118a: Add a `keepComments` option for the stylis preprocessor to preserve selected CSS comments.
- 64b7698: Prevent concurrent transforms from reusing cached actions with different handler instances by stabilizing resolvers across bundlers.
- 870b07b: Handle unknown/dynamic import specifiers without transform-time crashes, add `importOverrides` (mock/noShake/unknown policy), and emit a deduped warning only when eval reaches Node resolver fallback (bundler-native where possible).
- 26ec4a3: Fix handling of import resource queries (e.g. `?raw`, `?url`) to avoid crashes and allow minimal eval-time loaders.
- Updated dependencies
  - @wyw-in-js/shared@1.0.0
  - @wyw-in-js/transform@1.0.0

## 0.8.1

### Patch Changes

- fcfdf52: Avoid infinite recursion when encountering import cycles while invalidating the cache.
- Updated dependencies [691f946]
- Updated dependencies [b33ed9c]
- Updated dependencies [fcfdf52]
  - @wyw-in-js/transform@0.8.1
  - @wyw-in-js/shared@0.8.1

## 0.8.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies [4212218]
- Updated dependencies
  - @wyw-in-js/transform@0.8.0
  - @wyw-in-js/shared@0.8.0

## 0.7.0

### Minor Changes

- 168341b: New option `prefixer` that allows disabling the built-in CSS-prefixed.
- 58da575: Ensure cache invalidates correctly when dependency content changes.

### Patch Changes

- Updated dependencies [168341b]
- Updated dependencies [58da575]
  - @wyw-in-js/transform@0.7.0
  - @wyw-in-js/shared@0.7.0

## 0.6.0

### Minor Changes

- 4c0071d: Configurable code remover can detect and remove from evaluation HOCs and components with specific explicit types.

### Patch Changes

- Updated dependencies [4c0071d]
- Updated dependencies [fc07b6b]
  - @wyw-in-js/transform@0.6.0
  - @wyw-in-js/shared@0.6.0

## 0.5.5

### Patch Changes

- Updated dependencies [6bd612a]
- Updated dependencies [830d6df]
- Updated dependencies [fcfc357]
- Updated dependencies [81bcb65]
  - @wyw-in-js/shared@0.5.5
  - @wyw-in-js/transform@0.5.5

## 0.5.4

### Patch Changes

- Updated dependencies [3cadae5]
- Updated dependencies
  - @wyw-in-js/transform@0.5.4
  - @wyw-in-js/shared@0.5.4

## 0.5.3

### Patch Changes

- Updated dependencies [21f175c]
- Updated dependencies
  - @wyw-in-js/transform@0.5.3
  - @wyw-in-js/shared@0.5.3

## 0.5.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/shared@0.5.2
  - @wyw-in-js/transform@0.5.2

## 0.5.1

### Patch Changes

- Updated dependencies
- Updated dependencies [cd7b7f0]
  - @wyw-in-js/shared@0.5.1
  - @wyw-in-js/transform@0.5.1

## 0.5.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies [aa1ca75]
- Updated dependencies [9d7cb05]
- Updated dependencies
  - @wyw-in-js/shared@0.5.0
  - @wyw-in-js/transform@0.5.0

## 0.4.1

### Patch Changes

- Updated dependencies
- Updated dependencies [399d5b4]
- Updated dependencies [3a494ef]
  - @wyw-in-js/shared@0.4.1
  - @wyw-in-js/transform@0.4.1

## 0.4.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies [edf8c81]
- Updated dependencies [c1a83e4]
- Updated dependencies
- Updated dependencies [8eca477]
- Updated dependencies [0af626b]
  - @wyw-in-js/transform@0.4.0
  - @wyw-in-js/shared@0.4.0

## 0.3.0

### Minor Changes

- Bump versions

### Patch Changes

- Updated dependencies
- Updated dependencies [e2c567a]
  - @wyw-in-js/shared@0.3.0
  - @wyw-in-js/transform@0.3.0

## 0.2.3

### Patch Changes

- b98eae3: feat: export LoaderOptions
- Updated dependencies
- Updated dependencies [ec051b7]
- Updated dependencies [769653f]
  - @wyw-in-js/shared@0.2.3
  - @wyw-in-js/transform@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies
- Updated dependencies [e1701d5]
- Updated dependencies [740e336]
- Updated dependencies [a8e5da0]
  - @wyw-in-js/shared@0.2.2
  - @wyw-in-js/transform@0.2.2

## 0.2.1

### Patch Changes

- Bump versions
- Updated dependencies
  - @wyw-in-js/transform@0.2.1
  - @wyw-in-js/shared@0.2.1

## 0.2.0

### Minor Changes

- ca5c2e7: All Linaria-related things were renamed.

### Patch Changes

- e3b1583: docs: add README file
- Updated dependencies [4b869aa]
- Updated dependencies [ca5c2e7]
  - @wyw-in-js/transform@0.2.0
  - @wyw-in-js/shared@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [6f8ae08]
- Updated dependencies
  - @wyw-in-js/transform@0.1.1
  - @wyw-in-js/shared@0.1.1

## 0.1.0

### Minor Changes

- 02973e1: `@linaria/webpack5-loader` has been moved and renamed into `@wyw-in-js/webpack-loader`. Support for Webpack 4 has been dropped.

### Patch Changes

- Updated dependencies [02973e1]
- Updated dependencies [e02d5d2]
  - @wyw-in-js/transform@0.1.0
  - @wyw-in-js/shared@0.1.0
