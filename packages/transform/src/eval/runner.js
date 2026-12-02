/* eslint-disable no-underscore-dangle */
// The core of the eval runner: it handles the protocol messages of one runner
// process and holds all of its state in the instance that createEvalRunner
// returns. Importing it does nothing to the process: the process entry,
// runnerMain.js, owns stdin, stdout, the host console and the exit.
import fs from 'node:fs';
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import vm from 'node:vm';
import path from 'node:path';
import NativeModule, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
// The `eval` subpath of the shared package keeps the runner startup light. The
// lint resolver does not read package `exports`; Node resolves it.
/* eslint-disable import/no-unresolved */
import {
  DEFAULT_EVAL_OPTIONS,
  EVAL_LOAD_CACHE_SIZE,
  EVAL_RESOLVE_CACHE_SIZE,
  LruCache,
  canonicalizeForHash,
  createNativeResolver,
  decodeGlobals,
  deserializeError,
  deserializeValue,
  findImportOverride,
  getNativeFallbackPolicy,
  isBuiltinSpecifier,
  isFeatureEnabled,
  isPlainObject,
  normalizeResolvedId,
  resolveFromImporter,
  resolveMockSpecifier,
  serializeError,
  serializePreval,
  serializeValue,
  stripQueryAndHash,
} from '@wyw-in-js/shared/eval';
/* eslint-enable import/no-unresolved */

// The runner runs as plain ESM in Node, which needs the file extension.
// eslint-disable-next-line import/extensions
import { createHappyDomWindow } from './happyDomWindow.js';
// eslint-disable-next-line import/extensions
import { evaluateGlobalFunction } from './runnerGlobalScope.js';

const NOOP = () => {};

// stdout is reserved for the JSON IPC protocol; host-side logs must not share
// it. The stream prefixes every line and writes it with writeStderr.
export const createPrefixStream = (getPrefix, writeStderr) =>
  new Writable({
    write(chunk, _enc, cb) {
      const p = getPrefix();
      const s = chunk.toString();
      // Prefix interior newlines but not the trailing one — avoids
      // double-prefix when consecutive writes each start with a prefix.
      const tail = s.endsWith('\n') ? '\n' : '';
      const body = tail ? s.slice(0, -1) : s;
      writeStderr(p + body.replaceAll('\n', `\n${p}`) + tail, cb);
    },
  });

const VITE_VIRTUAL_PREFIX = '/@';
const REACT_REFRESH_VIRTUAL_ID = '/@react-refresh';
const reactRefreshRuntime = {
  createSignatureFunctionForTransform: () => () => {},
};

const builtins = {
  assert: true,
  buffer: true,
  child_process: false,
  cluster: false,
  console: true,
  constants: true,
  crypto: true,
  dgram: false,
  dns: false,
  domain: true,
  events: true,
  fs: false,
  http: true,
  https: true,
  module: false,
  net: false,
  os: true,
  path: true,
  punycode: true,
  process: true,
  querystring: true,
  readline: false,
  repl: false,
  stream: true,
  string_decoder: true,
  sys: true,
  timers: true,
  tls: false,
  tty: true,
  url: true,
  util: true,
  vm: true,
  zlib: true,
};

const MODULE_VARIANT_LIMIT = 8;

const isErrRequireEsm = (error) =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'ERR_REQUIRE_ESM';

const IMPORT_META_ENV = '__wyw_import_meta_env';

const withTimeout = (promise, timeoutMs, label) => {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error(
        `[wyw-in-js] Timed out while waiting for ${label}.`
      );
      error.code = 'WYW_HAPPYDOM_TIMEOUT';
      reject(error);
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
};

const setReferencePropertyIfNotPresent = (context, key) => {
  if (context[key] === context) return;
  context[key] = context;
};

export const isBarePackageSubpath = (id) => {
  if (id.startsWith('.') || path.isAbsolute(id)) return false;
  if (id.startsWith('@')) return id.split('/').length > 2;
  return id.includes('/');
};

// The runner resolves what it reaches itself (a require() of evaluated code, a
// bare external id, a mock) with the same function the broker uses for mocks;
// the eval-runner-core tests call it through this module.
export { resolveFromImporter };

const isNodeModulesId = (id) => {
  if (!id) return false;
  const normalized = stripQueryAndHash(id).replace(/\\/g, '/');
  return normalized.includes('/node_modules/');
};

const mergeOnly = (current, next) => {
  if (!current || current.length === 0) return next ?? [];
  if (!next || next.length === 0) return current;
  if (current.includes('*') || next.includes('*')) {
    return ['*'];
  }
  return Array.from(new Set([...current, ...next]));
};

const isFullModuleLoad = (loaded) =>
  !loaded.only || (loaded.only.length === 1 && loaded.only[0] === '*');

const toSourceModuleId = (id) => stripQueryAndHash(String(id));

const toVersionedModuleIdentifier = (id, hash) => {
  if (!hash) return id;
  const separator = id.includes('?') ? '&' : '?';
  return `${id}${separator}wyw-hash=${hash}`;
};

// Stale async work belongs to a VM context which has already been discarded.
// Leave that work pending instead of rejecting it: user code commonly starts
// fire-and-forget dynamic imports, and rejecting those during INIT would turn
// a normal session transition into an unhandled rejection.
const abandonStaleSession = () => new Promise(() => {});

// `exports` and `module` are shared by every variant of a module file;
// `require` and the dynamic import belong to the variant, so that each runtime
// fallback is recorded on the variant that reached it.
const buildPreamble = (id, vid) =>
  [
    `const __wyw_module = __wyw_getModule(${JSON.stringify(id)});`,
    `const __wyw_variant = __wyw_getVariant(${JSON.stringify(
      id
    )}, ${JSON.stringify(vid)});`,
    `let exports = __wyw_module.exports;`,
    `const module = __wyw_module.module;`,
    `const require = __wyw_variant.require;`,
    `const __filename = __wyw_module.filename;`,
    `const __dirname = __wyw_module.dirname;`,
    `const __wyw_dynamic_import = __wyw_variant.dynamicImport;`,
    ``,
  ].join('\n');

const getImporterPackage = (importer) => {
  const normalized = importer.replace(/\\/g, '/');
  const marker = '/node_modules/';
  const idx = normalized.lastIndexOf(marker);
  if (idx === -1) return path.basename(importer);
  const rest = normalized.slice(idx + marker.length);
  if (rest.startsWith('@')) {
    const [scope, name] = rest.split('/').slice(0, 2);
    return `${scope}/${name}`;
  }
  return rest.split('/')[0];
};

const toSyntheticExports = (value) => {
  if (value && (typeof value === 'object' || typeof value === 'function')) {
    const exportsValue = {};
    Object.keys(value).forEach((key) => {
      exportsValue[key] = value[key];
    });
    exportsValue.default =
      Object.prototype.hasOwnProperty.call(value, 'default') ||
      Object.prototype.hasOwnProperty.call(exportsValue, 'default')
        ? value.default
        : value;
    return exportsValue;
  }
  return { default: value };
};

const isUnknownFileExtensionError = (error) => {
  const seen = new Set();
  let current = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    if (current.code === 'ERR_UNKNOWN_FILE_EXTENSION') {
      return true;
    }
    seen.add(current);
    current = current.cause;
  }
  return false;
};

// import() of a CommonJS file only exposes the named exports that
// cjs-module-lexer can find statically, so anything assigned dynamically is
// missing from the namespace. Node routes such a file through the CJS loader,
// which leaves the real module.exports in the require cache — prefer that so
// dynamically built exports keep working.
const unwrapCjsNamespace = (namespace, resolvedFile) => {
  if (!resolvedFile || !path.isAbsolute(resolvedFile)) return namespace;

  const candidates = [resolvedFile];
  try {
    candidates.push(fs.realpathSync(resolvedFile));
  } catch {
    // The file may have disappeared; the unresolved path is still worth a try.
  }

  const cache = NativeModule._cache ?? {};
  const hit = candidates.map((file) => cache[file]).find(Boolean);
  return hit ? hit.exports : namespace;
};

const resolveExportValue = (source, key) => {
  if (key === 'default') {
    if (source && typeof source === 'object' && 'default' in source) {
      return source.default;
    }
    return source;
  }

  if (source && (typeof source === 'object' || typeof source === 'function')) {
    if (key in source) {
      return source[key];
    }
    if (
      source.default &&
      typeof source.default === 'object' &&
      key in source.default
    ) {
      return source.default[key];
    }
  }

  return undefined;
};

const stringifyDebugValue = (value) => {
  try {
    const json = JSON.stringify(value);
    if (json !== undefined) return json;
  } catch {
    // fall through
  }

  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};

