# @wyw-in-js/parcel-transformer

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

- 2cccbeb: Report processor diagnostics in the Rollup, esbuild, Bun, Parcel and Turbopack integrations. They were dropped before; now each one is printed as a warning through the bundler's warning channel (`this.warn` in Rollup, the Parcel logger, the loader's `emitWarning` in Turbopack, the console in esbuild and Bun), in the same format as the CLI, with the file, line and column. A diagnostic of any severity is a warning and does not fail the build.
- Updated dependencies
  - @wyw-in-js/shared@2.7.2
  - @wyw-in-js/transform@2.7.2

## 2.7.1

### Patch Changes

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

- Bump versions

### Patch Changes

- ffa717f: Rebuild a file in watch mode when a module its styles depend on changes. The transformer registered import specifiers such as `./theme` as watched files, so Parcel never matched them to a real file. It now registers the resolved file paths, resolves any dependency the transform did not resolve through Parcel, and warns when a dependency cannot be resolved to a file.
- 192e441: Recover shared transform and evaluation caches as one transaction when a dependency graph is incomplete or a supersede storm is detected. Recovery now retires the complete cache epoch, clears completed and in-flight state, resets every evaluation broker that serves the cache, and gives stale concurrent transform attempts a fresh entrypoint and action context when they retry. The transform that detects a terminal supersede storm still reports that diagnostic. Late work from the retired epoch cannot publish into the rebuilt cache, while a bounded retry budget reports graphs that do not converge.

  Transforms that share a cache also hold a semantic cache-key lease for their full retry lifecycle. Compatible sessions can still run concurrently, while incompatible independent transform sessions are applied in FIFO order without clearing cache state underneath an active transform. A nested transform with incompatible cache semantics fails closed instead of waiting in a dependency cycle.

  Typed cache-recovery errors, codes, and guards are exported from `@wyw-in-js/transform` so integrations can identify failures without relying on error messages.

  Rollup now supplies separate graph-scoped identities for its resolver and dependency loader, allowing recursive dependency transforms to re-enter the same cache lease without losing Rollup's shared-cache handoff while keeping later Rollup graphs isolated.

  Parcel transforms now keep their transform cache and resolver-derived semantic session local to each asset lifecycle while sharing one detached evaluation runner across concurrent assets and disposing it when the batch settles. This preserves concurrent asset transforms without allowing asset-local resolver callbacks—or resolver configuration changes during watch mode—to rotate or reuse another asset's cache state, and avoids accumulating child processes.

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

- Updated dependencies
  - @wyw-in-js/shared@2.0.0
  - @wyw-in-js/transform@2.0.0

## 2.0.0-alpha.2

### Patch Changes

- Updated dependencies
  - @wyw-in-js/transform@2.0.0-alpha.2

## 2.0.0-alpha.1

### Patch Changes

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

- d10d142: Add Parcel 2 transformer for wyw-in-js.
- Updated dependencies
  - @wyw-in-js/shared@1.0.0
  - @wyw-in-js/transform@1.0.0