const serializeDebugReason = (error) =>
  error instanceof Error ? error.message : String(error);

const MALFORMED_MESSAGE_PREVIEW_LENGTH = 200;

// Creates the runner of one process.
// - send(message) sends a protocol frame to the broker; the caller serializes
//   and writes it.
// - writeStderr(text, callback) writes diagnostics and the output of evaluated
//   code.
// - env is the environment: WYW_EVAL_RUNNER_DEBUG and the happy-dom timeout are
//   read once here, WYW_DEBUG_EVAL_RESOLVE on every resolution, and evaluated
//   code sees env as process.env.
export const createEvalRunner = ({ send, writeStderr, env }) => {
  const packageTypeCache = new Map();

  const getPackageType = (filename) => {
    let dir = path.dirname(filename);
    while (dir && dir !== path.dirname(dir)) {
      const cached = packageTypeCache.get(dir);
      if (cached === 'module' || cached === 'commonjs') return cached;
      const pkgPath = path.join(dir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          const type = pkg?.type === 'module' ? 'module' : 'commonjs';
          packageTypeCache.set(dir, type);
          return type;
        } catch {
          packageTypeCache.set(dir, null);
          return null;
        }
      }
      packageTypeCache.set(dir, null);
      dir = path.dirname(dir);
    }
    return null;
  };

  const shouldPreferImport = (resolvedFile) => {
    if (!resolvedFile) return false;
    if (!path.isAbsolute(resolvedFile)) return false;
    if (resolvedFile.endsWith('.mjs')) return true;
    if (resolvedFile.endsWith('.cjs')) return false;
    if (!resolvedFile.endsWith('.js')) return false;
    return getPackageType(resolvedFile) === 'module';
  };

  let importMetaEnvWarned = false;
  let happyDomLoadWarned = false;
  let happyDomUnavailable = false;
  let happyDomImportPromise = null;
  const debugEnabled = Boolean(env.WYW_EVAL_RUNNER_DEBUG);
  const debug = (...args) => {
    if (!debugEnabled) return;
    // eslint-disable-next-line no-console
    console.warn('[wyw-eval-runner:debug]', ...args);
  };

  const processShim = {
    nextTick: (fn) => setTimeout(fn, 0),
    platform: 'browser',
    arch: 'browser',
    execPath: 'browser',
    title: 'browser',
    pid: 1,
    browser: true,
    argv: [],
    binding() {
      throw new Error('No such module. (Possibly not yet loaded)');
    },
    cwd: () => '/',
    exit: NOOP,
    kill: NOOP,
    chdir: NOOP,
    umask: NOOP,
    dlopen: NOOP,
    uptime: NOOP,
    memoryUsage: NOOP,
    uvCounters: NOOP,
    features: {},
    env,
  };

  const createImportMetaEnvProxy = () => {
    const target = Object.create(null);
    const warnOnce = () => {
      if (importMetaEnvWarned) return;
      importMetaEnvWarned = true;
      // eslint-disable-next-line no-console
      console.warn(
        [
          `[wyw-in-js] import.meta.env was accessed during build-time evaluation, but no env values were provided.`,
          ``,
          `If you're using Vite, make sure @wyw-in-js/vite plugin is enabled (it injects Vite env for evaluation).`,
          `Otherwise provide "__wyw_import_meta_env" via pluginOptions.overrideContext.`,
        ].join('\n')
      );
    };

    return new Proxy(target, {
      get(obj, key) {
        if (typeof key === 'symbol') return Reflect.get(obj, key);
        warnOnce();
        return obj[key];
      },
      has(obj, key) {
        if (typeof key === 'symbol') return Reflect.has(obj, key);
        warnOnce();
        return Reflect.has(obj, key);
      },
      getOwnPropertyDescriptor(obj, key) {
        return Reflect.getOwnPropertyDescriptor(obj, key);
      },
      ownKeys(obj) {
        return Reflect.ownKeys(obj);
      },
      set(obj, key, value) {
        if (typeof key === 'symbol') return Reflect.set(obj, key, value);
        warnOnce();
        return Reflect.set(obj, key, value);
      },
    });
  };

  const HAPPY_DOM_TIMEOUT_MS = Number(
    env.WYW_EVAL_HAPPYDOM_INIT_TIMEOUT_MS ??
      env.WYW_HAPPYDOM_TIMEOUT_MS ??
      15000
  );

  const loadHappyDom = async () => {
    if (!happyDomImportPromise) {
      happyDomImportPromise = import('happy-dom');
    }
    return happyDomImportPromise;
  };

  const createWindow = async () => {
    if (happyDomUnavailable) return undefined;
    try {
      debug('happyDom:import:start');
      const importStart = Date.now();
      const happyDom = await withTimeout(
        loadHappyDom(),
        HAPPY_DOM_TIMEOUT_MS,
        'happy-dom import'
      );
      debug('happyDom:import:done', Date.now() - importStart);
      const windowStart = Date.now();
      const win = createHappyDomWindow(happyDom);
      debug('happyDom:window:done', Date.now() - windowStart);
      win.Buffer = Buffer;
      win.Uint8Array = Uint8Array;
      return win;
    } catch (error) {
      happyDomUnavailable = true;
      happyDomImportPromise = null;
      if (!happyDomLoadWarned) {
        happyDomLoadWarned = true;
        // eslint-disable-next-line no-console
        console.warn(
          [
            `[wyw-in-js] DOM emulation is enabled (features.happyDOM), but "happy-dom" could not be loaded in this build-time runtime.`,
            `WyW will continue without DOM emulation (as if features.happyDOM:false).`,
            ``,
            `To silence this warning: set features: { happyDOM: false }.`,
            `To restore DOM emulation, ensure "happy-dom" can be imported in the build-time runtime.`,
          ].join('\n')
        );
      }
      return undefined;
    }
  };

  const createBaseContext = (win, additionalContext) => {
    const baseContext = win ?? {};
    setReferencePropertyIfNotPresent(baseContext, 'window');
    setReferencePropertyIfNotPresent(baseContext, 'self');
    setReferencePropertyIfNotPresent(baseContext, 'top');
    setReferencePropertyIfNotPresent(baseContext, 'parent');
    setReferencePropertyIfNotPresent(baseContext, 'global');
    setReferencePropertyIfNotPresent(baseContext, 'process');

    baseContext.document = win?.document;
    baseContext.process = processShim;

    baseContext.clearImmediate = NOOP;
    baseContext.clearInterval = NOOP;
    baseContext.clearTimeout = NOOP;
    baseContext.setImmediate = NOOP;
    baseContext.requestAnimationFrame = NOOP;
    baseContext.setInterval = NOOP;
    baseContext.setTimeout = NOOP;

    Object.assign(baseContext, additionalContext);
    return baseContext;
  };

  const createVmContext = async (filename, features, globals) => {
    const isHappyDomEnabled = isFeatureEnabled(features, 'happyDOM', filename);
    const win = isHappyDomEnabled ? await createWindow() : undefined;
    const envContext = {
      [IMPORT_META_ENV]: createImportMetaEnvProxy(),
    };
    const baseContext = createBaseContext(win, {
      __filename: filename,
      ...envContext,
      ...globals,
    });
    // Evaluated code must never write to stdout — it is the IPC channel.
    const vmIdent = () => `vm(${path.basename(baseContext.__filename ?? '?')})`;
    baseContext.console = new Console({
      stdout: createPrefixStream(
        () => `[wyw-runner:${vmIdent()} stdout] `,
        writeStderr
      ),
      stderr: createPrefixStream(
        () => `[wyw-runner:${vmIdent()} stderr] `,
        writeStderr
      ),
    });
    const context = vm.createContext(baseContext);
    return {
      context,
      teardown: () => {
        if (win?.happyDOM) {
          win.happyDOM.abort();
        }
      },
    };
  };

  const state = {
    context: null,
    teardown: null,
    happyDomEnabled: null,
    globalsSignature: null,
    evalOptions: {
      errors: DEFAULT_EVAL_OPTIONS.errors,
      require: DEFAULT_EVAL_OPTIONS.require,
      globals: {},
      importOverrides: undefined,
      root: undefined,
      extensions: [],
    },
    features: {},
    debugEvalFiles: false,
    entrypoint: 'eval-runner',
  };

  // Oxc's resolver, for the specifiers the runner resolves itself with the
  // configured export conditions. `oxc-resolver` is loaded on the first such
  // resolution; its factories are cached by their options for the life of the
  // runner.
  let nativeResolver = null;
  const nativeResolve = (params) => {
    if (!nativeResolver) {
      const { ResolverFactory } = createRequire(import.meta.url)(
        'oxc-resolver'
      );
      nativeResolver = createNativeResolver(
        (options) => new ResolverFactory(options)
      );
    }
    return nativeResolver.resolve(params);
  };

  const resolveFromImporterFile = (
    specifier,
    importerFile,
    kind,
    nodeRequire
  ) =>
    resolveFromImporter(specifier, importerFile, kind, state.evalOptions, {
      nativeResolve,
      nodeRequire,
    });

  // Normalizes an id from the broker the way the broker does: the runner's own
  // resolution stands in for the broker's native resolver.
  const normalizeEvalId = (resolvedId, specifier, importer, kind) =>
    normalizeResolvedId(
      resolvedId,
      { importer, kind, specifier },
      {
        extensions: state.evalOptions.extensions ?? [],
        native: (request) =>
          resolveFromImporterFile(
            request.specifier,
            request.importer,
            request.kind
          ),
      }
    );

  const moduleCache = new LruCache(EVAL_LOAD_CACHE_SIZE);
  const moduleHashes = new Map();
  const moduleData = new Map();
  const moduleOnly = new Map();
  const moduleVariants = new Map();
  const moduleLastVariant = new Map();
  const linkPromises = new Map();
  const loadInFlight = new Map();
  const externalInFlight = new Map();
  const dynamicEvaluations = new Set();
  const resolveCache = new LruCache(EVAL_RESOLVE_CACHE_SIZE);
  const resolveInFlight = new Map();

  const pending = new Map();
  const loadResultChunks = new Map();
  let activeSessionId = 0;
  let activeSessionRef = { id: 0 };
  // Ids evicted during the in-flight EVAL session via resetSingleModuleState.
  // Surfaced in EVAL_RESULT so the broker can drop matching entries from its
  // "what runner has" mirror (lastSentLoadByModule) — otherwise the broker would
  // keep short-circuiting subsequent LOADs with empty `code` and the runner
  // would have no way to obtain fresh source.
  const evictedThisSession = new Set();
  let nextId = 0;

  // Tracks the SourceTextModule identifier (versioned with hash) that was last
  // included in an EVAL_RESULT for each id. Reused module variants don't need
  // re-serialization across eval sessions — same variant = same namespace =
  // same exports the broker already has cached.
  const sentNamespaceIdentifiers = new Map();

  // The state of each module variant: the LOAD id, its own require and
  // dynamic import, the runtime fallbacks it reached and the states of the
  // modules it linked or imported. moduleStates gives the state of each
  // SourceTextModule. variantStates indexes the states of the live variants by
  // the identifier of their SourceTextModule (the LOAD id with the hash of the
  // variant), and variantsByModule lists them per LOAD id, so that a module
  // reset drops them from the index. A dropped state stays with the modules
  // that linked its variant, so a graph that is reused keeps its records.
  const moduleStates = new WeakMap();
  const variantStates = new Map();
  const variantsByModule = new Map();
  // Synthetic modules that a runtime fallback loaded, with the file it loaded
  // (null when only a bare id is known).
  const fallbackModules = new WeakMap();

  const createVariantState = (id, vid) => {
    const variant = {
      edges: new Set(),
      functions: null,
      moduleId: id,
      records: new Map(),
    };
    variantStates.set(vid, variant);
    let vids = variantsByModule.get(id);
    if (!vids) {
      vids = new Set();
      variantsByModule.set(id, vids);
    }
    vids.add(vid);
    return variant;
  };

  const ensureVariantState = (id, vid) =>
    variantStates.get(vid) ?? createVariantState(id, vid);

  const dropVariantStates = (id) => {
    variantsByModule.get(id)?.forEach((vid) => variantStates.delete(vid));
    variantsByModule.delete(id);
  };

  // A variant records each runtime dependency once per kind, specifier and
  // file. The kind is 'fallback' for a runtime fallback and 'dynamic-import'
  // for an executed dynamic import, which is no fallback by itself.
  const addRuntimeRecord = (variant, kind, specifier, resolved) => {
    const key = `${kind}\0${specifier}\0${resolved ?? ''}`;
    if (variant.records.has(key)) return;
    variant.records.set(key, {
      kind,
      importer: variant.moduleId,
      specifier,
      resolved: resolved ?? null,
    });
  };

  const resetModuleState = () => {
    moduleCache.clear();
    moduleHashes.clear();
    moduleData.clear();
    moduleOnly.clear();
    moduleVariants.clear();
    moduleLastVariant.clear();
    linkPromises.clear();
    loadInFlight.clear();
    externalInFlight.clear();
    dynamicEvaluations.clear();
    resolveInFlight.clear();
    resolveCache.clear();
    sentNamespaceIdentifiers.clear();
    variantStates.clear();
    variantsByModule.clear();
  };

  const resetSingleModuleState = (id, cachedModule = moduleCache.get(id)) => {
    if (cachedModule) {
      linkPromises.delete(cachedModule);
    }

    const variants = moduleVariants.get(id);
    if (variants) {
      variants.forEach((variant) => linkPromises.delete(variant));
    }

    moduleCache.delete(id);
    moduleHashes.delete(id);
    moduleData.delete(id);
    moduleVariants.delete(id);
    moduleLastVariant.delete(id);
    sentNamespaceIdentifiers.delete(id);
    dropVariantStates(id);
  };

  // Stronger reset for error paths: clears moduleOnly too and records the id so
  // the broker can drop its lastSentLoadByModule entry. Used when a module's
  // SourceTextModule has reached an unrecoverable state (e.g. link errored
  // against a transient missing import) and should not be reused.
  const evictPoisonedModule = (id) => {
    resetSingleModuleState(id);
    moduleOnly.delete(id);
    evictedThisSession.add(id);
  };

  const getModuleVariant = (id, hash) => moduleVariants.get(id)?.get(hash);

  const setModuleVariant = (id, hash, module) => {
    let variants = moduleVariants.get(id);
    if (!variants) {
      variants = new Map();
      moduleVariants.set(id, variants);
    }
    variants.set(hash, module);
    moduleLastVariant.set(id, module);

    if (variants.size > MODULE_VARIANT_LIMIT) {
      const oldestHash = variants.keys().next().value;
      if (oldestHash !== undefined) {
        const oldest = variants.get(oldestHash);
        if (oldest) {
          linkPromises.delete(oldest);
        }
        variants.delete(oldestHash);
        const oldestVid = toVersionedModuleIdentifier(id, oldestHash);
        variantStates.delete(oldestVid);
        variantsByModule.get(id)?.delete(oldestVid);
      }
    }
  };

  const resetEvaluationState = () => {
    if (state.teardown) {
      state.teardown();
    }
    state.context = null;
    state.teardown = null;
    state.happyDomEnabled = null;
    state.globalsSignature = null;
    resetModuleState();
  };

  const isSessionActive = (sessionId) => sessionId === activeSessionId;

  const sendWarn = (warning) => {
    send({ type: 'WARN', payload: warning });
  };

  const request = (type, payload, sessionId = activeSessionId) => {
    nextId += 1;
    const id = `${nextId}`;
    send({ type, id, payload, sessionId });
    const response = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
    });
    return response.then((value) =>
      isSessionActive(sessionId) ? value : abandonStaleSession()
    );
  };

  const resolvePending = (id, payload) => {
    const pendingItem = pending.get(id);
    if (!pendingItem) return;
    pending.delete(id);
    pendingItem.resolve(payload);
  };

  const handleLoadResult = (id, payload) => {
    // A full INIT drops all requests from the previous semantic session. Late
    // chunks for one of those ids must not recreate a partial-response entry.
    if (!pending.has(id)) return;

    if (
      !payload ||
      typeof payload.codeChunk !== 'string' ||
      typeof payload.chunkIndex !== 'number' ||
      typeof payload.chunkCount !== 'number'
    ) {
      resolvePending(id, payload);
      return;
    }

    let entry = loadResultChunks.get(id);
    if (!entry) {
      entry = {
        chunks: new Array(payload.chunkCount),
        received: 0,
        meta: null,
      };
      loadResultChunks.set(id, entry);
    }

    if (!entry.chunks[payload.chunkIndex]) {
      entry.received += 1;
    }
    entry.chunks[payload.chunkIndex] = payload.codeChunk;

    if (payload.chunkIndex === 0) {
      const { codeChunk, chunkIndex, chunkCount, ...meta } = payload;
      entry.meta = meta;
    }

    if (entry.received >= payload.chunkCount) {
      const code = entry.chunks.join('');
      const finalPayload = {
        ...(entry.meta ?? {}),
        code,
      };
      loadResultChunks.delete(id);
      resolvePending(id, finalPayload);
    }
  };

  const warnedRequires = new Set();

  const getEvalRequireOverride = (specifier, resolved) =>
    findImportOverride({
      importOverrides: state.evalOptions.importOverrides,
      resolved,
      root: state.evalOptions.root,
      source: specifier,
    }).override;

  // Decides whether eval is allowed to pull a real runtime dependency in, and
  // reports it when it is. Shared by the require() fallback and by the import()
  // path that replaces it for `import` edges, so eval.require keeps the same
  // meaning no matter which loader ends up doing the work.
  const enforceEvalRequirePolicy = ({
    importerFile,
    specifier,
    resolved,
    override,
    mockTarget = null,
  }) => {
    const policy = getNativeFallbackPolicy(state.evalOptions.require, override);
    if (policy === 'error') {
      throw new Error(
        [
          `[wyw-in-js] require() fallback reached during eval but eval.require='error'.`,
          ``,
          `importer: ${importerFile}`,
          `source:   ${specifier}`,
          `hint: add importOverrides or set eval.require to "warn-and-run".`,
        ].join('\n')
      );
    }

    if (policy !== 'warn') return;

    const key = `${specifier}::${getImporterPackage(importerFile)}`;
    if (warnedRequires.has(key)) return;
    warnedRequires.add(key);
    sendWarn({
      code: 'require-fallback',
      message: [
        `[wyw-in-js] Runtime require() fallback during eval`,
        ``,
        `importer: ${importerFile}`,
        `source:   ${specifier}`,
        `resolved: ${resolved}`,
        mockTarget ? `mock:     ${override.mock} -> ${mockTarget}` : ``,
        ``,
        `hint: use importOverrides to mock runtime-only deps and avoid eval-time requires.`,
      ]
        .filter(Boolean)
        .join('\n'),
      importer: importerFile,
      specifier,
      resolved,
    });
  };

  // onFallback(specifier, file) hears of every runtime fallback that the policy
  // let through, before it loads; the file is the mock target for a mock.
  const createRequireFn = (importer, onFallback = NOOP) => {
    const importerFile = stripQueryAndHash(importer);
    const nodeRequire = createRequire(pathToFileURL(importerFile).href);

    return (specifier, nonLiteralOrResolved, maybeResolved) => {
      const hasNonLiteralFlag = typeof nonLiteralOrResolved === 'boolean';
      const nonLiteral = hasNonLiteralFlag ? nonLiteralOrResolved : false;
      const resolvedOverride = hasNonLiteralFlag
        ? maybeResolved
        : nonLiteralOrResolved;
      const hasResolvedOverride =
        typeof resolvedOverride === 'string' && resolvedOverride.length > 0;
      if (state.evalOptions.require === 'off') {
        throw new Error(
          `[wyw-in-js] require() fallback is disabled by eval.require: 'off'.`
        );
      }

      if (nonLiteral || typeof specifier !== 'string') {
        if (state.evalOptions.errors === 'strict') {
          throw new Error(
            `[wyw-in-js] Non-literal require() is not supported during eval.\n` +
              `importer: ${importerFile}\n` +
              `hint: make it a string literal or mock the import via importOverrides.`
          );
        }

        sendWarn({
          code: 'require-error',
          message:
            '[wyw-in-js] Non-literal require() reached during eval (eval.errors: "loose").',
          importer: importerFile,
        });
        return {};
      }

      if (specifier === REACT_REFRESH_VIRTUAL_ID) {
        return reactRefreshRuntime;
      }

      if (
        specifier.startsWith(VITE_VIRTUAL_PREFIX) ||
        specifier.startsWith('virtual:')
      ) {
        return {};
      }

      if (isBuiltinSpecifier(specifier)) {
        const normalized = specifier.startsWith('node:')
          ? specifier.slice(5)
          : specifier;
        if (normalized in builtins) {
          if (builtins[normalized]) {
            return nodeRequire(normalized);
          }
          return null;
        }
      }

      const extensions = NativeModule._extensions;
      const added = [];

      try {
        state.evalOptions.extensions?.forEach((ext) => {
          if (ext === '.cjs' || ext === '.mjs') return;
          if (ext in extensions) return;
          extensions[ext] = NOOP;
          added.push(ext);
        });

        const resolved = hasResolvedOverride
          ? stripQueryAndHash(resolvedOverride)
          : stripQueryAndHash(
              resolveFromImporterFile(
                specifier,
                importerFile,
                'require',
                nodeRequire
              )
            );

        const override = getEvalRequireOverride(specifier, resolved);

        let finalResolved = resolved;
        if (override?.mock) {
          finalResolved = resolveMockSpecifier({
            importer: importerFile,
            kind: 'require',
            mock: override.mock,
            nativeResolve,
            options: state.evalOptions,
            root: state.evalOptions.root,
            source: specifier,
            stack: [importerFile, state.entrypoint],
          });
        }

        enforceEvalRequirePolicy({
          importerFile,
          specifier,
          resolved,
          override,
          mockTarget: override?.mock ? finalResolved : null,
        });
        onFallback(specifier, finalResolved);

        return nodeRequire(finalResolved);
      } finally {
        added.forEach((ext) => delete extensions[ext]);
      }
    };
  };

  function createSyntheticModule(id, exportsValue, cache = true) {
    const exportNames = new Set(Object.keys(exportsValue));
    if (!exportNames.has('default')) {
      exportNames.add('default');
    }

    const module = new vm.SyntheticModule(
      [...exportNames],
      function init() {
        exportNames.forEach((key) => {
          const value =
            key === 'default' ? exportsValue.default : exportsValue[key];
          this.setExport(key, value);
        });
      },
      { context: state.context, identifier: id }
    );

    if (cache) {
      moduleCache.set(id, module);
    }
    return module;
  }

  let resolveModule;
  let loadModule;

  const resolveExternalImportTarget = (
    resolvedFile,
    importer,
    specifier,
    kind
  ) => {
    const target = resolvedFile ?? specifier;
    if (path.isAbsolute(target)) {
      return { target: pathToFileURL(target).href, resolvedFile: target };
    }

    // A custom or bundler resolver may deliberately leave an external package
    // as a bare id. Dynamic import resolves bare ids relative to this runner,
    // unlike the old createRequire(importer) path, so resolve the id from the
    // evaluated importer before switching loaders.
    const importerResolved = resolveFromImporterFile(
      target,
      stripQueryAndHash(importer),
      kind
    );
    if (path.isAbsolute(importerResolved)) {
      return {
        target: pathToFileURL(importerResolved).href,
        resolvedFile: importerResolved,
      };
    }

    return { target: importerResolved, resolvedFile: null };
  };

  const loadExternalModule = async (
    resolvedId,
    importer,
    specifier,
    kind,
    sessionId = activeSessionId
  ) => {
    if (!isSessionActive(sessionId)) return abandonStaleSession();
    const cacheId = resolvedId ?? specifier;
    const cached = moduleCache.get(cacheId);
    if (cached) return cached;

    const inFlight = externalInFlight.get(cacheId);
    if (inFlight) {
      const result = await inFlight;
      return isSessionActive(sessionId) ? result : abandonStaleSession();
    }

    const task = (async () => {
      const start = Date.now();
      debug('external:start', { specifier, resolvedId, importer });
      // Set when a branch that checks the eval.require policy loads the module:
      // the module then stands for a runtime fallback of whoever imports it.
      let fallbackFile;
      const requireFn = createRequireFn(importer, (_specifier, file) => {
        fallbackFile = file;
      });
      const resolvedFile = resolvedId ? stripQueryAndHash(resolvedId) : null;
      const importTarget =
        resolvedFile && path.isAbsolute(resolvedFile)
          ? pathToFileURL(resolvedFile).href
          : specifier;

      const loadWithNode = async () => {
        let value;
        let hasValue = false;

        const extension = resolvedFile ? path.extname(resolvedFile) : '';
        const isImportKind = kind === 'import' || kind === 'dynamic-import';
        const isRequireOnlyAsset =
          extension === '.json' || extension === '.node';
        // Builtins have dedicated handling in createRequireFn and should not be
        // reclassified as eval-time require fallbacks on an import edge.
        const isBuiltin = isBuiltinSpecifier(specifier);

        if (shouldPreferImport(resolvedFile)) {
          value = await import(importTarget);
          hasValue = true;
        } else if (isImportKind && !isRequireOnlyAsset && !isBuiltin) {
          // A failed link elsewhere in the graph can leave an uninstantiated job
          // in Node's ESM registry (for example a barrel that the broker had to
          // take over after an unsupported sibling threw). require() then trips
          // the require-ESM bridge assertion "Unexpected module status 0", and
          // that require() also poisons the entry for any later import(), so the
          // sync attempt has to be skipped rather than retried. JSON and native
          // assets stay on require() because import() needs different
          // assertion/loader semantics for them.
          const importerFile = stripQueryAndHash(importer);
          enforceEvalRequirePolicy({
            importerFile,
            specifier,
            resolved: resolvedFile,
            override: getEvalRequireOverride(specifier, resolvedFile),
          });
          const resolvedImport = resolveExternalImportTarget(
            resolvedFile,
            importer,
            specifier,
            kind
          );
          fallbackFile = resolvedImport.resolvedFile;
          value = unwrapCjsNamespace(
            await import(resolvedImport.target),
            resolvedImport.resolvedFile
          );
          hasValue = true;
        }
        if (!hasValue) {
          try {
            value = requireFn(specifier, resolvedId ?? null);
            hasValue = true;
          } catch (error) {
            if (!isErrRequireEsm(error)) {
              throw error;
            }

            const isFileSpecifier =
              specifier.startsWith('.') || path.isAbsolute(specifier);
            const isPackageSpecifier =
              !isFileSpecifier && !isBuiltinSpecifier(specifier);
            if (resolvedId && isPackageSpecifier) {
              try {
                value = requireFn(specifier, null);
                hasValue = true;
              } catch (retryError) {
                if (!isErrRequireEsm(retryError)) {
                  throw retryError;
                }
              }
            }

            if (!hasValue) {
              value = await import(importTarget);
              hasValue = true;
            }
          }
        }

        return value;
      };

      let value;
      try {
        value = await loadWithNode();
      } catch (error) {
        if (!isSessionActive(sessionId)) return abandonStaleSession();
        if (
          resolvedFile &&
          isNodeModulesId(resolvedFile) &&
          isUnknownFileExtensionError(error)
        ) {
          debug('external:fallback-broker', {
            specifier,
            resolvedId,
            importer,
            errorCode: error?.code,
          });
          return loadModule(resolvedFile, importer, specifier, sessionId);
        }
        throw error;
      }

      if (!isSessionActive(sessionId)) return abandonStaleSession();

      const module = createSyntheticModule(cacheId, toSyntheticExports(value));
      if (fallbackFile !== undefined) {
        fallbackModules.set(module, fallbackFile);
      }
      debug('external:done', {
        specifier,
        resolvedId,
        durationMs: Date.now() - start,
      });
      return module;
    })();

    externalInFlight.set(cacheId, task);
    try {
      const result = await task;
      return isSessionActive(sessionId) ? result : abandonStaleSession();
    } finally {
      if (externalInFlight.get(cacheId) === task) {
        externalInFlight.delete(cacheId);
      }
    }
  };

  const shouldLoadNodeModulesAssetWithBroker = (resolvedId) => {
    if (!isNodeModulesId(resolvedId)) return false;

    const resolvedFile = stripQueryAndHash(resolvedId);
    if (!path.isAbsolute(resolvedFile)) return false;

    const extension = path.extname(resolvedFile);
    if (!extension) return false;
    if (extension === '.json' || extension === '.node') return false;
    return !state.evalOptions.extensions?.includes(extension);
  };

  const shouldLoadAsExternalModule = (
    specifier,
    resolvedId,
    explicitExternal
  ) => {
    if (shouldLoadNodeModulesAssetWithBroker(resolvedId)) {
      return false;
    }

    if (explicitExternal || isBuiltinSpecifier(specifier)) {
      return true;
    }

    return isNodeModulesId(resolvedId);
  };

  const linkModule = async (module, sessionId = activeSessionId) => {
    if (!isSessionActive(sessionId)) return abandonStaleSession();
    const cached = linkPromises.get(module);
    if (cached) {
      const result = await cached;
      return isSessionActive(sessionId) ? result : abandonStaleSession();
    }
    if (module.status !== 'unlinked') return module;
    const linking = (async () => {
      try {
        await module.link((specifier, referencingModule) =>
          resolveModule(
            specifier,
            referencingModule.identifier,
            'import',
            sessionId,
            moduleStates.get(referencingModule)
          )
        );
        if (!isSessionActive(sessionId)) return abandonStaleSession();
        return module;
      } catch (error) {
        if (!isSessionActive(sessionId)) return abandonStaleSession();
        // The vm SourceTextModule is now in 'errored' (or partially-linked)
        // state and can never be re-linked. With reuseModules:true the cached
        // module would otherwise stick around and short-circuit linkModule's
        // status guard above on the next session — surfacing the original
        // failure forever even after the user fixes the underlying problem.
        // Drop it so the next LOAD rebuilds a fresh SourceTextModule.
        const identifier =
          typeof module.identifier === 'string' ? module.identifier : null;
        if (identifier) {
          evictPoisonedModule(toSourceModuleId(identifier));
        }
        // ERR_VM_MODULE_LINK_FAILURE means a dependency is in "errored" state.
        // Node chains .cause through the link failure hierarchy. Walk to the
        // deepest cause to surface the original evaluation error (e.g. a
        // TypeError in user code), not intermediate "resolved to errored" hops.
        if (error?.code === 'ERR_VM_MODULE_LINK_FAILURE') {
          let rootCause = error;
          while (rootCause.cause instanceof Error) {
            rootCause = rootCause.cause;
          }
          if (rootCause !== error) {
            const enhanced = new Error(
              `${error.message}\n` +
                `  Root cause: ${rootCause.name ?? 'Error'}: ${
                  rootCause.message
                }`
            );
            enhanced.cause = rootCause;
            throw enhanced;
          }
        }
        throw error;
      } finally {
        linkPromises.delete(module);
      }
    })();
    linkPromises.set(module, linking);
    return linking;
  };

  const resolveModuleOfFile = async (specifier, importer, kind, sessionId) => {
    if (!isSessionActive(sessionId)) return abandonStaleSession();
    const importerId = toSourceModuleId(importer);
    if (env.WYW_DEBUG_EVAL_RESOLVE) {
      writeStderr(
        `[wyw-eval-runner:resolve] ${JSON.stringify({
          specifier,
          importer: importerId,
          kind,
        })}\n`
      );
    }
    if (specifier === REACT_REFRESH_VIRTUAL_ID) {
      return createSyntheticModule(specifier, reactRefreshRuntime);
    }

    if (
      specifier.startsWith(VITE_VIRTUAL_PREFIX) ||
      specifier.startsWith('virtual:')
    ) {
      return createSyntheticModule(specifier, { default: {} });
    }

    const key = `${kind}:${importerId}:${specifier}`;
    const cached = resolveCache.get(key);
    if (cached) {
      if (!cached.resolvedId) {
        if (state.evalOptions.errors === 'loose') {
          return createSyntheticModule(specifier, { default: undefined });
        }
        throw new Error(
          [
            `[wyw-in-js] Unable to resolve "${specifier}" during evaluation.`,
            ``,
            `importer: ${importerId}`,
            `hint: check eval.resolver/customResolver or add importOverrides for this specifier.`,
          ].join('\n')
        );
      }

      const normalized = normalizeEvalId(
        cached.resolvedId,
        specifier,
        importerId,
        kind
      );
      const treatExternal = shouldLoadAsExternalModule(
        specifier,
        normalized,
        cached.external
      );

      if (treatExternal) {
        const externalModule = await loadExternalModule(
          normalized,
          importerId,
          specifier,
          kind,
          sessionId
        );
        if (!isSessionActive(sessionId)) return abandonStaleSession();
        return externalModule;
      }

      return loadModule(normalized, importerId, specifier, sessionId);
    }

    const inFlight = resolveInFlight.get(key);
    if (inFlight) {
      const result = await inFlight;
      return isSessionActive(sessionId) ? result : abandonStaleSession();
    }

    const task = (async () => {
      const resolved = await request(
        'RESOLVE',
        {
          specifier,
          importerId,
          kind,
        },
        sessionId
      );

      if (resolved.error) {
        throw deserializeError(resolved.error);
      }

      const normalized = resolved.resolvedId
        ? normalizeEvalId(resolved.resolvedId, specifier, importerId, kind)
        : resolved.resolvedId;
      if (env.WYW_DEBUG_EVAL_RESOLVE) {
        writeStderr(
          `[wyw-eval-runner:resolved] ${JSON.stringify({
            specifier,
            importer: importerId,
            resolved: resolved.resolvedId ?? null,
            normalized: normalized ?? null,
            external: Boolean(resolved.external),
          })}\n`
        );
      }

      resolveCache.set(key, {
        resolvedId: normalized,
        external: Boolean(resolved.external),
      });

      if (!normalized) {
        if (state.evalOptions.errors === 'loose') {
          return createSyntheticModule(specifier, { default: undefined });
        }
        throw new Error(
          [
            `[wyw-in-js] Unable to resolve "${specifier}" during evaluation.`,
            ``,
            `importer: ${importerId}`,
            `hint: check eval.resolver/customResolver or add importOverrides for this specifier.`,
          ].join('\n')
        );
      }

      const treatExternal = shouldLoadAsExternalModule(
        specifier,
        normalized,
        resolved.external
      );

      if (treatExternal) {
        return loadExternalModule(
          normalized,
          importerId,
          specifier,
          kind,
          sessionId
        );
      }

      return loadModule(normalized, importerId, specifier, sessionId);
    })();

    resolveInFlight.set(key, task);
    try {
      const result = await task;
      return isSessionActive(sessionId) ? result : abandonStaleSession();
    } finally {
      if (resolveInFlight.get(key) === task) {
        resolveInFlight.delete(key);
      }
    }
  };

  // Resolution does not depend on the variant of the importer, so it is
  // cached per file; the edge it makes belongs to the importing variant:
  // `importer` is the identifier of the importing module (or of the variant
  // whose dynamic import asked), and `variant` its state.
  resolveModule = async (
    specifier,
    importer,
    kind,
    sessionId = activeSessionId,
    variant = variantStates.get(String(importer))
  ) => {
    const module = await resolveModuleOfFile(
      specifier,
      importer,
      kind,
      sessionId
    );
    if (variant) {
      if (fallbackModules.has(module)) {
        addRuntimeRecord(
          variant,
          'fallback',
          specifier,
          fallbackModules.get(module)
        );
      } else if (moduleStates.has(module)) {
        variant.edges.add(moduleStates.get(module));
      }
    }
    return module;
  };

  const loadModuleUnqueued = async (
    id,
    importer,
    requestSpec,
    sessionId,
    sessionRef
  ) => {
    if (!isSessionActive(sessionId)) return abandonStaleSession();
    let cached = moduleCache.get(id);
    const loadStart = Date.now();
    const loaded = await request(
      'LOAD',
      {
        id,
        importerId: importer,
        request: requestSpec ?? null,
      },
      sessionId
    );
    if (!isSessionActive(sessionId)) return abandonStaleSession();
    debug('load:done', {
      id,
      importer,
      durationMs: Date.now() - loadStart,
    });
    if (loaded.error) {
      // Surface the importer + specifier alongside the broker's message.
      // Without this, ENOENT and similar load failures bubble up as a bare
      // path (or, after Node's VM wraps them, as the opaque
      // ERR_VM_MODULE_STATUS) leaving no clue which file's import is broken.
      const detail = [
        `[wyw-in-js] Failed to load module during evaluation.`,
        `  importer: ${importer ?? '(unknown)'}`,
        `  request:  ${requestSpec ?? id}`,
        `  resolved: ${id}`,
        `  cause:    ${loaded.error.message}`,
      ].join('\n');
      // The importer's SourceTextModule (if it was already created and
      // cached) compiled this `import` against `id`; reusing it next session
      // would link against the same id and either re-trigger the failure or
      // skip linking via the status guard. Drop both so the next session
      // pulls fresh code for both ends of the broken edge.
      if (importer && importer !== id) {
        evictPoisonedModule(toSourceModuleId(importer));
      }
      evictPoisonedModule(id);
      const enhanced = new Error(detail);
      enhanced.cause = deserializeError(loaded.error);
      throw enhanced;
    }

    cached = moduleCache.get(id);
    try {
      if (loaded.resetModule === true) {
        resetSingleModuleState(id);
        moduleOnly.delete(id);
        cached = undefined;

        if (id === state.entrypoint) {
          resolveCache.clear();
        }
      }

      if (loaded.only) {
        const current = moduleOnly.get(id) ?? [];
        moduleOnly.set(id, mergeOnly(current, loaded.only));
      }

      if (loaded.exports) {
        // Serialized exports are a narrow slice — only the keys the importer
        // requested. If we have a fully evaluated module (in moduleCache or as
        // a variant), prefer it: its namespace has ALL exports, so any consumer
        // can link against it without "does not provide export" errors.
        //
        // An evaluated variant is only safe to reuse when its namespace covers
        // the serialized key set. A narrow variant that was evaluated first may
        // lack exports that a wider consumer needs (the 4df6e915 race).
        const requiredKeys = Object.keys(loaded.exports);
        const coversKeys = (mod) => {
          const ns = mod.namespace;
          return requiredKeys.every((k) => k in ns);
        };

        let evaluated =
          cached && cached.status === 'evaluated' && coversKeys(cached)
            ? cached
            : undefined;

        if (!evaluated) {
          const variants = moduleVariants.get(id);
          if (variants) {
            evaluated = Array.from(variants.values()).find(
              (variant) => variant.status === 'evaluated' && coversKeys(variant)
            );
          }
        }

        if (evaluated) {
          return evaluated;
        }

        // Reuse a previously created SyntheticModule for this exact serialized set
        if (loaded.hash) {
          const existing = getModuleVariant(id, loaded.hash);
          if (existing) {
            return existing;
          }
        }

        const exportsValue = {};
        Object.entries(loaded.exports).forEach(([key, serialized]) => {
          exportsValue[key] = deserializeValue(serialized);
        });
        const module = createSyntheticModule(id, exportsValue, false);
        if (loaded.hash) {
          setModuleVariant(id, loaded.hash, module);
        }
        return module;
      }

      const usePrimaryCache = isFullModuleLoad(loaded);
      if (usePrimaryCache) {
        const current = moduleCache.get(id);
        if (current && loaded.hash && moduleHashes.get(id) === loaded.hash) {
          return current;
        }
      } else if (loaded.hash) {
        const variant = getModuleVariant(id, loaded.hash);
        if (variant) {
          return variant;
        }
      }

      // The broker omits `code` entirely when it expects the runner to reuse a
      // cached module via the hash-match short-circuit above — an empty
      // string is a legitimate LoadResult in its own right (a module whose
      // runtime footprint genuinely shakes down to zero bytes, e.g. a
      // types-only module reached through a barrel's `export *`). Reaching
      // this point with `code` truly absent means the broker's "what runner
      // has" mirror is out of sync with our actual moduleCache/moduleVariants
      // — fail loudly rather than feeding undefined source into
      // vm.SourceTextModule.
      if (loaded.code == null) {
        throw new Error(
          `[wyw-in-js] LoadResult for ${id} has no code but no cached module ` +
            `matched hash ${loaded.hash ?? '(none)'}. ` +
            `This indicates a broker/runner cache desync.`
        );
      }

      if (usePrimaryCache) {
        resetSingleModuleState(id, cached);
      }

      const vid = toVersionedModuleIdentifier(id, loaded.hash);
      const variantState = createVariantState(id, vid);
      const module = new vm.SourceTextModule(
        `${buildPreamble(id, vid)}${loaded.code ?? ''}`,
        {
          context: state.context,
          identifier: vid,
          initializeImportMeta(meta, targetModule) {
            const identifier =
              typeof targetModule.identifier === 'string'
                ? targetModule.identifier
                : id;
            const fileId = stripQueryAndHash(identifier);
            // eslint-disable-next-line no-param-reassign
            meta.url = path.isAbsolute(fileId)
              ? pathToFileURL(fileId).href
              : fileId;
          },
          importModuleDynamically(specifier, referencingModule) {
            const dynamicSessionId = sessionRef.id;
            return resolveModule(
              specifier,
              referencingModule.identifier,
              'dynamic-import',
              dynamicSessionId,
              moduleStates.get(referencingModule)
            );
          },
        }
      );
      moduleStates.set(module, variantState);

      if (usePrimaryCache) {
        moduleCache.set(id, module);
        if (loaded.hash) {
          moduleHashes.set(id, loaded.hash);
        }
      } else if (loaded.hash) {
        setModuleVariant(id, loaded.hash, module);
      }
      return module;
    } catch (error) {
      if (importer && importer !== id) {
        evictPoisonedModule(toSourceModuleId(importer));
      }
      evictPoisonedModule(id);
      throw error;
    }
  };

  loadModule = async (
    id,
    importer,
    requestSpec,
    sessionId = activeSessionId
  ) => {
    if (!isSessionActive(sessionId)) return abandonStaleSession();
    const sessionRef = activeSessionRef;
    const predecessor = loadInFlight.get(id);
    const task = predecessor
      ? (async () => {
          await predecessor;
          if (!isSessionActive(sessionId)) return abandonStaleSession();
          return loadModuleUnqueued(
            id,
            importer,
            requestSpec,
            sessionId,
            sessionRef
          );
        })()
      : loadModuleUnqueued(id, importer, requestSpec, sessionId, sessionRef);
    loadInFlight.set(id, task);
    try {
      const result = await task;
      return isSessionActive(sessionId) ? result : abandonStaleSession();
    } finally {
      if (loadInFlight.get(id) === task) {
        loadInFlight.delete(id);
      }
    }
  };

  // `vid` is the identifier of the importing variant, which resolveModule
  // records the edge on; warnings name the module by its LOAD id. onExecute
  // hears of every import with a string specifier, before it resolves.
  const createDynamicImportFn = (
    vid,
    sessionRef,
    importer,
    onExecute,
    variant
  ) => {
    return async (specifier) => {
      const sessionId = sessionRef.id;
      if (typeof specifier !== 'string') {
        sendWarn({
          code: 'eval-error',
          message:
            '[wyw-in-js] Dynamic import with non-string specifier during eval.',
          importer,
        });
        if (state.evalOptions.errors === 'strict') {
          throw new Error(
            `[wyw-in-js] Dynamic import with non-string specifier is not supported during eval.\n` +
              `importer: ${importer}\n` +
              `hint: make it a string literal or mock the import via importOverrides.`
          );
        }
        return createSyntheticModule(`dynamic:${String(specifier)}`, {
          default: undefined,
        });
      }

      sendWarn({
        code: 'dynamic-import',
        message: `[wyw-in-js] Dynamic import executed during eval: ${specifier}`,
        importer,
        specifier,
      });
      onExecute(specifier);

      const resolved = await resolveModule(
        specifier,
        vid,
        'dynamic-import',
        sessionId,
        variant
      );
      if (!isSessionActive(sessionId)) return abandonStaleSession();
      await linkModule(resolved, sessionId);
      if (!isSessionActive(sessionId)) return abandonStaleSession();
      const evaluation = resolved.evaluate();
      dynamicEvaluations.add(evaluation);
      try {
        await evaluation;
      } catch (error) {
        // A fire-and-forget import from an old VM may reject after INIT has
        // installed a replacement context. Keep that stale promise abandoned
        // instead of turning its rejection into an unhandled process failure.
        if (!isSessionActive(sessionId)) return abandonStaleSession();
        throw error;
      } finally {
        dynamicEvaluations.delete(evaluation);
      }
      if (!isSessionActive(sessionId)) return abandonStaleSession();
      return resolved;
    };
  };

  const getModuleData = (id) => {
    const cached = moduleData.get(id);
    if (cached) return cached;

    const filename = stripQueryAndHash(id);
    const exportsValue = {};
    const moduleObj = { exports: exportsValue };
    const data = {
      exports: exportsValue,
      module: moduleObj,
      filename,
      dirname: path.dirname(filename),
    };

    moduleData.set(id, data);
    return data;
  };

  // The require and the dynamic import of one variant of module `id`. A
  // require() fallback and an executed dynamic import are recorded on the
  // variant.
  const getVariantFunctions = (id, vid, sessionRef) => {
    const variant = ensureVariantState(id, vid);
    if (!variant.functions) {
      variant.functions = {
        require: createRequireFn(vid, (specifier, file) =>
          addRuntimeRecord(variant, 'fallback', specifier, file)
        ),
        dynamicImport: createDynamicImportFn(
          vid,
          sessionRef,
          id,
          (specifier) =>
            addRuntimeRecord(variant, 'dynamic-import', specifier, null),
          variant
        ),
      };
    }
    return variant.functions;
  };

  // Walks the linked graph of `rootModule` over the edges of its variants,
  // modules reused from earlier evaluations included. Returns the runtime
  // records of every variant on the way, and the LOAD ids of the modules that
  // have a fallback at or below them.
  const collectRuntimeFallbacks = (rootModule) => {
    const visited = new Set();
    const root = moduleStates.get(rootModule);
    const queue = root ? [root] : [];
    for (let index = 0; index < queue.length; index += 1) {
      const variant = queue[index];
      if (!visited.has(variant)) {
        visited.add(variant);
        variant.edges.forEach((edge) => queue.push(edge));
      }
    }

    const importers = new Map();
    const runtimeDependencies = [];
    const marked = [];
    visited.forEach((variant) => {
      variant.edges.forEach((edge) => {
        if (!importers.has(edge)) importers.set(edge, []);
        importers.get(edge).push(variant);
      });
      let hasFallback = false;
      variant.records.forEach((record) => {
        runtimeDependencies.push(record);
        if (record.kind === 'fallback') hasFallback = true;
      });
      if (hasFallback) marked.push(variant);
    });

    const markedSet = new Set(marked);
    for (let index = 0; index < marked.length; index += 1) {
      importers.get(marked[index])?.forEach((importer) => {
        if (markedSet.has(importer)) return;
        markedSet.add(importer);
        marked.push(importer);
      });
    }

    const runtimeFallbackModules = Array.from(
      new Set(marked.map((variant) => variant.moduleId))
    );
    return { runtimeDependencies, runtimeFallbackModules };
  };

  const collectModuleExports = () => {
    const exportsByModule = {};
    const debugEvalFiles = state.debugEvalFiles ? {} : undefined;

    moduleOnly.forEach((only, id) => {
      if (!only || only.length === 0) return;

      const module = moduleCache.get(id) ?? moduleLastVariant.get(id);
      const data = moduleData.get(id);
      if (!module || !data) return;

      // The broker already has the serialized exports for this exact variant
      // from a prior eval session. Re-serializing here just wastes CPU on the
      // runner side and bloats the EVAL_RESULT payload. Same variant identifier
      // ⇒ same namespace ⇒ no change to send.
      const moduleIdentifier =
        typeof module.identifier === 'string' ? module.identifier : id;
      if (sentNamespaceIdentifiers.get(id) === moduleIdentifier) {
        return;
      }

      // .namespace is only safe on fully evaluated modules. Modules that
      // errored or were never evaluated (stale from a prior failed session
      // with reuseModules) have TDZ bindings that crash Object.keys().
      if (module.status !== 'evaluated') {
        sendWarn({
          code: 'eval-stale-module',
          message:
            `[wyw-in-js] Skipping export collection for ${id}: ` +
            `module status is "${module.status}" (expected "evaluated"). ` +
            `Cached exports for this module may be stale.`,
        });
        return;
      }

      const { namespace } = module;
      const hasNamespace =
        namespace &&
        typeof namespace === 'object' &&
        Object.keys(namespace).length;
      const source = hasNamespace ? namespace : data.module.exports;

      const discoveredKeys = Object.keys(source ?? {}).filter(
        (key) => key !== '__wywPreval' && key !== 'side-effect' && key !== '*'
      );
      const requestedKeys = only.filter(
        (key) => key !== '__wywPreval' && key !== 'side-effect' && key !== '*'
      );
      const keys = Array.from(new Set([...requestedKeys, ...discoveredKeys]));

      if (keys.length === 0) return;

      const serialized = {};
      const debugExports = state.debugEvalFiles ? {} : undefined;
      keys.forEach((key) => {
        const value = resolveExportValue(source, key);
        try {
          serialized[key] = serializeValue(value, {
            rootLabel: 'module exports',
            path: [id, key],
          });
          if (debugExports) {
            debugExports[key] = {
              serialized: serialized[key],
              status: 'serialized',
            };
          }
        } catch (error) {
          if (debugExports) {
            debugExports[key] = {
              reason: serializeDebugReason(error),
              status: 'stringified',
              stringified: stringifyDebugValue(value),
            };
          }
          // Skip non-serializable exports when caching eval values.
        }
      });

      if (debugEvalFiles && debugExports && Object.keys(debugExports).length) {
        debugEvalFiles[id] = {
          exports: debugExports,
        };
      }

      if (Object.keys(serialized).length) {
        exportsByModule[id] = serialized;
        sentNamespaceIdentifiers.set(id, moduleIdentifier);
      }
    });

    return { debugEvalFiles, modules: exportsByModule };
  };

  // The values of `__wywPreval` of the evaluated module.
  const getPrevalValues = (id, module) => {
    const data = getModuleData(id);
    const exportsValue = data.module.exports;
    const hasPrevalExport =
      exportsValue &&
      typeof exportsValue === 'object' &&
      '__wywPreval' in exportsValue;
    const { namespace } = module;
    const hasPrevalNamespace =
      namespace && typeof namespace === 'object' && '__wywPreval' in namespace;
    if (!hasPrevalExport && !hasPrevalNamespace) return null;

    const preval = hasPrevalExport
      ? exportsValue.__wywPreval
      : namespace.__wywPreval;
    if (!preval || typeof preval !== 'object') return null;

    const values = {};
    const debugPreval = state.debugEvalFiles ? {} : undefined;
    Object.entries(preval).forEach(([key, lazy]) => {
      let value;
      try {
        value = typeof lazy === 'function' ? lazy() : lazy;
      } catch (error) {
        value = error;
      }
      Object.assign(values, serializePreval({ [key]: value }));
      if (debugPreval) {
        debugPreval[key] = {
          serialized: values[key],
          status: 'serialized',
        };
      }
    });

    return { debugPreval, values };
  };

  async function evaluateEntrypoint(id) {
    const sessionId = activeSessionId;
    const evalStart = Date.now();
    debug('eval:start', id);
    const module = await loadModule(id, id, id, sessionId);
    debug('eval:loaded', { id, durationMs: Date.now() - evalStart });
    await linkModule(module, sessionId);
    debug('eval:linked', { id, durationMs: Date.now() - evalStart });
    await module.evaluate();
    debug('eval:evaluated', { id, durationMs: Date.now() - evalStart });

    const { debugEvalFiles, modules } = collectModuleExports();
    const preval = getPrevalValues(id, module);
    // After the values: a lazy value of `__wywPreval` may reach a fallback.
    const fallbacks = collectRuntimeFallbacks(module);

    const debugPreval = preval?.debugPreval;
    if (debugEvalFiles && debugPreval && Object.keys(debugPreval).length) {
      debugEvalFiles[id] = {
        ...(debugEvalFiles[id] ?? {}),
        preval: debugPreval,
      };
    }

    return {
      ...fallbacks,
      debugEvalFiles,
      modules,
      values: preval?.values ?? null,
    };
  }

  const handleMessage = async (message) => {
    switch (message.type) {
      case 'INIT': {
        const initSessionId = Number.isSafeInteger(message.payload.sessionId)
          ? message.payload.sessionId
          : activeSessionId + 1;
        try {
          const initStart = Date.now();
          debug('init:start', message.payload.entrypoint ?? 'eval-runner');
          const sessionChanged = initSessionId !== activeSessionId;
          const hasUnfinishedSessionWork =
            sessionChanged &&
            (pending.size > 0 ||
              loadResultChunks.size > 0 ||
              loadInFlight.size > 0 ||
              externalInFlight.size > 0 ||
              dynamicEvaluations.size > 0 ||
              resolveInFlight.size > 0 ||
              linkPromises.size > 0);
          activeSessionId = initSessionId;
          if (sessionChanged) {
            // Requests from the previous logical session must never resume
            // inside the context initialized below. Dropping them keeps
            // abandoned fire-and-forget imports pending without producing
            // unhandled errors.
            pending.clear();
            loadResultChunks.clear();
          }
          const encodedGlobals = message.payload.evalOptions.globals ?? {};
          const nextGlobalsSignature = JSON.stringify(
            canonicalizeForHash(encodedGlobals)
          );
          const nextFeatures = message.payload.features ?? {};
          const nextDebugEvalFiles = Boolean(message.payload.debugEvalFiles);
          const nextEntrypoint = message.payload.entrypoint ?? 'eval-runner';
          const nextHappyDomEnabled = isFeatureEnabled(
            nextFeatures,
            'happyDOM',
            nextEntrypoint
          );
          const globalsChanged =
            state.globalsSignature !== null &&
            state.globalsSignature !== nextGlobalsSignature;
          const reuseModules = Boolean(message.payload.reuseModules);
          const nextGlobals =
            reuseModules && !globalsChanged && state.globalsSignature !== null
              ? state.evalOptions.globals
              : decodeGlobals(encodedGlobals, evaluateGlobalFunction);
          const nextEvalOptions = {
            ...message.payload.evalOptions,
            globals: nextGlobals,
          };

          const canReuseContext =
            state.context &&
            state.happyDomEnabled === nextHappyDomEnabled &&
            !globalsChanged &&
            !hasUnfinishedSessionWork;

          if (canReuseContext && reuseModules) {
            activeSessionRef.id = initSessionId;
            // Clear resolution caches between sessions even when reusing modules.
            // The broker rebuilds onlyByModule from scratch each session (cleared
            // in evaluate()). If the runner's resolveCache persists, RESOLVE
            // requests for previously-seen (importer, specifier) pairs are
            // skipped, preventing the broker from learning what exports are
            // needed. This can cause a barrel module to be served with a stale
            // `only` set that's missing exports a consumer actually imports,
            // leading to "does not provide an export named 'X'" link errors.
            resolveCache.clear();
            resolveInFlight.clear();
            loadInFlight.clear();
            state.evalOptions = nextEvalOptions;
            state.features = nextFeatures;
            state.debugEvalFiles = nextDebugEvalFiles;
            state.entrypoint = nextEntrypoint;
            Object.assign(state.context, {
              __dirname: path.dirname(nextEntrypoint),
              __filename: nextEntrypoint,
              ...nextEvalOptions.globals,
              __wyw_getModule: getModuleData,
              __wyw_getVariant: (moduleId, vid) =>
                getVariantFunctions(moduleId, vid, activeSessionRef),
            });
            state.globalsSignature = nextGlobalsSignature;
            debug('init:reuse', Date.now() - initStart);
            send({
              type: 'INIT_ACK',
              id: message.id,
              modulesReset: false,
            });
            break;
          }

          resetEvaluationState();
          state.evalOptions = nextEvalOptions;
          state.features = nextFeatures;
          state.debugEvalFiles = nextDebugEvalFiles;
          state.entrypoint = nextEntrypoint;
          debug('init:globals', Date.now() - initStart);
          const nextSessionRef = { id: initSessionId };

          const windowStart = Date.now();
          const { context, teardown } = await createVmContext(
            state.entrypoint,
            state.features,
            {
              ...state.evalOptions.globals,
              __wyw_getModule: getModuleData,
              __wyw_getVariant: (moduleId, vid) =>
                getVariantFunctions(moduleId, vid, nextSessionRef),
            }
          );
          if (!isSessionActive(initSessionId)) {
            teardown();
            break;
          }
          debug('init:context', Date.now() - windowStart);
          activeSessionRef = nextSessionRef;
          state.context = context;
          state.teardown = teardown;
          state.happyDomEnabled = nextHappyDomEnabled;
          state.globalsSignature = nextGlobalsSignature;

          // Full context rebuild ⇒ moduleCache was cleared by resetEvaluationState.
          send({ type: 'INIT_ACK', id: message.id, modulesReset: true });
          debug('init:done', Date.now() - initStart);
        } catch (error) {
          if (!isSessionActive(initSessionId)) break;
          send({
            type: 'INIT_ACK',
            id: message.id,
            error: serializeError(error),
          });
        }
        break;
      }
      case 'EVAL': {
        evictedThisSession.clear();
        try {
          const {
            debugEvalFiles,
            values,
            modules,
            runtimeDependencies,
            runtimeFallbackModules,
          } = await evaluateEntrypoint(message.payload.id);
          send({
            type: 'EVAL_RESULT',
            id: message.id,
            payload: {
              ...(debugEvalFiles ? { debugEvalFiles } : {}),
              values,
              modules,
              evictedIds: Array.from(evictedThisSession),
              runtimeDependencies,
              runtimeFallbackModules,
            },
          });
        } catch (error) {
          send({
            type: 'EVAL_RESULT',
            id: message.id,
            payload: {
              values: null,
              evictedIds: Array.from(evictedThisSession),
            },
            error: serializeError(error),
          });
        }
        break;
      }
      case 'RESOLVE_RESULT': {
        resolvePending(message.id, message.payload);
        break;
      }
      case 'LOAD_RESULT': {
        handleLoadResult(message.id, message.payload);
        break;
      }
      default:
        break;
    }
  };

  // stdin carries one JSON message per line. A line that is not a protocol
  // message is reported on stderr and dropped instead of taking the runner, and
  // every evaluation in flight with it, down.
  const parseStdinMessage = (line) => {
    let message;
    let problem = null;
    try {
      message = JSON.parse(line);
      if (
        !isPlainObject(message) ||
        typeof message.type !== 'string' ||
        !isPlainObject(message.payload)
      ) {
        problem = 'not a protocol message';
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }

    if (problem === null) return message;

    const preview =
      line.length > MALFORMED_MESSAGE_PREVIEW_LENGTH
        ? `${line.slice(0, MALFORMED_MESSAGE_PREVIEW_LENGTH)}… (${
            line.length
          } chars)`
        : line;
    writeStderr(
      `[wyw-eval-runner] Dropped malformed stdin message (${problem}): ${preview}\n`
    );
    return null;
  };

  const teardown = () => {
    if (state.teardown) {
      state.teardown();
    }
  };

  return { handleMessage, parseStdinMessage, teardown };
};
