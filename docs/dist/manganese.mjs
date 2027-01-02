// This code implements the `-sMODULARIZE` settings by taking the generated
// JS program code (INNER_JS_CODE) and wrapping it in a factory function.

// When targeting node and ES6 we use `await import ..` in the generated code
// so the outer function needs to be marked as async.
async function Module(moduleArg = {}) {
  var Module = moduleArg;
// include: shell.js
// include: minimum_runtime_check.js
// end include: minimum_runtime_check.js
// The Module object: Our interface to the outside world. We import
// and export values on it. There are various ways Module can be used:
// 1. Not defined. We create it here
// 2. A function parameter, function(moduleArg) => Promise<Module>
// 3. pre-run appended it, var Module = {}; ..generated code..
// 4. External script tag defines var Module.
// We need to check if Module already exists (e.g. case 3 above).
// Substitution will be replaced with actual code on later stage of the build,
// this way Closure Compiler will not mangle it (e.g. case 4. above).
// Note that if you want to run closure, and also to use Module
// after the generated code, you will need to define   var Module = {};
// before the code. Then that object will be used in the code, and you
// can continue to use Module afterwards as well.
// Determine the runtime environment we are in. You can customize this by
// setting the ENVIRONMENT setting at compile time.
// Attempt to auto-detect the environment
var ENVIRONMENT_IS_WEB = !!globalThis.window;

var ENVIRONMENT_IS_WORKER = !!globalThis.WorkerGlobalScope;

// N.b. Electron.js environment is simultaneously a NODE-environment, but
// also a web environment.
var ENVIRONMENT_IS_NODE = globalThis.process?.versions?.node && globalThis.process?.type != "renderer";

var ENVIRONMENT_IS_SHELL = !ENVIRONMENT_IS_WEB && !ENVIRONMENT_IS_NODE && !ENVIRONMENT_IS_WORKER;

// Three configurations we can be running in:
// 1) We could be the application main() thread running in the main JS UI thread. (ENVIRONMENT_IS_WORKER == false and ENVIRONMENT_IS_PTHREAD == false)
// 2) We could be the application main() running directly in a worker. (ENVIRONMENT_IS_WORKER == true, ENVIRONMENT_IS_PTHREAD == false)
// 3) We could be an application pthread running in a worker. (ENVIRONMENT_IS_WORKER == true and ENVIRONMENT_IS_PTHREAD == true)
// The way we signal to a worker that it is hosting a pthread is to construct
// it with a specific name.
var ENVIRONMENT_IS_PTHREAD = ENVIRONMENT_IS_WORKER && globalThis.name == "em-pthread";

if (ENVIRONMENT_IS_NODE) {
  // When building an ES module `require` is not normally available.
  // We need to use `createRequire()` to construct the require()` function.
  const {createRequire} = await (import("node:module"));
  /** @suppress{duplicate} */ var require = createRequire(import.meta.url);
  var worker_threads = require("node:worker_threads");
  globalThis.Worker = worker_threads.Worker;
  ENVIRONMENT_IS_WORKER = !worker_threads.isMainThread;
  // Under node we set `workerData` to `em-pthread` to signal that the worker
  // is hosting a pthread.
  ENVIRONMENT_IS_PTHREAD = ENVIRONMENT_IS_WORKER && worker_threads.workerData == "em-pthread";
}

// --pre-jses are emitted after the Module integration code, so that they can
// refer to Module (if they choose; they can also define Module)
var programArgs = [];

var thisProgram = "./this.program";

var quit_ = (status, toThrow) => {
  throw toThrow;
};

var _scriptName = import.meta.url;

// `/` should be present at the end if `scriptDirectory` is not empty
var scriptDirectory = "";

function locateFile(path) {
  return scriptDirectory + path;
}

// Hooks that are implemented differently in different runtime environments.
var readAsync, readBinary;

if (ENVIRONMENT_IS_NODE) {
  // These modules will usually be used on Node.js. Load them eagerly to avoid
  // the complexity of lazy-loading.
  var fs = require("node:fs");
  if (_scriptName.startsWith("file:")) {
    scriptDirectory = require("node:path").dirname(require("node:url").fileURLToPath(_scriptName)) + "/";
  }
  // include: node_shell_read.js
  readBinary = filename => {
    // We need to re-wrap `file://` strings to URLs.
    filename = isFileURI(filename) ? new URL(filename) : filename;
    var ret = fs.readFileSync(filename);
    return ret;
  };
  readAsync = async (filename, binary = true) => {
    // See the comment in the `readBinary` function.
    filename = isFileURI(filename) ? new URL(filename) : filename;
    var ret = fs.readFileSync(filename, binary ? undefined : "utf8");
    return ret;
  };
  // end include: node_shell_read.js
  if (process.argv.length > 1) {
    thisProgram = process.argv[1].replace(/\\/g, "/");
  }
  programArgs = process.argv.slice(2);
  quit_ = (status, toThrow) => {
    process.exitCode = status;
    throw toThrow;
  };
} else // Note that this includes Node.js workers when relevant (pthreads is enabled).
// Node.js workers are detected as a combination of ENVIRONMENT_IS_WORKER and
// ENVIRONMENT_IS_NODE.
if (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER) {
  try {
    scriptDirectory = new URL(".", _scriptName).href;
  } catch {}
  // Differentiate the Web Worker from the Node Worker case, as reading must
  // be done differently.
  if (!ENVIRONMENT_IS_NODE) {
    // include: web_or_worker_shell_read.js
    if (ENVIRONMENT_IS_WORKER) {
      readBinary = url => {
        var xhr = new XMLHttpRequest;
        xhr.open("GET", url, false);
        xhr.responseType = "arraybuffer";
        xhr.send(null);
        return new Uint8Array(/** @type{!ArrayBuffer} */ (xhr.response));
      };
    }
    readAsync = async url => {
      var response = await fetch(url, {
        credentials: "same-origin"
      });
      if (response.ok) {
        return response.arrayBuffer();
      }
      throw new Error(response.status + " : " + response.url);
    };
  }
} else {}

// Set up the out() and err() hooks, which are how we can print to stdout or
// stderr, respectively.
// Normally just binding console.log/console.error here works fine, but
// under node (with workers) we see missing/out-of-order messages so route
// directly to stdout and stderr.
// See https://github.com/emscripten-core/emscripten/issues/14804
var defaultPrint = console.log.bind(console);

var defaultPrintErr = console.error.bind(console);

if (ENVIRONMENT_IS_NODE) {
  var utils = require("node:util");
  var stringify = a => typeof a === "object" ? utils.inspect(a) : a;
  defaultPrint = (...args) => fs.writeSync(1, args.map(stringify).join(" ") + "\n");
  defaultPrintErr = (...args) => fs.writeSync(2, args.map(stringify).join(" ") + "\n");
}

var out = defaultPrint;

var err = defaultPrintErr;

// end include: shell.js
// include: preamble.js
// === Preamble library stuff ===
// Documentation for the public APIs defined in this file must be updated in:
//    site/source/docs/api_reference/preamble.js.rst
// A prebuilt local version of the documentation is available at:
//    site/build/text/docs/api_reference/preamble.js.txt
// You can also build docs locally as HTML or other formats in site/
// An online HTML version (which may be of a different version of Emscripten)
//    is up at https://emscripten.org/docs/api_reference/preamble.js.html
var wasmBinary;

// Wasm globals
var wasmModule;

//========================================
// Runtime essentials
//========================================
// whether we are quitting the application. no code should run after this.
// set in exit() and abort()
var ABORT = false;

// set by exit() and abort().  Passed to 'onExit' handler.
// NOTE: This is also used as the process return code in shell environments
// but only when noExitRuntime is false.
var EXITSTATUS;

// In STRICT mode, we only define assert() when ASSERTIONS is set.  i.e. we
// don't define it at all in release modes.  This matches the behaviour of
// MINIMAL_RUNTIME.
// TODO(sbc): Make this the default even without STRICT enabled.
/** @type {function(*, string=)} */ function assert(condition, text) {
  if (!condition) {
    // This build was created without ASSERTIONS defined.  `assert()` should not
    // ever be called in this configuration but in case there are callers in
    // the wild leave this simple abort() implementation here for now.
    abort(text);
  }
}

/**
 * Indicates whether filename is delivered via file protocol (as opposed to http/https)
 * @noinline
 */ var isFileURI = filename => filename.startsWith("file://");

// include: runtime_common.js
// include: runtime_exceptions.js
// Base Emscripten EH error class
class EmscriptenEH {}

class EmscriptenSjLj extends EmscriptenEH {}

// end include: runtime_exceptions.js
// include: runtime_debug.js
// end include: runtime_debug.js
// Support for growable heap + pthreads, where the buffer may change, so JS views
// must be updated.
function growMemViews() {
  // `updateMemoryViews` updates all the views simultaneously, so it's enough to check any of them.
  if (wasmMemory.buffer != HEAP8.buffer) {
    updateMemoryViews();
  }
}

if (ENVIRONMENT_IS_NODE && (ENVIRONMENT_IS_PTHREAD)) {
  // Create as web-worker-like an environment as we can.
  globalThis.self = globalThis;
  var parentPort = worker_threads.parentPort;
  // Deno and Bun already have `postMessage` defined on the global scope and
  // deliver messages to `globalThis.onmessage`, so we must not duplicate that
  // behavior here if `postMessage` is already present.
  if (!globalThis.postMessage) {
    parentPort.on("message", msg => globalThis.onmessage?.({
      data: msg
    }));
    globalThis.postMessage = msg => parentPort.postMessage(msg);
  }
  // Node.js Workers do not pass postMessage()s and uncaught exception events to the parent
  // thread necessarily in the same order where they were generated in sequential program order.
  // See https://github.com/nodejs/node/issues/59617
  // To remedy this, capture all uncaughtExceptions in the Worker, and sequentialize those over
  // to the same postMessage pipe that other messages use.
  process.on("uncaughtException", err => {
    postMessage({
      cmd: CMD_UNCAUGHT_EXN,
      error: err
    });
    // Also shut down the Worker to match the same semantics as if this uncaughtException
    // handler was not registered.
    // (n.b. this will not shut down the whole Node.js app process, but just the Worker)
    process.exit(1);
  });
}

// Memory management
var runtimeInitialized = false;

// When ALLOW_MEMORY_GROWTH is enabled, the conversion from Wasm
// memory to ArrayBuffer requires some additional logic.
function getMemoryBuffer() {
  return wasmMemory.buffer;
}

function updateMemoryViews() {
  // If we already have a heap that is resizeable/growable buffer we don't
  // need to do anything in updateMemoryViews.
  if (HEAP8?.buffer?.growable) return;
  var b = getMemoryBuffer();
  HEAP8 = new Int8Array(b);
  HEAP16 = new Int16Array(b);
  Module["HEAPU8"] = HEAPU8 = new Uint8Array(b);
  HEAPU16 = new Uint16Array(b);
  HEAP32 = new Int32Array(b);
  HEAPU32 = new Uint32Array(b);
  HEAPF32 = new Float32Array(b);
  HEAPF64 = new Float64Array(b);
  HEAP64 = new BigInt64Array(b);
}

// In non-standalone/normal mode, we create the memory here.
// include: runtime_init_memory.js
// Create the wasm memory. (Note: this only applies if IMPORTED_MEMORY is defined)
function initMemory() {
  if ((ENVIRONMENT_IS_PTHREAD)) {
    return;
  }
  if (Module["wasmMemory"]) {
    wasmMemory = Module["wasmMemory"];
  } else {
    var INITIAL_MEMORY = 268435456;
    /** @suppress {checkTypes} */ wasmMemory = new WebAssembly.Memory({
      "initial": INITIAL_MEMORY / 65536,
      // In theory we should not need to emit the maximum if we want "unlimited"
      // or 4GB of memory, but VMs error on that atm, see
      // https://github.com/emscripten-core/emscripten/issues/14130
      // And in the pthreads case we definitely need to emit a maximum. So
      // always emit one.
      "maximum": 32768,
      "shared": true
    });
  }
  updateMemoryViews();
}

// end include: runtime_init_memory.js
// include: memoryprofiler.js
// end include: memoryprofiler.js
// end include: runtime_common.js
function preRun() {}

function initRuntime() {
  runtimeInitialized = true;
  if (ENVIRONMENT_IS_PTHREAD) return;
  // Begin ATINITS hooks
  if (!Module["noFSInit"] && !FS.initialized) FS.init();
  TTY.init();
  SOCKFS.root = FS.mount(SOCKFS, {}, null);
  // End ATINITS hooks
  wasmExports["__wasm_call_ctors"]();
  // Begin ATPOSTCTORS hooks
  FS.ignorePermissions = false;
}

function postRun() {}

/**
 * @param {string|number=} what
 */ function abort(what) {
  what = `Aborted(${what})`;
  // TODO(sbc): Should we remove printing and leave it up to whoever
  // catches the exception?
  err(what);
  ABORT = true;
  what += ". Build with -sASSERTIONS for more info.";
  // Use a wasm runtime error, because a JS error might be seen as a foreign
  // exception, which means we'd run destructors on it. We need the error to
  // simply make the program stop.
  // FIXME This approach does not work in Wasm EH because it currently does not assume
  // all RuntimeErrors are from traps; it decides whether a RuntimeError is from
  // a trap or not based on a hidden field within the object. So at the moment
  // we don't have a way of throwing a wasm trap from JS. TODO Make a JS API that
  // allows this in the wasm spec.
  throw new WebAssembly.RuntimeError(what);
}

var wasmBinaryFile;

function findWasmBinary() {
  if (Module["locateFile"]) {
    return locateFile("manganese.wasm");
  }
  // Use bundler-friendly `new URL(..., import.meta.url)` pattern; works in browsers too.
  return new URL("manganese.wasm", import.meta.url).href;
}

function getBinarySync(file) {
  if (readBinary) {
    return readBinary(file);
  }
  // Throwing a plain string here, even though it not normally advisable since
  // this gets turning into an `abort` in instantiateArrayBuffer.
  throw "both async and sync fetching of the wasm failed";
}

async function getWasmBinary(binaryFile) {
  // If we don't have the binary yet, load it asynchronously using readAsync.
  if (!wasmBinary) {
    // Fetch the binary using readAsync
    try {
      // Await so a rejection is caught and falls back to getBinarySync.
      return await readAsync(binaryFile);
    } catch {}
  }
  // Otherwise, getBinarySync should be able to get it synchronously
  return getBinarySync(binaryFile);
}

async function instantiateArrayBuffer(binaryFile, imports) {
  try {
    var binary = await getWasmBinary(binaryFile);
    var instance = await WebAssembly.instantiate(binary, imports);
    return instance;
  } catch (reason) {
    err(`failed to asynchronously prepare wasm: ${reason}`);
    abort(reason);
  }
}

async function instantiateAsync(binary, binaryFile, imports) {
  if (!binary && !ENVIRONMENT_IS_NODE) {
    try {
      var response = fetch(binaryFile, {
        credentials: "same-origin"
      });
      var instantiationResult = await WebAssembly.instantiateStreaming(response, imports);
      return instantiationResult;
    } catch (reason) {
      // We expect the most common failure cause to be a bad MIME type for the binary,
      // in which case falling back to ArrayBuffer instantiation should work.
      err(`wasm streaming compile failed: ${reason}`);
      err("falling back to ArrayBuffer instantiation");
    }
  }
  return instantiateArrayBuffer(binaryFile, imports);
}

function getWasmImports() {
  assignWasmImports();
  // prepare imports
  var imports = {
    "env": wasmImports,
    "wasi_snapshot_preview1": wasmImports
  };
  return imports;
}

// Create the wasm instance.
// Receives the wasm imports, returns the exports.
async function createWasm() {
  // Load the wasm module and create an instance of using native support in the JS engine.
  // handle a generated wasm instance, receiving its exports and
  // performing other necessary setup
  function receiveInstance(instance) {
    wasmExports = instance.exports;
    registerTLSInit(wasmExports["_emscripten_tls_init"]);
    assignWasmExports(wasmExports);
    return wasmExports;
  }
  var info = getWasmImports();
  // User shell pages can write their own Module.instantiateWasm = function(imports, successCallback) callback
  // to manually instantiate the Wasm module themselves. This allows pages to
  // run the instantiation parallel to any other async startup actions they are
  // performing.
  // Also pthreads and wasm workers initialize the wasm instance through this
  // path.
  var instantiateWasm = Module["instantiateWasm"];
  if (instantiateWasm) {
    return new Promise(resolve => {
      instantiateWasm(info, (inst, mod) => {
        wasmModule = mod;
        resolve(receiveInstance(inst));
      });
    });
  }
  if ((ENVIRONMENT_IS_PTHREAD)) {
    // Instantiate from the module that was received via postMessage from
    // the main thread. We can just use sync instantiation in the worker.
    var instance = new WebAssembly.Instance(wasmModule, getWasmImports());
    return receiveInstance(instance);
  }
  wasmBinaryFile ??= findWasmBinary();
  var result = await instantiateAsync(wasmBinary, wasmBinaryFile, info);
  wasmModule = result.module;
  return receiveInstance(result.instance);
}

// end include: preamble.js
// Begin JS library code
const CMD_CALL_HANDLER = 9;

const CMD_CHECK_MAILBOX = 4;

const CMD_LOAD = 1;

const CMD_LOADED = 3;

const CMD_RUN = 2;

const CMD_UNCAUGHT_EXN = 8;

class ExitStatus {
  name="ExitStatus";
  constructor(status) {
    this.message = `Program terminated with exit(${status})`;
    this.status = status;
  }
}

/** @type {!Int8Array} */ var HEAP8;

const CMD_CLEANUP_THREAD = 6;

const CMD_SPAWN_THREAD = 5;

/** @type {!Int32Array} */ var HEAP32;

var handleException = e => {
  // Certain exception types we do not treat as errors since they are used for
  // internal control flow.
  // 1. ExitStatus, which is thrown by exit()
  // 2. "unwind", which is thrown by emscripten_unwind_to_js_event_loop() and others
  //    that wish to return to JS event loop.
  if (e instanceof ExitStatus || e == "unwind") {
    return EXITSTATUS;
  }
  quit_(1, e);
};

var runtimeKeepaliveCounter = 0;

var keepRuntimeAlive = () => noExitRuntime || runtimeKeepaliveCounter > 0;

/** not-@type {!BigInt64Array} */ var HEAP64;

/** @type {!Float64Array} */ var HEAPF64;

var stackAlloc = sz => __emscripten_stack_alloc(sz);

var serializeProxiedArgs = callArgs => {
  var bufSize = 8 * callArgs.length * 2;
  var args = stackAlloc(bufSize);
  var b = ((args) >> 3);
  for (var arg of callArgs) {
    if (typeof arg === "bigint") {
      // The prefix is non-zero to indicate a bigint.
      (growMemViews(), HEAP64)[b++] = 1n;
      (growMemViews(), HEAP64)[b++] = arg;
    } else {
      // The prefix is zero to indicate a JS Number.
      (growMemViews(), HEAP64)[b++] = 0n;
      (growMemViews(), HEAPF64)[b++] = arg;
    }
  }
  return [ args, bufSize ];
};

var stackRestore = val => __emscripten_stack_restore(val);

var stackSave = () => _emscripten_stack_get_current();

var withStackSave = f => {
  var stack = stackSave();
  var ret = f();
  stackRestore(stack);
  return ret;
};

/** @type{function(number, (number|boolean), ...number)} */ var proxyToMainThread = (funcIndex, emAsmAddr, proxyMode, ...callArgs) => withStackSave(() => {
  var [bufPtr, bufSize] = serializeProxiedArgs(callArgs);
  return __emscripten_run_js_on_main_thread(funcIndex, emAsmAddr, bufSize, bufPtr, proxyMode);
});

function exitOnMainThread(returnCode) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(0, 0, 0, returnCode);
  _exit(returnCode);
}

function _proc_exit(code) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(1, 0, 1, code);
  EXITSTATUS = code;
  if (!keepRuntimeAlive()) {
    PThread.terminateAllThreads();
    ABORT = true;
  }
  quit_(code, new ExitStatus(code));
}

/** @param {boolean|number=} implicit */ var exitJS = (status, implicit) => {
  EXITSTATUS = status;
  if (ENVIRONMENT_IS_PTHREAD) {
    // implicit exit can never happen on a pthread
    // When running in a pthread we propagate the exit back to the main thread
    // where it can decide if the whole process should be shut down or not.
    // The pthread may have decided not to exit its own runtime, for example
    // because it runs a main loop, but that doesn't affect the main thread.
    exitOnMainThread(status);
    throw "unwind";
  }
  _proc_exit(status);
};

var maybeExit = () => {
  if (!keepRuntimeAlive()) {
    try {
      if (ENVIRONMENT_IS_PTHREAD) {
        // exit the current thread, but only if there is one active.
        // TODO(https://github.com/emscripten-core/emscripten/issues/25076):
        // Unify this check with the runtimeExited check above
        if (_pthread_self()) __emscripten_thread_exit(EXITSTATUS);
        return;
      }
      _exit(EXITSTATUS);
    } catch (e) {
      handleException(e);
    }
  }
};

var callUserCallback = (func, ...args) => {
  if (ABORT) {
    return;
  }
  try {
    return func(...args);
  } catch (e) {
    handleException(e);
  } finally {
    maybeExit();
  }
};

var waitAsyncPolyfilled = !Atomics.waitAsync;

var __emscripten_thread_mailbox_await = pthread_ptr => {
  if (!waitAsyncPolyfilled) {
    // Wait on the pthread's initial self-pointer field because it is easy and
    // safe to access from sending threads that need to notify the waiting
    // thread.
    // Note: Under wasm64 only the low 32-bit of the pthread_ptr are
    // read/compared here, but we don't actually care about the exact values
    // here as long as they match.
    var wait = Atomics.waitAsync((growMemViews(), HEAP32), ((pthread_ptr) >> 2), pthread_ptr);
    wait.value.then(checkMailbox);
    var waitingAsync = pthread_ptr + 144;
    Atomics.store((growMemViews(), HEAP32), ((waitingAsync) >> 2), 1);
  }
};

var checkMailbox = () => {
  // checkMailbox can be called after the pthread has shut down. See
  // Pthread.terminateRuntime().
  // In this case we return silently without re-registering using waitAsync.
  // Perhaps there is a more universal way we can detect runtime has exited.
  // TODO(https://github.com/emscripten-core/emscripten/issues/25076)
  var pthread_ptr = _pthread_self();
  if (!pthread_ptr) return;
  callUserCallback(() => {
    // If we are using Atomics.waitAsync as our notification mechanism, wait
    // for a notification before processing the mailbox to avoid missing any
    // work that could otherwise arrive after we've finished processing the
    // mailbox and before we're ready for the next notification.
    __emscripten_thread_mailbox_await(pthread_ptr);
    __emscripten_check_mailbox();
  });
};

var cleanupThread = pthread_ptr => {
  var worker = PThread.pthreads[pthread_ptr];
  PThread.returnWorkerToPool(worker);
};

const EAGAIN = 6;

var spawnThread = threadParams => {
  var worker = PThread.getNewWorker();
  if (!worker) {
    // No available workers in the PThread pool.
    return EAGAIN;
  }
  // Add to pthreads map
  PThread.pthreads[threadParams.pthread_ptr] = worker;
  worker.pthread_ptr = threadParams.pthread_ptr;
  var msg = {
    cmd: CMD_RUN,
    start_routine: threadParams.startRoutine,
    arg: threadParams.arg,
    pthread_ptr: threadParams.pthread_ptr
  };
  // Ask the worker to start executing its pthread entry point function.
  worker.postMessage(msg, threadParams.transferList);
  return 0;
};

var terminateWorker = worker => {
  worker.terminate();
  // terminate() can be asynchronous, so in theory the worker can continue
  // to run for some amount of time after termination.  However from our POV
  // the worker is now dead and we don't want to hear from it again, so we stub
  // out its message handler here.  This avoids having to check in each of
  // the onmessage handlers if the message was coming from a valid worker.
  worker.onmessage = e => {};
};

var wasmMemory;

var PThread = {
  unusedWorkers: [],
  tlsInitFunctions: [],
  pthreads: {},
  init() {
    if ((!(ENVIRONMENT_IS_PTHREAD))) {
      PThread.initMainThread();
    }
  },
  initMainThread() {},
  terminateAllThreads: () => {
    // Attempt to kill all workers.  Sadly (at least on the web) there is no
    // way to terminate a worker synchronously, or to be notified when a
    // worker is actually terminated.  This means there is some risk that
    // pthreads will continue to be executing after `worker.terminate` has
    // returned.  For this reason, we don't call `returnWorkerToPool` here or
    // free the underlying pthread data structures.
    for (var worker of Object.values(PThread.pthreads)) {
      terminateWorker(worker);
    }
    for (var worker of PThread.unusedWorkers) {
      terminateWorker(worker);
    }
    PThread.unusedWorkers = [];
    PThread.pthreads = {};
  },
  clearMailboxAwait: pthread_ptr => {
    if (!waitAsyncPolyfilled) {
      Atomics.notify((growMemViews(), HEAP32), ((pthread_ptr) >> 2));
    }
  },
  terminateRuntime: () => {
    PThread.terminateAllThreads();
    var pthread_ptr = _pthread_self();
    ___set_thread_state(0, 0, 0, 1);
    PThread.clearMailboxAwait(pthread_ptr);
  },
  returnWorkerToPool: worker => {
    // We don't want to run main thread queued calls here, since we are doing
    // some operations that leave the worker queue in an invalid state until
    // we are completely done (it would be bad if free() ends up calling a
    // queued pthread_create which looks at the global data structures we are
    // modifying). To achieve that, defer the free() until the very end, when
    // we are all done.
    var pthread_ptr = worker.pthread_ptr;
    delete PThread.pthreads[pthread_ptr];
    // Note: worker is intentionally not terminated so the pool can
    // dynamically grow.
    PThread.unusedWorkers.push(worker);
    // Not a running Worker anymore
    // Detach the worker from the pthread object, and return it to the
    // worker pool as an unused worker.
    worker.pthread_ptr = 0;
    // Clear any pending waitAsync waiter armed on this thread's struct
    // BEFORE freeing the memory so that memory recycled by malloc in another
    // thread will not have a window where a stale async waiter is still active.
    PThread.clearMailboxAwait(pthread_ptr);
    // Finally, free the underlying (and now-unused) pthread structure in
    // linear memory.
    __emscripten_thread_free_data(pthread_ptr);
  },
  threadInitTLS() {
    // Call thread init functions (these are the _emscripten_tls_init for each
    // module loaded.
    PThread.tlsInitFunctions.forEach(f => f());
  },
  loadWasmModuleToWorker: worker => new Promise(onFinishedLoading => {
    worker.onmessage = ({data: d}) => {
      var cmd = d.cmd;
      // If this message is intended to a recipient that is not the main
      // thread, forward it to the target thread. This is currently only
      // used by `CMD_CHECK_MAILBOX`.
      if (d.targetThread && d.targetThread != _pthread_self()) {
        var targetWorker = PThread.pthreads[d.targetThread];
        targetWorker?.postMessage(d);
        return;
      }
      if (d === "setimmediate" || d === "_si") {
        // Worker wants to postMessage() to itself to implement setImmediate()
        // emulation.
        worker.postMessage(d);
        return;
      }
      switch (cmd) {
       case CMD_CHECK_MAILBOX:
        checkMailbox();
        break;

       case CMD_SPAWN_THREAD:
        spawnThread(d);
        break;

       case CMD_CLEANUP_THREAD:
        // cleanupThread needs to be run via callUserCallback since it calls
        // back into user code to free thread data. Without this it's possible
        // the unwind or ExitStatus exception could escape here.
        callUserCallback(() => cleanupThread(d.thread));
        break;

       case CMD_LOADED:
        if (ENVIRONMENT_IS_NODE && !worker.strongref) {
          // Once worker is loaded & idle, mark it as weakly referenced,
          // so that mere existence of a Worker in the pool does not prevent
          // Node.js from exiting the app.
          worker.unref();
        }
        onFinishedLoading(worker);
        break;

       case CMD_UNCAUGHT_EXN:
        // Message handler for Node.js specific out-of-order behavior:
        // https://github.com/nodejs/node/issues/59617
        // A pthread sent an uncaught exception event. Re-raise it on the main thread.
        worker.onerror(d.error);
        break;

       case CMD_CALL_HANDLER:
        Module[d.handler](...d.args);
        break;

       default:
        // The received message looks like something that should be handled by this message
        // handler, (since there is a e.data.cmd field present), but is not one of the
        // recognized commands:
        if (cmd) err(`worker sent an unknown command ${cmd}`);
      }
    };
    worker.onerror = e => {
      var message = "worker sent an error!";
      err(`${message} ${e.filename}:${e.lineno}: ${e.message}`);
      throw e;
    };
    if (ENVIRONMENT_IS_NODE) {
      worker.on("message", data => worker.onmessage({
        data
      }));
      worker.on("error", e => worker.onerror(e));
    }
    // When running on a pthread, none of the incoming parameters on the module
    // object are present. Proxy known handlers back to the main thread if specified.
    var handlers = [];
    var knownHandlers = [ "print", "printErr" ];
    for (var handler of knownHandlers) {
      if (Module.propertyIsEnumerable(handler)) {
        handlers.push(handler);
      }
    }
    // Ask the new worker to load up the Emscripten-compiled page. This is a heavy operation.
    worker.postMessage({
      cmd: CMD_LOAD,
      handlers,
      wasmMemory,
      wasmModule
    });
  }),
  allocateUnusedWorker() {
    var worker;
    // If we're using module output, use bundler-friendly pattern.
    // We need to generate the URL with import.meta.url as the base URL of the JS file
    // instead of just using new URL(import.meta.url) because bundlers only recognize
    // the first case in their bundling step. The latter ends up producing an invalid
    // URL to import from the server (e.g., for webpack the file:// path).
    // See https://github.com/webpack/webpack/issues/12638
    worker = new Worker(new URL("manganese.mjs", import.meta.url), {
      "type": "module",
      // This is the way that we signal to the node worker that it is hosting
      // a pthread.
      "workerData": "em-pthread",
      // This is the way that we signal to the Web Worker that it is hosting
      // a pthread.
      "name": "em-pthread"
    });
    PThread.unusedWorkers.push(worker);
    return worker;
  },
  getNewWorker() {
    if (PThread.unusedWorkers.length == 0) {
      // PTHREAD_POOL_SIZE_STRICT should show a warning and, if set to level `2`, return from the function.
      var newWorker = PThread.allocateUnusedWorker();
      PThread.loadWasmModuleToWorker(newWorker);
    }
    return PThread.unusedWorkers.pop();
  }
};

var callRuntimeCallbacks = callbacks => {
  while (callbacks.length > 0) {
    // Pass the module as the first argument.
    callbacks.shift()(Module);
  }
};

/** @type {!Uint32Array} */ var HEAPU32;

function establishStackSpace(pthread_ptr) {
  var stackHigh = (growMemViews(), HEAPU32)[(((pthread_ptr) + (48)) >> 2)];
  var stackSize = (growMemViews(), HEAPU32)[(((pthread_ptr) + (52)) >> 2)];
  var stackLow = stackHigh - stackSize;
  // Set stack limits used by `emscripten/stack.h` function.  These limits are
  // cached in wasm-side globals to make checks as fast as possible.
  _emscripten_stack_set_limits(stackHigh, stackLow);
  // Call inside wasm module to set up the stack frame for this pthread in wasm module scope
  stackRestore(stackHigh);
}

var wasmTableMirror = [];

var getWasmTableEntry = funcPtr => {
  var func = wasmTableMirror[funcPtr];
  if (!func) {
    /** @suppress {checkTypes} */ wasmTableMirror[funcPtr] = func = wasmTable.get(funcPtr);
  }
  return func;
};

var invokeEntryPoint = (ptr, arg) => {
  // An old thread on this worker may have been canceled without returning the
  // `runtimeKeepaliveCounter` to zero. Reset it now so the new thread won't
  // be affected.
  runtimeKeepaliveCounter = 0;
  // Same for noExitRuntime.  The default for pthreads should always be false
  // otherwise pthreads would never complete and attempts to pthread_join to
  // them would block forever.
  // pthreads can still choose to set `noExitRuntime` explicitly, or
  // call emscripten_unwind_to_js_event_loop to extend their lifetime beyond
  // their main function.  See comment in src/runtime_pthread.js for more.
  noExitRuntime = 0;
  // pthread entry points are always of signature 'void *ThreadMain(void *arg)'
  // Native codebases sometimes spawn threads with other thread entry point
  // signatures, such as void ThreadMain(void *arg), void *ThreadMain(), or
  // void ThreadMain().  That is not acceptable per C/C++ specification, but
  // x86 compiler ABI extensions enable that to work. If you find the
  // following line to crash, either change the signature to "proper" void
  // *ThreadMain(void *arg) form, or try linking with the Emscripten linker
  // flag -sEMULATE_FUNCTION_POINTER_CASTS to add in emulation for this x86
  // ABI extension.
  var result = getWasmTableEntry(ptr)(arg);
  function finish(result) {
    // In MINIMAL_RUNTIME the noExitRuntime concept does not apply to
    // pthreads. To exit a pthread with live runtime, use the function
    // emscripten_unwind_to_js_event_loop() in the pthread body.
    if (keepRuntimeAlive()) {
      EXITSTATUS = result;
      return;
    }
    __emscripten_thread_exit(result);
  }
  finish(result);
};

var noExitRuntime = true;

var registerTLSInit = tlsInitFunc => PThread.tlsInitFunctions.push(tlsInitFunc);

function _EGL_GetProcAddress(...args) {
  abort("missing function: EGL_GetProcAddress");
}

_EGL_GetProcAddress.stub = true;

function _TfLiteIntArrayCreate(...args) {
  abort("missing function: TfLiteIntArrayCreate");
}

_TfLiteIntArrayCreate.stub = true;

function _TfLiteTensorDataFree(...args) {
  abort("missing function: TfLiteTensorDataFree");
}

_TfLiteTensorDataFree.stub = true;

function __ZN10iamf_tools3api18IamfDecoderFactory21CreateFromDescriptorsERKNS1_8SettingsEPKhm(...args) {
  abort("missing function: _ZN10iamf_tools3api18IamfDecoderFactory21CreateFromDescriptorsERKNS1_8SettingsEPKhm");
}

__ZN10iamf_tools3api18IamfDecoderFactory21CreateFromDescriptorsERKNS1_8SettingsEPKhm.stub = true;

function __ZN15partition_alloc8internal4base5debug17CollectStackTraceEPPKvm(...args) {
  abort("missing function: _ZN15partition_alloc8internal4base5debug17CollectStackTraceEPPKvm");
}

__ZN15partition_alloc8internal4base5debug17CollectStackTraceEPPKvm.stub = true;

function __ZN21SkFontConfigInterface9RefGlobalEv(...args) {
  abort("missing function: _ZN21SkFontConfigInterface9RefGlobalEv");
}

__ZN21SkFontConfigInterface9RefGlobalEv.stub = true;

function __ZN4base16MessagePumpEpoll17FdWatchController26StopWatchingFileDescriptorEv(...args) {
  abort("missing function: _ZN4base16MessagePumpEpoll17FdWatchController26StopWatchingFileDescriptorEv");
}

__ZN4base16MessagePumpEpoll17FdWatchController26StopWatchingFileDescriptorEv.stub = true;

function __ZN4base16MessagePumpEpoll17FdWatchControllerC1ERKNS_8LocationE(...args) {
  abort("missing function: _ZN4base16MessagePumpEpoll17FdWatchControllerC1ERKNS_8LocationE");
}

__ZN4base16MessagePumpEpoll17FdWatchControllerC1ERKNS_8LocationE.stub = true;

function __ZN4base16MessagePumpEpoll17FdWatchControllerD1Ev(...args) {
  abort("missing function: _ZN4base16MessagePumpEpoll17FdWatchControllerD1Ev");
}

__ZN4base16MessagePumpEpoll17FdWatchControllerD1Ev.stub = true;

function __ZN4base16MessagePumpEpoll19WatchFileDescriptorEibiPNS0_17FdWatchControllerEPNS_27WatchableIOMessagePumpPosix9FdWatcherE(...args) {
  abort("missing function: _ZN4base16MessagePumpEpoll19WatchFileDescriptorEibiPNS0_17FdWatchControllerEPNS_27WatchableIOMessagePumpPosix9FdWatcherE");
}

__ZN4base16MessagePumpEpoll19WatchFileDescriptorEibiPNS0_17FdWatchControllerEPNS_27WatchableIOMessagePumpPosix9FdWatcherE.stub = true;

function __ZN4base16MessagePumpEpollC1Ev(...args) {
  abort("missing function: _ZN4base16MessagePumpEpollC1Ev");
}

__ZN4base16MessagePumpEpollC1Ev.stub = true;

function __ZN4base5debug14ReadElfBuildIdEPKvbPc(...args) {
  abort("missing function: _ZN4base5debug14ReadElfBuildIdEPKvbPc");
}

__ZN4base5debug14ReadElfBuildIdEPKvbPc.stub = true;

function __ZN4base5debug19GetRelocationOffsetEPKv(...args) {
  abort("missing function: _ZN4base5debug19GetRelocationOffsetEPKv");
}

__ZN4base5debug19GetRelocationOffsetEPKv.stub = true;

function __ZN4base5debug20GetElfProgramHeadersEPKv(...args) {
  abort("missing function: _ZN4base5debug20GetElfProgramHeadersEPKv");
}

__ZN4base5debug20GetElfProgramHeadersEPKv.stub = true;

function __ZN4quic21QuicErrorCodeToStringENS_13QuicErrorCodeE(...args) {
  abort("missing function: _ZN4quic21QuicErrorCodeToStringENS_13QuicErrorCodeE");
}

__ZN4quic21QuicErrorCodeToStringENS_13QuicErrorCodeE.stub = true;

function __ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationi(...args) {
  abort("missing function: _ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationi");
}

__ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationi.stub = true;

function __ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationii(...args) {
  abort("missing function: _ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationii");
}

__ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationii.stub = true;

function __ZN6tflite17MutableOpResolver9AddCustomEPKcPK18TfLiteRegistrationi(...args) {
  abort("missing function: _ZN6tflite17MutableOpResolver9AddCustomEPKcPK18TfLiteRegistrationi");
}

__ZN6tflite17MutableOpResolver9AddCustomEPKcPK18TfLiteRegistrationi.stub = true;

function __ZN6tflite26MaybeCreateXNNPACKDelegateEP13TfLiteContextNS_17XNNPackQS8OptionsE(...args) {
  abort("missing function: _ZN6tflite26MaybeCreateXNNPACKDelegateEP13TfLiteContextNS_17XNNPackQS8OptionsE");
}

__ZN6tflite26MaybeCreateXNNPACKDelegateEP13TfLiteContextNS_17XNNPackQS8OptionsE.stub = true;

function __ZN6tflite3ops7builtin11Register_IFEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin11Register_IFEv");
}

__ZN6tflite3ops7builtin11Register_IFEv.stub = true;

function __ZN6tflite3ops7builtin12Register_ABSEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_ABSEv");
}

__ZN6tflite3ops7builtin12Register_ABSEv.stub = true;

function __ZN6tflite3ops7builtin12Register_ADDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_ADDEv");
}

__ZN6tflite3ops7builtin12Register_ADDEv.stub = true;

function __ZN6tflite3ops7builtin12Register_COSEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_COSEv");
}

__ZN6tflite3ops7builtin12Register_COSEv.stub = true;

function __ZN6tflite3ops7builtin12Register_DIVEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_DIVEv");
}

__ZN6tflite3ops7builtin12Register_DIVEv.stub = true;

function __ZN6tflite3ops7builtin12Register_ELUEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_ELUEv");
}

__ZN6tflite3ops7builtin12Register_ELUEv.stub = true;

function __ZN6tflite3ops7builtin12Register_EXPEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_EXPEv");
}

__ZN6tflite3ops7builtin12Register_EXPEv.stub = true;

function __ZN6tflite3ops7builtin12Register_LOGEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_LOGEv");
}

__ZN6tflite3ops7builtin12Register_LOGEv.stub = true;

function __ZN6tflite3ops7builtin12Register_MULEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_MULEv");
}

__ZN6tflite3ops7builtin12Register_MULEv.stub = true;

function __ZN6tflite3ops7builtin12Register_NEGEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_NEGEv");
}

__ZN6tflite3ops7builtin12Register_NEGEv.stub = true;

function __ZN6tflite3ops7builtin12Register_PADEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_PADEv");
}

__ZN6tflite3ops7builtin12Register_PADEv.stub = true;

function __ZN6tflite3ops7builtin12Register_POWEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_POWEv");
}

__ZN6tflite3ops7builtin12Register_POWEv.stub = true;

function __ZN6tflite3ops7builtin12Register_RNNEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_RNNEv");
}

__ZN6tflite3ops7builtin12Register_RNNEv.stub = true;

function __ZN6tflite3ops7builtin12Register_SINEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_SINEv");
}

__ZN6tflite3ops7builtin12Register_SINEv.stub = true;

function __ZN6tflite3ops7builtin12Register_SUBEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_SUBEv");
}

__ZN6tflite3ops7builtin12Register_SUBEv.stub = true;

function __ZN6tflite3ops7builtin12Register_SUMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin12Register_SUMEv");
}

__ZN6tflite3ops7builtin12Register_SUMEv.stub = true;

function __ZN6tflite3ops7builtin13Register_CASTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_CASTEv");
}

__ZN6tflite3ops7builtin13Register_CASTEv.stub = true;

function __ZN6tflite3ops7builtin13Register_CEILEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_CEILEv");
}

__ZN6tflite3ops7builtin13Register_CEILEv.stub = true;

function __ZN6tflite3ops7builtin13Register_FILLEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_FILLEv");
}

__ZN6tflite3ops7builtin13Register_FILLEv.stub = true;

function __ZN6tflite3ops7builtin13Register_GELUEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_GELUEv");
}

__ZN6tflite3ops7builtin13Register_GELUEv.stub = true;

function __ZN6tflite3ops7builtin13Register_LESSEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_LESSEv");
}

__ZN6tflite3ops7builtin13Register_LESSEv.stub = true;

function __ZN6tflite3ops7builtin13Register_LSTMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_LSTMEv");
}

__ZN6tflite3ops7builtin13Register_LSTMEv.stub = true;

function __ZN6tflite3ops7builtin13Register_MEANEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_MEANEv");
}

__ZN6tflite3ops7builtin13Register_MEANEv.stub = true;

function __ZN6tflite3ops7builtin13Register_PACKEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_PACKEv");
}

__ZN6tflite3ops7builtin13Register_PACKEv.stub = true;

function __ZN6tflite3ops7builtin13Register_RANKEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_RANKEv");
}

__ZN6tflite3ops7builtin13Register_RANKEv.stub = true;

function __ZN6tflite3ops7builtin13Register_RELUEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_RELUEv");
}

__ZN6tflite3ops7builtin13Register_RELUEv.stub = true;

function __ZN6tflite3ops7builtin13Register_SQRTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_SQRTEv");
}

__ZN6tflite3ops7builtin13Register_SQRTEv.stub = true;

function __ZN6tflite3ops7builtin13Register_SVDFEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_SVDFEv");
}

__ZN6tflite3ops7builtin13Register_SVDFEv.stub = true;

function __ZN6tflite3ops7builtin13Register_TANHEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_TANHEv");
}

__ZN6tflite3ops7builtin13Register_TANHEv.stub = true;

function __ZN6tflite3ops7builtin13Register_TILEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin13Register_TILEEv");
}

__ZN6tflite3ops7builtin13Register_TILEEv.stub = true;

function __ZN6tflite3ops7builtin14Register_ADD_NEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_ADD_NEv");
}

__ZN6tflite3ops7builtin14Register_ADD_NEv.stub = true;

function __ZN6tflite3ops7builtin14Register_EQUALEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_EQUALEv");
}

__ZN6tflite3ops7builtin14Register_EQUALEv.stub = true;

function __ZN6tflite3ops7builtin14Register_FLOOREv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_FLOOREv");
}

__ZN6tflite3ops7builtin14Register_FLOOREv.stub = true;

function __ZN6tflite3ops7builtin14Register_PADV2Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_PADV2Ev");
}

__ZN6tflite3ops7builtin14Register_PADV2Ev.stub = true;

function __ZN6tflite3ops7builtin14Register_PRELUEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_PRELUEv");
}

__ZN6tflite3ops7builtin14Register_PRELUEv.stub = true;

function __ZN6tflite3ops7builtin14Register_RANGEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_RANGEEv");
}

__ZN6tflite3ops7builtin14Register_RANGEEv.stub = true;

function __ZN6tflite3ops7builtin14Register_RELU6Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_RELU6Ev");
}

__ZN6tflite3ops7builtin14Register_RELU6Ev.stub = true;

function __ZN6tflite3ops7builtin14Register_ROUNDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_ROUNDEv");
}

__ZN6tflite3ops7builtin14Register_ROUNDEv.stub = true;

function __ZN6tflite3ops7builtin14Register_RSQRTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_RSQRTEv");
}

__ZN6tflite3ops7builtin14Register_RSQRTEv.stub = true;

function __ZN6tflite3ops7builtin14Register_SHAPEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_SHAPEEv");
}

__ZN6tflite3ops7builtin14Register_SHAPEEv.stub = true;

function __ZN6tflite3ops7builtin14Register_SLICEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_SLICEEv");
}

__ZN6tflite3ops7builtin14Register_SLICEEv.stub = true;

function __ZN6tflite3ops7builtin14Register_SPLITEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_SPLITEv");
}

__ZN6tflite3ops7builtin14Register_SPLITEv.stub = true;

function __ZN6tflite3ops7builtin14Register_WHEREEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_WHEREEv");
}

__ZN6tflite3ops7builtin14Register_WHEREEv.stub = true;

function __ZN6tflite3ops7builtin14Register_WHILEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin14Register_WHILEEv");
}

__ZN6tflite3ops7builtin14Register_WHILEEv.stub = true;

function __ZN6tflite3ops7builtin15Register_CUMSUMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin15Register_CUMSUMEv");
}

__ZN6tflite3ops7builtin15Register_CUMSUMEv.stub = true;

function __ZN6tflite3ops7builtin15Register_GATHEREv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin15Register_GATHEREv");
}

__ZN6tflite3ops7builtin15Register_GATHEREv.stub = true;

function __ZN6tflite3ops7builtin15Register_SELECTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin15Register_SELECTEv");
}

__ZN6tflite3ops7builtin15Register_SELECTEv.stub = true;

function __ZN6tflite3ops7builtin15Register_SQUAREEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin15Register_SQUAREEv");
}

__ZN6tflite3ops7builtin15Register_SQUAREEv.stub = true;

function __ZN6tflite3ops7builtin15Register_UNIQUEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin15Register_UNIQUEEv");
}

__ZN6tflite3ops7builtin15Register_UNIQUEEv.stub = true;

function __ZN6tflite3ops7builtin15Register_UNPACKEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin15Register_UNPACKEv");
}

__ZN6tflite3ops7builtin15Register_UNPACKEv.stub = true;

function __ZN6tflite3ops7builtin16Register_ARG_MAXEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_ARG_MAXEv");
}

__ZN6tflite3ops7builtin16Register_ARG_MAXEv.stub = true;

function __ZN6tflite3ops7builtin16Register_ARG_MINEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_ARG_MINEv");
}

__ZN6tflite3ops7builtin16Register_ARG_MINEv.stub = true;

function __ZN6tflite3ops7builtin16Register_CONV_2DEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_CONV_2DEv");
}

__ZN6tflite3ops7builtin16Register_CONV_2DEv.stub = true;

function __ZN6tflite3ops7builtin16Register_DENSIFYEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_DENSIFYEv");
}

__ZN6tflite3ops7builtin16Register_DENSIFYEv.stub = true;

function __ZN6tflite3ops7builtin16Register_GREATEREv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_GREATEREv");
}

__ZN6tflite3ops7builtin16Register_GREATEREv.stub = true;

function __ZN6tflite3ops7builtin16Register_MAXIMUMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_MAXIMUMEv");
}

__ZN6tflite3ops7builtin16Register_MAXIMUMEv.stub = true;

function __ZN6tflite3ops7builtin16Register_MINIMUMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_MINIMUMEv");
}

__ZN6tflite3ops7builtin16Register_MINIMUMEv.stub = true;

function __ZN6tflite3ops7builtin16Register_ONE_HOTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_ONE_HOTEv");
}

__ZN6tflite3ops7builtin16Register_ONE_HOTEv.stub = true;

function __ZN6tflite3ops7builtin16Register_RESHAPEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_RESHAPEEv");
}

__ZN6tflite3ops7builtin16Register_RESHAPEEv.stub = true;

function __ZN6tflite3ops7builtin16Register_SOFTMAXEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_SOFTMAXEv");
}

__ZN6tflite3ops7builtin16Register_SOFTMAXEv.stub = true;

function __ZN6tflite3ops7builtin16Register_SPLIT_VEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_SPLIT_VEv");
}

__ZN6tflite3ops7builtin16Register_SPLIT_VEv.stub = true;

function __ZN6tflite3ops7builtin16Register_SQUEEZEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_SQUEEZEEv");
}

__ZN6tflite3ops7builtin16Register_SQUEEZEEv.stub = true;

function __ZN6tflite3ops7builtin16Register_TOPK_V2Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin16Register_TOPK_V2Ev");
}

__ZN6tflite3ops7builtin16Register_TOPK_V2Ev.stub = true;

function __ZN6tflite3ops7builtin17Register_LOGISTICEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin17Register_LOGISTICEv");
}

__ZN6tflite3ops7builtin17Register_LOGISTICEv.stub = true;

function __ZN6tflite3ops7builtin17Register_QUANTIZEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin17Register_QUANTIZEEv");
}

__ZN6tflite3ops7builtin17Register_QUANTIZEEv.stub = true;

function __ZN6tflite3ops7builtin18Register_CALL_ONCEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_CALL_ONCEEv");
}

__ZN6tflite3ops7builtin18Register_CALL_ONCEEv.stub = true;

function __ZN6tflite3ops7builtin18Register_FLOOR_DIVEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_FLOOR_DIVEv");
}

__ZN6tflite3ops7builtin18Register_FLOOR_DIVEv.stub = true;

function __ZN6tflite3ops7builtin18Register_FLOOR_MODEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_FLOOR_MODEv");
}

__ZN6tflite3ops7builtin18Register_FLOOR_MODEv.stub = true;

function __ZN6tflite3ops7builtin18Register_GATHER_NDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_GATHER_NDEv");
}

__ZN6tflite3ops7builtin18Register_GATHER_NDEv.stub = true;

function __ZN6tflite3ops7builtin18Register_NOT_EQUALEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_NOT_EQUALEv");
}

__ZN6tflite3ops7builtin18Register_NOT_EQUALEv.stub = true;

function __ZN6tflite3ops7builtin18Register_SELECT_V2Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_SELECT_V2Ev");
}

__ZN6tflite3ops7builtin18Register_SELECT_V2Ev.stub = true;

function __ZN6tflite3ops7builtin18Register_SKIP_GRAMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_SKIP_GRAMEv");
}

__ZN6tflite3ops7builtin18Register_SKIP_GRAMEv.stub = true;

function __ZN6tflite3ops7builtin18Register_TRANSPOSEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin18Register_TRANSPOSEEv");
}

__ZN6tflite3ops7builtin18Register_TRANSPOSEEv.stub = true;

function __ZN6tflite3ops7builtin19Register_DEQUANTIZEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_DEQUANTIZEEv");
}

__ZN6tflite3ops7builtin19Register_DEQUANTIZEEv.stub = true;

function __ZN6tflite3ops7builtin19Register_FAKE_QUANTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_FAKE_QUANTEv");
}

__ZN6tflite3ops7builtin19Register_FAKE_QUANTEv.stub = true;

function __ZN6tflite3ops7builtin19Register_HARD_SWISHEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_HARD_SWISHEv");
}

__ZN6tflite3ops7builtin19Register_HARD_SWISHEv.stub = true;

function __ZN6tflite3ops7builtin19Register_L2_POOL_2DEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_L2_POOL_2DEv");
}

__ZN6tflite3ops7builtin19Register_L2_POOL_2DEv.stub = true;

function __ZN6tflite3ops7builtin19Register_LEAKY_RELUEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_LEAKY_RELUEv");
}

__ZN6tflite3ops7builtin19Register_LEAKY_RELUEv.stub = true;

function __ZN6tflite3ops7builtin19Register_LESS_EQUALEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_LESS_EQUALEv");
}

__ZN6tflite3ops7builtin19Register_LESS_EQUALEv.stub = true;

function __ZN6tflite3ops7builtin19Register_LOGICAL_OREv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_LOGICAL_OREv");
}

__ZN6tflite3ops7builtin19Register_LOGICAL_OREv.stub = true;

function __ZN6tflite3ops7builtin19Register_MIRROR_PADEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_MIRROR_PADEv");
}

__ZN6tflite3ops7builtin19Register_MIRROR_PADEv.stub = true;

function __ZN6tflite3ops7builtin19Register_REDUCE_ANYEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_REDUCE_ANYEv");
}

__ZN6tflite3ops7builtin19Register_REDUCE_ANYEv.stub = true;

function __ZN6tflite3ops7builtin19Register_REDUCE_MAXEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_REDUCE_MAXEv");
}

__ZN6tflite3ops7builtin19Register_REDUCE_MAXEv.stub = true;

function __ZN6tflite3ops7builtin19Register_REDUCE_MINEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_REDUCE_MINEv");
}

__ZN6tflite3ops7builtin19Register_REDUCE_MINEv.stub = true;

function __ZN6tflite3ops7builtin19Register_REVERSE_V2Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_REVERSE_V2Ev");
}

__ZN6tflite3ops7builtin19Register_REVERSE_V2Ev.stub = true;

function __ZN6tflite3ops7builtin19Register_SCATTER_NDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_SCATTER_NDEv");
}

__ZN6tflite3ops7builtin19Register_SCATTER_NDEv.stub = true;

function __ZN6tflite3ops7builtin19Register_VAR_HANDLEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_VAR_HANDLEEv");
}

__ZN6tflite3ops7builtin19Register_VAR_HANDLEEv.stub = true;

function __ZN6tflite3ops7builtin19Register_ZEROS_LIKEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin19Register_ZEROS_LIKEEv");
}

__ZN6tflite3ops7builtin19Register_ZEROS_LIKEEv.stub = true;

function __ZN6tflite3ops7builtin20Register_EXPAND_DIMSEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_EXPAND_DIMSEv");
}

__ZN6tflite3ops7builtin20Register_EXPAND_DIMSEv.stub = true;

function __ZN6tflite3ops7builtin20Register_LOGICAL_ANDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_LOGICAL_ANDEv");
}

__ZN6tflite3ops7builtin20Register_LOGICAL_ANDEv.stub = true;

function __ZN6tflite3ops7builtin20Register_LOGICAL_NOTEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_LOGICAL_NOTEv");
}

__ZN6tflite3ops7builtin20Register_LOGICAL_NOTEv.stub = true;

function __ZN6tflite3ops7builtin20Register_LOG_SOFTMAXEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_LOG_SOFTMAXEv");
}

__ZN6tflite3ops7builtin20Register_LOG_SOFTMAXEv.stub = true;

function __ZN6tflite3ops7builtin20Register_MATRIX_DIAGEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_MATRIX_DIAGEv");
}

__ZN6tflite3ops7builtin20Register_MATRIX_DIAGEv.stub = true;

function __ZN6tflite3ops7builtin20Register_MAX_POOL_2DEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_MAX_POOL_2DEv");
}

__ZN6tflite3ops7builtin20Register_MAX_POOL_2DEv.stub = true;

function __ZN6tflite3ops7builtin20Register_REDUCE_PRODEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_REDUCE_PRODEv");
}

__ZN6tflite3ops7builtin20Register_REDUCE_PRODEv.stub = true;

function __ZN6tflite3ops7builtin20Register_SEGMENT_SUMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin20Register_SEGMENT_SUMEv");
}

__ZN6tflite3ops7builtin20Register_SEGMENT_SUMEv.stub = true;

function __ZN6tflite3ops7builtin21Register_BATCH_MATMULEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin21Register_BATCH_MATMULEv");
}

__ZN6tflite3ops7builtin21Register_BATCH_MATMULEv.stub = true;

function __ZN6tflite3ops7builtin21Register_BROADCAST_TOEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin21Register_BROADCAST_TOEv");
}

__ZN6tflite3ops7builtin21Register_BROADCAST_TOEv.stub = true;

function __ZN6tflite3ops7builtin21Register_RELU_N1_TO_1Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin21Register_RELU_N1_TO_1Ev");
}

__ZN6tflite3ops7builtin21Register_RELU_N1_TO_1Ev.stub = true;

function __ZN6tflite3ops7builtin22Register_CONCATENATIONEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin22Register_CONCATENATIONEv");
}

__ZN6tflite3ops7builtin22Register_CONCATENATIONEv.stub = true;

function __ZN6tflite3ops7builtin22Register_GREATER_EQUALEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin22Register_GREATER_EQUALEv");
}

__ZN6tflite3ops7builtin22Register_GREATER_EQUALEv.stub = true;

function __ZN6tflite3ops7builtin22Register_READ_VARIABLEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin22Register_READ_VARIABLEEv");
}

__ZN6tflite3ops7builtin22Register_READ_VARIABLEEv.stub = true;

function __ZN6tflite3ops7builtin22Register_STRIDED_SLICEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin22Register_STRIDED_SLICEEv");
}

__ZN6tflite3ops7builtin22Register_STRIDED_SLICEEv.stub = true;

function __ZN6tflite3ops7builtin23Register_DEPTH_TO_SPACEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin23Register_DEPTH_TO_SPACEEv");
}

__ZN6tflite3ops7builtin23Register_DEPTH_TO_SPACEEv.stub = true;

function __ZN6tflite3ops7builtin23Register_LSH_PROJECTIONEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin23Register_LSH_PROJECTIONEv");
}

__ZN6tflite3ops7builtin23Register_LSH_PROJECTIONEv.stub = true;

function __ZN6tflite3ops7builtin23Register_RANDOM_UNIFORMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin23Register_RANDOM_UNIFORMEv");
}

__ZN6tflite3ops7builtin23Register_RANDOM_UNIFORMEv.stub = true;

function __ZN6tflite3ops7builtin23Register_SPACE_TO_DEPTHEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin23Register_SPACE_TO_DEPTHEv");
}

__ZN6tflite3ops7builtin23Register_SPACE_TO_DEPTHEv.stub = true;

function __ZN6tflite3ops7builtin23Register_TRANSPOSE_CONVEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin23Register_TRANSPOSE_CONVEv");
}

__ZN6tflite3ops7builtin23Register_TRANSPOSE_CONVEv.stub = true;

function __ZN6tflite3ops7builtin24Register_ASSIGN_VARIABLEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin24Register_ASSIGN_VARIABLEEv");
}

__ZN6tflite3ops7builtin24Register_ASSIGN_VARIABLEEv.stub = true;

function __ZN6tflite3ops7builtin24Register_AVERAGE_POOL_2DEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin24Register_AVERAGE_POOL_2DEv");
}

__ZN6tflite3ops7builtin24Register_AVERAGE_POOL_2DEv.stub = true;

function __ZN6tflite3ops7builtin24Register_FULLY_CONNECTEDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin24Register_FULLY_CONNECTEDEv");
}

__ZN6tflite3ops7builtin24Register_FULLY_CONNECTEDEv.stub = true;

function __ZN6tflite3ops7builtin24Register_MATRIX_SET_DIAGEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin24Register_MATRIX_SET_DIAGEv");
}

__ZN6tflite3ops7builtin24Register_MATRIX_SET_DIAGEv.stub = true;

function __ZN6tflite3ops7builtin24Register_RESIZE_BILINEAREv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin24Register_RESIZE_BILINEAREv");
}

__ZN6tflite3ops7builtin24Register_RESIZE_BILINEAREv.stub = true;

function __ZN6tflite3ops7builtin24Register_SPARSE_TO_DENSEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin24Register_SPARSE_TO_DENSEEv");
}

__ZN6tflite3ops7builtin24Register_SPARSE_TO_DENSEEv.stub = true;

function __ZN6tflite3ops7builtin25Register_EMBEDDING_LOOKUPEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin25Register_EMBEDDING_LOOKUPEv");
}

__ZN6tflite3ops7builtin25Register_EMBEDDING_LOOKUPEv.stub = true;

function __ZN6tflite3ops7builtin25Register_HASHTABLE_LOOKUPEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin25Register_HASHTABLE_LOOKUPEv");
}

__ZN6tflite3ops7builtin25Register_HASHTABLE_LOOKUPEv.stub = true;

function __ZN6tflite3ops7builtin25Register_L2_NORMALIZATIONEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin25Register_L2_NORMALIZATIONEv");
}

__ZN6tflite3ops7builtin25Register_L2_NORMALIZATIONEv.stub = true;

function __ZN6tflite3ops7builtin25Register_REVERSE_SEQUENCEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin25Register_REVERSE_SEQUENCEEv");
}

__ZN6tflite3ops7builtin25Register_REVERSE_SEQUENCEEv.stub = true;

function __ZN6tflite3ops7builtin26Register_BATCH_TO_SPACE_NDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin26Register_BATCH_TO_SPACE_NDEv");
}

__ZN6tflite3ops7builtin26Register_BATCH_TO_SPACE_NDEv.stub = true;

function __ZN6tflite3ops7builtin26Register_DEPTHWISE_CONV_2DEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin26Register_DEPTHWISE_CONV_2DEv");
}

__ZN6tflite3ops7builtin26Register_DEPTHWISE_CONV_2DEv.stub = true;

function __ZN6tflite3ops7builtin26Register_SPACE_TO_BATCH_NDEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin26Register_SPACE_TO_BATCH_NDEv");
}

__ZN6tflite3ops7builtin26Register_SPACE_TO_BATCH_NDEv.stub = true;

function __ZN6tflite3ops7builtin27Register_SQUARED_DIFFERENCEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin27Register_SQUARED_DIFFERENCEEv");
}

__ZN6tflite3ops7builtin27Register_SQUARED_DIFFERENCEEv.stub = true;

function __ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V4Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V4Ev");
}

__ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V4Ev.stub = true;

function __ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V5Ev(...args) {
  abort("missing function: _ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V5Ev");
}

__ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V5Ev.stub = true;

function __ZN6tflite3ops7builtin31Register_RANDOM_STANDARD_NORMALEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin31Register_RANDOM_STANDARD_NORMALEv");
}

__ZN6tflite3ops7builtin31Register_RANDOM_STANDARD_NORMALEv.stub = true;

function __ZN6tflite3ops7builtin32Register_EMBEDDING_LOOKUP_SPARSEEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin32Register_EMBEDDING_LOOKUP_SPARSEEv");
}

__ZN6tflite3ops7builtin32Register_EMBEDDING_LOOKUP_SPARSEEv.stub = true;

function __ZN6tflite3ops7builtin32Register_RESIZE_NEAREST_NEIGHBOREv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin32Register_RESIZE_NEAREST_NEIGHBOREv");
}

__ZN6tflite3ops7builtin32Register_RESIZE_NEAREST_NEIGHBOREv.stub = true;

function __ZN6tflite3ops7builtin35Register_BIDIRECTIONAL_SEQUENCE_RNNEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin35Register_BIDIRECTIONAL_SEQUENCE_RNNEv");
}

__ZN6tflite3ops7builtin35Register_BIDIRECTIONAL_SEQUENCE_RNNEv.stub = true;

function __ZN6tflite3ops7builtin36Register_BIDIRECTIONAL_SEQUENCE_LSTMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin36Register_BIDIRECTIONAL_SEQUENCE_LSTMEv");
}

__ZN6tflite3ops7builtin36Register_BIDIRECTIONAL_SEQUENCE_LSTMEv.stub = true;

function __ZN6tflite3ops7builtin36Register_UNIDIRECTIONAL_SEQUENCE_RNNEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin36Register_UNIDIRECTIONAL_SEQUENCE_RNNEv");
}

__ZN6tflite3ops7builtin36Register_UNIDIRECTIONAL_SEQUENCE_RNNEv.stub = true;

function __ZN6tflite3ops7builtin37Register_LOCAL_RESPONSE_NORMALIZATIONEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin37Register_LOCAL_RESPONSE_NORMALIZATIONEv");
}

__ZN6tflite3ops7builtin37Register_LOCAL_RESPONSE_NORMALIZATIONEv.stub = true;

function __ZN6tflite3ops7builtin37Register_UNIDIRECTIONAL_SEQUENCE_LSTMEv(...args) {
  abort("missing function: _ZN6tflite3ops7builtin37Register_UNIDIRECTIONAL_SEQUENCE_LSTMEv");
}

__ZN6tflite3ops7builtin37Register_UNIDIRECTIONAL_SEQUENCE_LSTMEv.stub = true;

function __ZN6tflite4task4core11BaseOptionsC1EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite4task4core11BaseOptionsC1EPN6google8protobuf5ArenaE");
}

__ZN6tflite4task4core11BaseOptionsC1EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite4task4core12ExternalFileC1EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite4task4core12ExternalFileC1EPN6google8protobuf5ArenaE");
}

__ZN6tflite4task4core12ExternalFileC1EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite4task4core18FileDescriptorMetaC1EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite4task4core18FileDescriptorMetaC1EPN6google8protobuf5ArenaE");
}

__ZN6tflite4task4core18FileDescriptorMetaC1EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite4task4text12nlclassifier12NLClassifier12ClassifyTextERKNSt3__212basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEE(...args) {
  abort("missing function: _ZN6tflite4task4text12nlclassifier12NLClassifier12ClassifyTextERKNSt3__212basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEE");
}

__ZN6tflite4task4text12nlclassifier12NLClassifier12ClassifyTextERKNSt3__212basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEE.stub = true;

function __ZN6tflite4task4text12nlclassifier12NLClassifier17CreateFromOptionsERKNS1_19NLClassifierOptionsENSt3__210unique_ptrINS_10OpResolverENS7_14default_deleteIS9_EEEE(...args) {
  abort("missing function: _ZN6tflite4task4text12nlclassifier12NLClassifier17CreateFromOptionsERKNS1_19NLClassifierOptionsENSt3__210unique_ptrINS_10OpResolverENS7_14default_deleteIS9_EEEE");
}

__ZN6tflite4task4text12nlclassifier12NLClassifier17CreateFromOptionsERKNS1_19NLClassifierOptionsENSt3__210unique_ptrINS_10OpResolverENS7_14default_deleteIS9_EEEE.stub = true;

function __ZN6tflite4task4text19NLClassifierOptionsC2EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite4task4text19NLClassifierOptionsC2EPN6google8protobuf5ArenaE");
}

__ZN6tflite4task4text19NLClassifierOptionsC2EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite4task4text19NLClassifierOptionsD1Ev(...args) {
  abort("missing function: _ZN6tflite4task4text19NLClassifierOptionsD1Ev");
}

__ZN6tflite4task4text19NLClassifierOptionsD1Ev.stub = true;

function __ZN6tflite5proto11CPUSettingsC1EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite5proto11CPUSettingsC1EPN6google8protobuf5ArenaE");
}

__ZN6tflite5proto11CPUSettingsC1EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite5proto14TFLiteSettingsC1EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite5proto14TFLiteSettingsC1EPN6google8protobuf5ArenaE");
}

__ZN6tflite5proto14TFLiteSettingsC1EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite5proto15ComputeSettingsC1EPN6google8protobuf5ArenaE(...args) {
  abort("missing function: _ZN6tflite5proto15ComputeSettingsC1EPN6google8protobuf5ArenaE");
}

__ZN6tflite5proto15ComputeSettingsC1EPN6google8protobuf5ArenaE.stub = true;

function __ZN6tflite8GetInputEPK13TfLiteContextPK10TfLiteNodei(...args) {
  abort("missing function: _ZN6tflite8GetInputEPK13TfLiteContextPK10TfLiteNodei");
}

__ZN6tflite8GetInputEPK13TfLiteContextPK10TfLiteNodei.stub = true;

function __ZN6tflite9GetOutputEP13TfLiteContextPK10TfLiteNodei(...args) {
  abort("missing function: _ZN6tflite9GetOutputEP13TfLiteContextPK10TfLiteNodei");
}

__ZN6tflite9GetOutputEP13TfLiteContextPK10TfLiteNodei.stub = true;

function __ZN6webrtc10ColorSpaceC1ENS0_9PrimaryIDENS0_10TransferIDENS0_8MatrixIDENS0_7RangeIDE(...args) {
  abort("missing function: _ZN6webrtc10ColorSpaceC1ENS0_9PrimaryIDENS0_10TransferIDENS0_8MatrixIDENS0_7RangeIDE");
}

__ZN6webrtc10ColorSpaceC1ENS0_9PrimaryIDENS0_10TransferIDENS0_8MatrixIDENS0_7RangeIDE.stub = true;

function __ZN6webrtc10ColorSpaceC1EOS0_(...args) {
  abort("missing function: _ZN6webrtc10ColorSpaceC1EOS0_");
}

__ZN6webrtc10ColorSpaceC1EOS0_.stub = true;

function __ZN6webrtc10ColorSpaceC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc10ColorSpaceC1ERKS0_");
}

__ZN6webrtc10ColorSpaceC1ERKS0_.stub = true;

function __ZN6webrtc10I420Buffer12MutableDataUEv(...args) {
  abort("missing function: _ZN6webrtc10I420Buffer12MutableDataUEv");
}

__ZN6webrtc10I420Buffer12MutableDataUEv.stub = true;

function __ZN6webrtc10I420Buffer12MutableDataVEv(...args) {
  abort("missing function: _ZN6webrtc10I420Buffer12MutableDataVEv");
}

__ZN6webrtc10I420Buffer12MutableDataVEv.stub = true;

function __ZN6webrtc10I420Buffer12MutableDataYEv(...args) {
  abort("missing function: _ZN6webrtc10I420Buffer12MutableDataYEv");
}

__ZN6webrtc10I420Buffer12MutableDataYEv.stub = true;

function __ZN6webrtc10I420Buffer6CreateEii(...args) {
  abort("missing function: _ZN6webrtc10I420Buffer6CreateEii");
}

__ZN6webrtc10I420Buffer6CreateEii.stub = true;

function __ZN6webrtc10PacketInfoD1Ev(...args) {
  abort("missing function: _ZN6webrtc10PacketInfoD1Ev");
}

__ZN6webrtc10PacketInfoD1Ev.stub = true;

function __ZN6webrtc10TimeMicrosEv(...args) {
  abort("missing function: _ZN6webrtc10TimeMicrosEv");
}

__ZN6webrtc10TimeMicrosEv.stub = true;

function __ZN6webrtc10TruncateIPERKNS_9IPAddressEi(...args) {
  abort("missing function: _ZN6webrtc10TruncateIPERKNS_9IPAddressEi");
}

__ZN6webrtc10TruncateIPERKNS_9IPAddressEi.stub = true;

function __ZN6webrtc10VideoCodecC1Ev(...args) {
  abort("missing function: _ZN6webrtc10VideoCodecC1Ev");
}

__ZN6webrtc10VideoCodecC1Ev.stub = true;

function __ZN6webrtc10VideoFrame7Builder12set_rotationENS_13VideoRotationE(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder12set_rotationENS_13VideoRotationE");
}

__ZN6webrtc10VideoFrame7Builder12set_rotationENS_13VideoRotationE.stub = true;

function __ZN6webrtc10VideoFrame7Builder15set_color_spaceERKNSt3__28optionalINS_10ColorSpaceEEE(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder15set_color_spaceERKNSt3__28optionalINS_10ColorSpaceEEE");
}

__ZN6webrtc10VideoFrame7Builder15set_color_spaceERKNSt3__28optionalINS_10ColorSpaceEEE.stub = true;

function __ZN6webrtc10VideoFrame7Builder15set_update_rectERKNSt3__28optionalINS0_10UpdateRectEEE(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder15set_update_rectERKNSt3__28optionalINS0_10UpdateRectEEE");
}

__ZN6webrtc10VideoFrame7Builder15set_update_rectERKNSt3__28optionalINS0_10UpdateRectEEE.stub = true;

function __ZN6webrtc10VideoFrame7Builder16set_timestamp_usEx(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder16set_timestamp_usEx");
}

__ZN6webrtc10VideoFrame7Builder16set_timestamp_usEx.stub = true;

function __ZN6webrtc10VideoFrame7Builder17set_rtp_timestampEj(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder17set_rtp_timestampEj");
}

__ZN6webrtc10VideoFrame7Builder17set_rtp_timestampEj.stub = true;

function __ZN6webrtc10VideoFrame7Builder18set_reference_timeERKNSt3__28optionalINS_9TimestampEEE(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder18set_reference_timeERKNSt3__28optionalINS_9TimestampEEE");
}

__ZN6webrtc10VideoFrame7Builder18set_reference_timeERKNSt3__28optionalINS_9TimestampEEE.stub = true;

function __ZN6webrtc10VideoFrame7Builder22set_video_frame_bufferERKNS_13scoped_refptrINS_16VideoFrameBufferEEE(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder22set_video_frame_bufferERKNS_13scoped_refptrINS_16VideoFrameBufferEEE");
}

__ZN6webrtc10VideoFrame7Builder22set_video_frame_bufferERKNS_13scoped_refptrINS_16VideoFrameBufferEEE.stub = true;

function __ZN6webrtc10VideoFrame7Builder26set_presentation_timestampERKNSt3__28optionalINS_9TimestampEEE(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder26set_presentation_timestampERKNSt3__28optionalINS_9TimestampEEE");
}

__ZN6webrtc10VideoFrame7Builder26set_presentation_timestampERKNSt3__28optionalINS_9TimestampEEE.stub = true;

function __ZN6webrtc10VideoFrame7Builder5buildEv(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7Builder5buildEv");
}

__ZN6webrtc10VideoFrame7Builder5buildEv.stub = true;

function __ZN6webrtc10VideoFrame7BuilderC1Ev(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7BuilderC1Ev");
}

__ZN6webrtc10VideoFrame7BuilderC1Ev.stub = true;

function __ZN6webrtc10VideoFrame7BuilderD1Ev(...args) {
  abort("missing function: _ZN6webrtc10VideoFrame7BuilderD1Ev");
}

__ZN6webrtc10VideoFrame7BuilderD1Ev.stub = true;

function __ZN6webrtc10VideoFrameD1Ev(...args) {
  abort("missing function: _ZN6webrtc10VideoFrameD1Ev");
}

__ZN6webrtc10VideoFrameD1Ev.stub = true;

function __ZN6webrtc11EnableMediaERNS_33PeerConnectionFactoryDependenciesE(...args) {
  abort("missing function: _ZN6webrtc11EnableMediaERNS_33PeerConnectionFactoryDependenciesE");
}

__ZN6webrtc11EnableMediaERNS_33PeerConnectionFactoryDependenciesE.stub = true;

function __ZN6webrtc11webrtc_impl10RefCounter6IncRefEv(...args) {
  abort("missing function: _ZN6webrtc11webrtc_impl10RefCounter6IncRefEv");
}

__ZN6webrtc11webrtc_impl10RefCounter6IncRefEv.stub = true;

function __ZN6webrtc12EncodedImageC1Ev(...args) {
  abort("missing function: _ZN6webrtc12EncodedImageC1Ev");
}

__ZN6webrtc12EncodedImageC1Ev.stub = true;

function __ZN6webrtc12EncodedImageD1Ev(...args) {
  abort("missing function: _ZN6webrtc12EncodedImageD1Ev");
}

__ZN6webrtc12EncodedImageD1Ev.stub = true;

function __ZN6webrtc12IPIsLoopbackERKNS_9IPAddressE(...args) {
  abort("missing function: _ZN6webrtc12IPIsLoopbackERKNS_9IPAddressE");
}

__ZN6webrtc12IPIsLoopbackERKNS_9IPAddressE.stub = true;

function __ZN6webrtc12IPIsMacBasedERKNS_9IPAddressE(...args) {
  abort("missing function: _ZN6webrtc12IPIsMacBasedERKNS_9IPAddressE");
}

__ZN6webrtc12IPIsMacBasedERKNS_9IPAddressE.stub = true;

function __ZN6webrtc12RtcpFeedbackC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc12RtcpFeedbackC1ERKS0_");
}

__ZN6webrtc12RtcpFeedbackC1ERKS0_.stub = true;

function __ZN6webrtc12RtcpFeedbackD1Ev(...args) {
  abort("missing function: _ZN6webrtc12RtcpFeedbackD1Ev");
}

__ZN6webrtc12RtcpFeedbackD1Ev.stub = true;

function __ZN6webrtc12RtpExtensionD1Ev(...args) {
  abort("missing function: _ZN6webrtc12RtpExtensionD1Ev");
}

__ZN6webrtc12RtpExtensionD1Ev.stub = true;

function __ZN6webrtc12SSLCertChainD1Ev(...args) {
  abort("missing function: _ZN6webrtc12SSLCertChainD1Ev");
}

__ZN6webrtc12SSLCertChainD1Ev.stub = true;

function __ZN6webrtc12VideoEncoder10InitEncodeEPKNS_10VideoCodecEim(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder10InitEncodeEPKNS_10VideoCodecEim");
}

__ZN6webrtc12VideoEncoder10InitEncodeEPKNS_10VideoCodecEim.stub = true;

function __ZN6webrtc12VideoEncoder11EncoderInfoC1ERKS1_(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder11EncoderInfoC1ERKS1_");
}

__ZN6webrtc12VideoEncoder11EncoderInfoC1ERKS1_.stub = true;

function __ZN6webrtc12VideoEncoder11EncoderInfoC1Ev(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder11EncoderInfoC1Ev");
}

__ZN6webrtc12VideoEncoder11EncoderInfoC1Ev.stub = true;

function __ZN6webrtc12VideoEncoder11EncoderInfoD1Ev(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder11EncoderInfoD1Ev");
}

__ZN6webrtc12VideoEncoder11EncoderInfoD1Ev.stub = true;

function __ZN6webrtc12VideoEncoder11OnRttUpdateEx(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder11OnRttUpdateEx");
}

__ZN6webrtc12VideoEncoder11OnRttUpdateEx.stub = true;

function __ZN6webrtc12VideoEncoder15ScalingSettingsC1ENS1_4KOffE(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder15ScalingSettingsC1ENS1_4KOffE");
}

__ZN6webrtc12VideoEncoder15ScalingSettingsC1ENS1_4KOffE.stub = true;

function __ZN6webrtc12VideoEncoder15ScalingSettingsC1Eii(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder15ScalingSettingsC1Eii");
}

__ZN6webrtc12VideoEncoder15ScalingSettingsC1Eii.stub = true;

function __ZN6webrtc12VideoEncoder15ScalingSettingsD1Ev(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder15ScalingSettingsD1Ev");
}

__ZN6webrtc12VideoEncoder15ScalingSettingsD1Ev.stub = true;

function __ZN6webrtc12VideoEncoder18OnLossNotificationERKNS0_16LossNotificationE(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder18OnLossNotificationERKNS0_16LossNotificationE");
}

__ZN6webrtc12VideoEncoder18OnLossNotificationERKNS0_16LossNotificationE.stub = true;

function __ZN6webrtc12VideoEncoder21RateControlParametersC1ERKNS_22VideoBitrateAllocationEd(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder21RateControlParametersC1ERKNS_22VideoBitrateAllocationEd");
}

__ZN6webrtc12VideoEncoder21RateControlParametersC1ERKNS_22VideoBitrateAllocationEd.stub = true;

function __ZN6webrtc12VideoEncoder21RateControlParametersD1Ev(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder21RateControlParametersD1Ev");
}

__ZN6webrtc12VideoEncoder21RateControlParametersD1Ev.stub = true;

function __ZN6webrtc12VideoEncoder22OnPacketLossRateUpdateEf(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder22OnPacketLossRateUpdateEf");
}

__ZN6webrtc12VideoEncoder22OnPacketLossRateUpdateEf.stub = true;

function __ZN6webrtc12VideoEncoder24SetFecControllerOverrideEPNS_21FecControllerOverrideE(...args) {
  abort("missing function: _ZN6webrtc12VideoEncoder24SetFecControllerOverrideEPNS_21FecControllerOverrideE");
}

__ZN6webrtc12VideoEncoder24SetFecControllerOverrideEPNS_21FecControllerOverrideE.stub = true;

function __ZN6webrtc13CryptoOptions32EphemeralKeyExchangeCipherGroups8AddFirstEt(...args) {
  abort("missing function: _ZN6webrtc13CryptoOptions32EphemeralKeyExchangeCipherGroups8AddFirstEt");
}

__ZN6webrtc13CryptoOptions32EphemeralKeyExchangeCipherGroups8AddFirstEt.stub = true;

function __ZN6webrtc13CryptoOptionsC1Ev(...args) {
  abort("missing function: _ZN6webrtc13CryptoOptionsC1Ev");
}

__ZN6webrtc13CryptoOptionsC1Ev.stub = true;

function __ZN6webrtc13IPIsLinkLocalERKNS_9IPAddressE(...args) {
  abort("missing function: _ZN6webrtc13IPIsLinkLocalERKNS_9IPAddressE");
}

__ZN6webrtc13IPIsLinkLocalERKNS_9IPAddressE.stub = true;

function __ZN6webrtc13InitializeSSLEv(...args) {
  abort("missing function: _ZN6webrtc13InitializeSSLEv");
}

__ZN6webrtc13InitializeSSLEv.stub = true;

function __ZN6webrtc13PortAllocator10InitializeEv(...args) {
  abort("missing function: _ZN6webrtc13PortAllocator10InitializeEv");
}

__ZN6webrtc13PortAllocator10InitializeEv.stub = true;

function __ZN6webrtc13PortAllocator16SetConfigurationERKNSt3__23setINS_13SocketAddressENS1_4lessIS3_EENS1_9allocatorIS3_EEEERKNS1_6vectorINS_17RelayServerConfigENS6_ISC_EEEEiNS_15PortPrunePolicyEPNS_14TurnCustomizerERKNS1_8optionalIiEE(...args) {
  abort("missing function: _ZN6webrtc13PortAllocator16SetConfigurationERKNSt3__23setINS_13SocketAddressENS1_4lessIS3_EENS1_9allocatorIS3_EEEERKNS1_6vectorINS_17RelayServerConfigENS6_ISC_EEEEiNS_15PortPrunePolicyEPNS_14TurnCustomizerERKNS1_8optionalIiEE");
}

__ZN6webrtc13PortAllocator16SetConfigurationERKNSt3__23setINS_13SocketAddressENS1_4lessIS3_EENS1_9allocatorIS3_EEEERKNS1_6vectorINS_17RelayServerConfigENS6_ISC_EEEEiNS_15PortPrunePolicyEPNS_14TurnCustomizerERKNS1_8optionalIiEE.stub = true;

function __ZN6webrtc13PortAllocator20DiscardCandidatePoolEv(...args) {
  abort("missing function: _ZN6webrtc13PortAllocator20DiscardCandidatePoolEv");
}

__ZN6webrtc13PortAllocator20DiscardCandidatePoolEv.stub = true;

function __ZN6webrtc13PortAllocator35GetCandidateStatsFromPooledSessionsEPNSt3__26vectorINS_14CandidateStatsENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc13PortAllocator35GetCandidateStatsFromPooledSessionsEPNSt3__26vectorINS_14CandidateStatsENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc13PortAllocator35GetCandidateStatsFromPooledSessionsEPNSt3__26vectorINS_14CandidateStatsENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc13PortAllocator35set_restrict_ice_credentials_changeEb(...args) {
  abort("missing function: _ZN6webrtc13PortAllocator35set_restrict_ice_credentials_changeEb");
}

__ZN6webrtc13PortAllocator35set_restrict_ice_credentials_changeEb.stub = true;

function __ZN6webrtc13PriorityValueC1ENS_8PriorityE(...args) {
  abort("missing function: _ZN6webrtc13PriorityValueC1ENS_8PriorityE");
}

__ZN6webrtc13PriorityValueC1ENS_8PriorityE.stub = true;

function __ZN6webrtc13RtpParametersC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc13RtpParametersC1ERKS0_");
}

__ZN6webrtc13RtpParametersC1ERKS0_.stub = true;

function __ZN6webrtc13RtpParametersC1Ev(...args) {
  abort("missing function: _ZN6webrtc13RtpParametersC1Ev");
}

__ZN6webrtc13RtpParametersC1Ev.stub = true;

function __ZN6webrtc13RtpParametersD1Ev(...args) {
  abort("missing function: _ZN6webrtc13RtpParametersD1Ev");
}

__ZN6webrtc13RtpParametersD1Ev.stub = true;

function __ZN6webrtc13SocketAddress13SetResolvedIPERKNS_9IPAddressE(...args) {
  abort("missing function: _ZN6webrtc13SocketAddress13SetResolvedIPERKNS_9IPAddressE");
}

__ZN6webrtc13SocketAddress13SetResolvedIPERKNS_9IPAddressE.stub = true;

function __ZN6webrtc13SocketAddressC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEi(...args) {
  abort("missing function: _ZN6webrtc13SocketAddressC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEi");
}

__ZN6webrtc13SocketAddressC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEi.stub = true;

function __ZN6webrtc13SocketAddressC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc13SocketAddressC1ERKS0_");
}

__ZN6webrtc13SocketAddressC1ERKS0_.stub = true;

function __ZN6webrtc13SocketAddressC1Ev(...args) {
  abort("missing function: _ZN6webrtc13SocketAddressC1Ev");
}

__ZN6webrtc13SocketAddressC1Ev.stub = true;

function __ZN6webrtc13SocketAddressaSERKS0_(...args) {
  abort("missing function: _ZN6webrtc13SocketAddressaSERKS0_");
}

__ZN6webrtc13SocketAddressaSERKS0_.stub = true;

function __ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterC1EPS0_(...args) {
  abort("missing function: _ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterC1EPS0_");
}

__ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterC1EPS0_.stub = true;

function __ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterD1Ev(...args) {
  abort("missing function: _ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterD1Ev");
}

__ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterD1Ev.stub = true;

function __ZN6webrtc13TaskQueueBase7CurrentEv(...args) {
  abort("missing function: _ZN6webrtc13TaskQueueBase7CurrentEv");
}

__ZN6webrtc13TaskQueueBase7CurrentEv.stub = true;

function __ZN6webrtc13ThreadManager16SetCurrentThreadEPNS_6ThreadE(...args) {
  abort("missing function: _ZN6webrtc13ThreadManager16SetCurrentThreadEPNS_6ThreadE");
}

__ZN6webrtc13ThreadManager16SetCurrentThreadEPNS_6ThreadE.stub = true;

function __ZN6webrtc13ThreadManager3AddEPNS_6ThreadE(...args) {
  abort("missing function: _ZN6webrtc13ThreadManager3AddEPNS_6ThreadE");
}

__ZN6webrtc13ThreadManager3AddEPNS_6ThreadE.stub = true;

function __ZN6webrtc13ThreadManager6RemoveEPNS_6ThreadE(...args) {
  abort("missing function: _ZN6webrtc13ThreadManager6RemoveEPNS_6ThreadE");
}

__ZN6webrtc13ThreadManager6RemoveEPNS_6ThreadE.stub = true;

function __ZN6webrtc13ThreadManager8InstanceEv(...args) {
  abort("missing function: _ZN6webrtc13ThreadManager8InstanceEv");
}

__ZN6webrtc13ThreadManager8InstanceEv.stub = true;

function __ZN6webrtc14AecDumpFactory6CreateEP8_IO_FILExPNS_13TaskQueueBaseE(...args) {
  abort("missing function: _ZN6webrtc14AecDumpFactory6CreateEP8_IO_FILExPNS_13TaskQueueBaseE");
}

__ZN6webrtc14AecDumpFactory6CreateEP8_IO_FILExPNS_13TaskQueueBaseE.stub = true;

function __ZN6webrtc14NetworkManager24SubscribeNetworksChangedEPvN4absl12AnyInvocableIFvvEEE(...args) {
  abort("missing function: _ZN6webrtc14NetworkManager24SubscribeNetworksChangedEPvN4absl12AnyInvocableIFvvEEE");
}

__ZN6webrtc14NetworkManager24SubscribeNetworksChangedEPvN4absl12AnyInvocableIFvvEEE.stub = true;

function __ZN6webrtc14NetworkManager26UnsubscribeNetworksChangedEPv(...args) {
  abort("missing function: _ZN6webrtc14NetworkManager26UnsubscribeNetworksChangedEPv");
}

__ZN6webrtc14NetworkManager26UnsubscribeNetworksChangedEPv.stub = true;

function __ZN6webrtc14RTCCertificate7FromPEMERKNS_17RTCCertificatePEME(...args) {
  abort("missing function: _ZN6webrtc14RTCCertificate7FromPEMERKNS_17RTCCertificatePEME");
}

__ZN6webrtc14RTCCertificate7FromPEMERKNS_17RTCCertificatePEME.stub = true;

function __ZN6webrtc14RTCCertificateD1Ev(...args) {
  abort("missing function: _ZN6webrtc14RTCCertificateD1Ev");
}

__ZN6webrtc14RTCCertificateD1Ev.stub = true;

function __ZN6webrtc14RTCStatsReport13ConstIteratorD1Ev(...args) {
  abort("missing function: _ZN6webrtc14RTCStatsReport13ConstIteratorD1Ev");
}

__ZN6webrtc14RTCStatsReport13ConstIteratorD1Ev.stub = true;

function __ZN6webrtc14RTCStatsReport13ConstIteratorppEv(...args) {
  abort("missing function: _ZN6webrtc14RTCStatsReport13ConstIteratorppEv");
}

__ZN6webrtc14RTCStatsReport13ConstIteratorppEv.stub = true;

function __ZN6webrtc14RTCStatsReport6CreateENS_9TimestampE(...args) {
  abort("missing function: _ZN6webrtc14RTCStatsReport6CreateENS_9TimestampE");
}

__ZN6webrtc14RTCStatsReport6CreateENS_9TimestampE.stub = true;

function __ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE");
}

__ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE.stub = true;

function __ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEESt16initializer_listINS1_4pairIS5_S5_EEE(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEESt16initializer_listINS1_4pairIS5_S5_EEE");
}

__ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEESt16initializer_listINS1_4pairIS5_S5_EEE.stub = true;

function __ZN6webrtc14SdpVideoFormatC1EOS0_(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormatC1EOS0_");
}

__ZN6webrtc14SdpVideoFormatC1EOS0_.stub = true;

function __ZN6webrtc14SdpVideoFormatC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormatC1ERKS0_");
}

__ZN6webrtc14SdpVideoFormatC1ERKS0_.stub = true;

function __ZN6webrtc14SdpVideoFormatD1Ev(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormatD1Ev");
}

__ZN6webrtc14SdpVideoFormatD1Ev.stub = true;

function __ZN6webrtc14SdpVideoFormataSEOS0_(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormataSEOS0_");
}

__ZN6webrtc14SdpVideoFormataSEOS0_.stub = true;

function __ZN6webrtc14SdpVideoFormataSERKS0_(...args) {
  abort("missing function: _ZN6webrtc14SdpVideoFormataSERKS0_");
}

__ZN6webrtc14SdpVideoFormataSERKS0_.stub = true;

function __ZN6webrtc14SentPacketInfoC1Exx(...args) {
  abort("missing function: _ZN6webrtc14SentPacketInfoC1Exx");
}

__ZN6webrtc14SentPacketInfoC1Exx.stub = true;

function __ZN6webrtc14VideoSinkWantsC1Ev(...args) {
  abort("missing function: _ZN6webrtc14VideoSinkWantsC1Ev");
}

__ZN6webrtc14VideoSinkWantsC1Ev.stub = true;

function __ZN6webrtc14VideoSinkWantsD1Ev(...args) {
  abort("missing function: _ZN6webrtc14VideoSinkWantsD1Ev");
}

__ZN6webrtc14VideoSinkWantsD1Ev.stub = true;

function __ZN6webrtc15AudioDecoderL1611SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc15AudioDecoderL1611SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc15AudioDecoderL1611SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc15AudioDecoderL1616MakeAudioDecoderERKNS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE(...args) {
  abort("missing function: _ZN6webrtc15AudioDecoderL1616MakeAudioDecoderERKNS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE");
}

__ZN6webrtc15AudioDecoderL1616MakeAudioDecoderERKNS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE.stub = true;

function __ZN6webrtc15AudioEncoderL1611SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc15AudioEncoderL1611SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc15AudioEncoderL1611SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc15AudioEncoderL1616MakeAudioEncoderERKNS0_6ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE(...args) {
  abort("missing function: _ZN6webrtc15AudioEncoderL1616MakeAudioEncoderERKNS0_6ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE");
}

__ZN6webrtc15AudioEncoderL1616MakeAudioEncoderERKNS0_6ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE.stub = true;

function __ZN6webrtc15AudioEncoderL1617QueryAudioEncoderERKNS0_6ConfigE(...args) {
  abort("missing function: _ZN6webrtc15AudioEncoderL1617QueryAudioEncoderERKNS0_6ConfigE");
}

__ZN6webrtc15AudioEncoderL1617QueryAudioEncoderERKNS0_6ConfigE.stub = true;

function __ZN6webrtc15CloneAudioFrameEPNS_32TransformableAudioFrameInterfaceE(...args) {
  abort("missing function: _ZN6webrtc15CloneAudioFrameEPNS_32TransformableAudioFrameInterfaceE");
}

__ZN6webrtc15CloneAudioFrameEPNS_32TransformableAudioFrameInterfaceE.stub = true;

function __ZN6webrtc15CloneVideoFrameEPNS_32TransformableVideoFrameInterfaceE(...args) {
  abort("missing function: _ZN6webrtc15CloneVideoFrameEPNS_32TransformableVideoFrameInterfaceE");
}

__ZN6webrtc15CloneVideoFrameEPNS_32TransformableVideoFrameInterfaceE.stub = true;

function __ZN6webrtc15RtpCapabilitiesD1Ev(...args) {
  abort("missing function: _ZN6webrtc15RtpCapabilitiesD1Ev");
}

__ZN6webrtc15RtpCapabilitiesD1Ev.stub = true;

function __ZN6webrtc15SdpTypeToStringENS_7SdpTypeE(...args) {
  abort("missing function: _ZN6webrtc15SdpTypeToStringENS_7SdpTypeE");
}

__ZN6webrtc15SdpTypeToStringENS_7SdpTypeE.stub = true;

function __ZN6webrtc16AudioDecoderG71111SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderG71111SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc16AudioDecoderG71111SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc16AudioDecoderG71116MakeAudioDecoderERKNS0_6ConfigE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderG71116MakeAudioDecoderERKNS0_6ConfigE");
}

__ZN6webrtc16AudioDecoderG71116MakeAudioDecoderERKNS0_6ConfigE.stub = true;

function __ZN6webrtc16AudioDecoderG71123AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderG71123AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc16AudioDecoderG71123AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc16AudioDecoderG72211SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderG72211SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc16AudioDecoderG72211SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc16AudioDecoderG72216MakeAudioDecoderENS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderG72216MakeAudioDecoderENS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE");
}

__ZN6webrtc16AudioDecoderG72216MakeAudioDecoderENS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE.stub = true;

function __ZN6webrtc16AudioDecoderG72223AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderG72223AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc16AudioDecoderG72223AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc16AudioDecoderOpus11SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderOpus11SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc16AudioDecoderOpus11SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc16AudioDecoderOpus16MakeAudioDecoderERKNS_11EnvironmentENS_22AudioDecoderOpusConfigE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderOpus16MakeAudioDecoderERKNS_11EnvironmentENS_22AudioDecoderOpusConfigE");
}

__ZN6webrtc16AudioDecoderOpus16MakeAudioDecoderERKNS_11EnvironmentENS_22AudioDecoderOpusConfigE.stub = true;

function __ZN6webrtc16AudioDecoderOpus23AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc16AudioDecoderOpus23AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc16AudioDecoderOpus23AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc16AudioEncoderG71111SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG71111SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc16AudioEncoderG71111SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc16AudioEncoderG71116MakeAudioEncoderERKNS0_6ConfigEi(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG71116MakeAudioEncoderERKNS0_6ConfigEi");
}

__ZN6webrtc16AudioEncoderG71116MakeAudioEncoderERKNS0_6ConfigEi.stub = true;

function __ZN6webrtc16AudioEncoderG71117QueryAudioEncoderERKNS0_6ConfigE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG71117QueryAudioEncoderERKNS0_6ConfigE");
}

__ZN6webrtc16AudioEncoderG71117QueryAudioEncoderERKNS0_6ConfigE.stub = true;

function __ZN6webrtc16AudioEncoderG71123AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG71123AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc16AudioEncoderG71123AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc16AudioEncoderG72211SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG72211SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc16AudioEncoderG72211SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc16AudioEncoderG72216MakeAudioEncoderERKNS_22AudioEncoderG722ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG72216MakeAudioEncoderERKNS_22AudioEncoderG722ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE");
}

__ZN6webrtc16AudioEncoderG72216MakeAudioEncoderERKNS_22AudioEncoderG722ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE.stub = true;

function __ZN6webrtc16AudioEncoderG72217QueryAudioEncoderERKNS_22AudioEncoderG722ConfigE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG72217QueryAudioEncoderERKNS_22AudioEncoderG722ConfigE");
}

__ZN6webrtc16AudioEncoderG72217QueryAudioEncoderERKNS_22AudioEncoderG722ConfigE.stub = true;

function __ZN6webrtc16AudioEncoderG72223AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderG72223AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc16AudioEncoderG72223AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc16AudioEncoderOpus11SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderOpus11SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc16AudioEncoderOpus11SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc16AudioEncoderOpus16MakeAudioEncoderERKNS_11EnvironmentENS_22AudioEncoderOpusConfigERKNS_19AudioEncoderFactory7OptionsE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderOpus16MakeAudioEncoderERKNS_11EnvironmentENS_22AudioEncoderOpusConfigERKNS_19AudioEncoderFactory7OptionsE");
}

__ZN6webrtc16AudioEncoderOpus16MakeAudioEncoderERKNS_11EnvironmentENS_22AudioEncoderOpusConfigERKNS_19AudioEncoderFactory7OptionsE.stub = true;

function __ZN6webrtc16AudioEncoderOpus17QueryAudioEncoderERKNS_22AudioEncoderOpusConfigE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderOpus17QueryAudioEncoderERKNS_22AudioEncoderOpusConfigE");
}

__ZN6webrtc16AudioEncoderOpus17QueryAudioEncoderERKNS_22AudioEncoderOpusConfigE.stub = true;

function __ZN6webrtc16AudioEncoderOpus23AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc16AudioEncoderOpus23AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc16AudioEncoderOpus23AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc16CreateH264FormatENS_11H264ProfileENS_9H264LevelERKNSt3__212basic_stringIcNS2_11char_traitsIcEENS2_9allocatorIcEEEEb(...args) {
  abort("missing function: _ZN6webrtc16CreateH264FormatENS_11H264ProfileENS_9H264LevelERKNSt3__212basic_stringIcNS2_11char_traitsIcEENS2_9allocatorIcEEEEb");
}

__ZN6webrtc16CreateH264FormatENS_11H264ProfileENS_9H264LevelERKNSt3__212basic_stringIcNS2_11char_traitsIcEENS2_9allocatorIcEEEEb.stub = true;

function __ZN6webrtc16GenericFrameInfoC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc16GenericFrameInfoC1ERKS0_");
}

__ZN6webrtc16GenericFrameInfoC1ERKS0_.stub = true;

function __ZN6webrtc16GenericFrameInfoD1Ev(...args) {
  abort("missing function: _ZN6webrtc16GenericFrameInfoD1Ev");
}

__ZN6webrtc16GenericFrameInfoD1Ev.stub = true;

function __ZN6webrtc16InterfaceAddressaSERKS0_(...args) {
  abort("missing function: _ZN6webrtc16InterfaceAddressaSERKS0_");
}

__ZN6webrtc16InterfaceAddressaSERKS0_.stub = true;

function __ZN6webrtc16ReceivedIpPacketC1ENSt3__24spanIKhLm4294967295EEERKNS_13SocketAddressENS1_8optionalINS_9TimestampEEENS_10EcnMarkingENS0_14DecryptionInfoE(...args) {
  abort("missing function: _ZN6webrtc16ReceivedIpPacketC1ENSt3__24spanIKhLm4294967295EEERKNS_13SocketAddressENS1_8optionalINS_9TimestampEEENS_10EcnMarkingENS0_14DecryptionInfoE");
}

__ZN6webrtc16ReceivedIpPacketC1ENSt3__24spanIKhLm4294967295EEERKNS_13SocketAddressENS1_8optionalINS_9TimestampEEENS_10EcnMarkingENS0_14DecryptionInfoE.stub = true;

function __ZN6webrtc16TimestampAligner18TranslateTimestampExx(...args) {
  abort("missing function: _ZN6webrtc16TimestampAligner18TranslateTimestampExx");
}

__ZN6webrtc16TimestampAligner18TranslateTimestampExx.stub = true;

function __ZN6webrtc16TimestampAlignerC1Ev(...args) {
  abort("missing function: _ZN6webrtc16TimestampAlignerC1Ev");
}

__ZN6webrtc16TimestampAlignerC1Ev.stub = true;

function __ZN6webrtc16TimestampAlignerD1Ev(...args) {
  abort("missing function: _ZN6webrtc16TimestampAlignerD1Ev");
}

__ZN6webrtc16TimestampAlignerD1Ev.stub = true;

function __ZN6webrtc16VideoFrameBuffer12CropAndScaleEiiiiii(...args) {
  abort("missing function: _ZN6webrtc16VideoFrameBuffer12CropAndScaleEiiiiii");
}

__ZN6webrtc16VideoFrameBuffer12CropAndScaleEiiiiii.stub = true;

function __ZN6webrtc16VideoFrameBuffer20GetMappedFrameBufferENSt3__24spanINS0_4TypeELm4294967295EEE(...args) {
  abort("missing function: _ZN6webrtc16VideoFrameBuffer20GetMappedFrameBufferENSt3__24spanINS0_4TypeELm4294967295EEE");
}

__ZN6webrtc16VideoFrameBuffer20GetMappedFrameBufferENSt3__24spanINS0_4TypeELm4294967295EEE.stub = true;

function __ZN6webrtc16VideoFrameBuffer24PrepareMappedBufferAsyncEmmNS_13scoped_refptrINS0_20PreparedFrameHandlerEEEm(...args) {
  abort("missing function: _ZN6webrtc16VideoFrameBuffer24PrepareMappedBufferAsyncEmmNS_13scoped_refptrINS0_20PreparedFrameHandlerEEEm");
}

__ZN6webrtc16VideoFrameBuffer24PrepareMappedBufferAsyncEmmNS_13scoped_refptrINS0_20PreparedFrameHandlerEEEm.stub = true;

function __ZN6webrtc17AsyncPacketSocket20NotifyPacketReceivedERKNS_16ReceivedIpPacketE(...args) {
  abort("missing function: _ZN6webrtc17AsyncPacketSocket20NotifyPacketReceivedERKNS_16ReceivedIpPacketE");
}

__ZN6webrtc17AsyncPacketSocket20NotifyPacketReceivedERKNS_16ReceivedIpPacketE.stub = true;

function __ZN6webrtc17AsyncPacketSocketD2Ev(...args) {
  abort("missing function: _ZN6webrtc17AsyncPacketSocketD2Ev");
}

__ZN6webrtc17AsyncPacketSocketD2Ev.stub = true;

function __ZN6webrtc17CodecSpecificInfoC1Ev(...args) {
  abort("missing function: _ZN6webrtc17CodecSpecificInfoC1Ev");
}

__ZN6webrtc17CodecSpecificInfoC1Ev.stub = true;

function __ZN6webrtc17CodecSpecificInfoD1Ev(...args) {
  abort("missing function: _ZN6webrtc17CodecSpecificInfoD1Ev");
}

__ZN6webrtc17CodecSpecificInfoD1Ev.stub = true;

function __ZN6webrtc17CopyOnWriteBuffer3SetENSt3__24spanIKhLm4294967295EEE(...args) {
  abort("missing function: _ZN6webrtc17CopyOnWriteBuffer3SetENSt3__24spanIKhLm4294967295EEE");
}

__ZN6webrtc17CopyOnWriteBuffer3SetENSt3__24spanIKhLm4294967295EEE.stub = true;

function __ZN6webrtc17CopyOnWriteBufferC1EOS0_(...args) {
  abort("missing function: _ZN6webrtc17CopyOnWriteBufferC1EOS0_");
}

__ZN6webrtc17CopyOnWriteBufferC1EOS0_.stub = true;

function __ZN6webrtc17CopyOnWriteBufferC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc17CopyOnWriteBufferC1ERKS0_");
}

__ZN6webrtc17CopyOnWriteBufferC1ERKS0_.stub = true;

function __ZN6webrtc17CopyOnWriteBufferC2Emm(...args) {
  abort("missing function: _ZN6webrtc17CopyOnWriteBufferC2Emm");
}

__ZN6webrtc17CopyOnWriteBufferC2Emm.stub = true;

function __ZN6webrtc17CopyOnWriteBufferD1Ev(...args) {
  abort("missing function: _ZN6webrtc17CopyOnWriteBufferD1Ev");
}

__ZN6webrtc17CopyOnWriteBufferD1Ev.stub = true;

function __ZN6webrtc17DisableRtcUseH264Ev(...args) {
  abort("missing function: _ZN6webrtc17DisableRtcUseH264Ev");
}

__ZN6webrtc17DisableRtcUseH264Ev.stub = true;

function __ZN6webrtc17RelayServerConfigD1Ev(...args) {
  abort("missing function: _ZN6webrtc17RelayServerConfigD1Ev");
}

__ZN6webrtc17RelayServerConfigD1Ev.stub = true;

function __ZN6webrtc17SdpTypeFromStringERKNSt3__212basic_stringIcNS0_11char_traitsIcEENS0_9allocatorIcEEEE(...args) {
  abort("missing function: _ZN6webrtc17SdpTypeFromStringERKNSt3__212basic_stringIcNS0_11char_traitsIcEENS0_9allocatorIcEEEE");
}

__ZN6webrtc17SdpTypeFromStringERKNSt3__212basic_stringIcNS0_11char_traitsIcEENS0_9allocatorIcEEEE.stub = true;

function __ZN6webrtc18BasicPortAllocator10SetVpnListERKNSt3__26vectorINS_11NetworkMaskENS1_9allocatorIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc18BasicPortAllocator10SetVpnListERKNSt3__26vectorINS_11NetworkMaskENS1_9allocatorIS3_EEEE");
}

__ZN6webrtc18BasicPortAllocator10SetVpnListERKNSt3__26vectorINS_11NetworkMaskENS1_9allocatorIS3_EEEE.stub = true;

function __ZN6webrtc18BasicPortAllocator20SetNetworkIgnoreMaskEi(...args) {
  abort("missing function: _ZN6webrtc18BasicPortAllocator20SetNetworkIgnoreMaskEi");
}

__ZN6webrtc18BasicPortAllocator20SetNetworkIgnoreMaskEi.stub = true;

function __ZN6webrtc18BasicPortAllocator21CreateSessionInternalENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEiS5_S5_(...args) {
  abort("missing function: _ZN6webrtc18BasicPortAllocator21CreateSessionInternalENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEiS5_S5_");
}

__ZN6webrtc18BasicPortAllocator21CreateSessionInternalENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEiS5_S5_.stub = true;

function __ZN6webrtc18BasicPortAllocatorC2ERKNS_11EnvironmentEPNS_14NetworkManagerEPNS_19PacketSocketFactoryEPNS_14TurnCustomizerEPNS_25RelayPortFactoryInterfaceENSt3__210unique_ptrINS_44LocalNetworkAccessPermissionFactoryInterfaceENSC_14default_deleteISE_EEEE(...args) {
  abort("missing function: _ZN6webrtc18BasicPortAllocatorC2ERKNS_11EnvironmentEPNS_14NetworkManagerEPNS_19PacketSocketFactoryEPNS_14TurnCustomizerEPNS_25RelayPortFactoryInterfaceENSt3__210unique_ptrINS_44LocalNetworkAccessPermissionFactoryInterfaceENSC_14default_deleteISE_EEEE");
}

__ZN6webrtc18BasicPortAllocatorC2ERKNS_11EnvironmentEPNS_14NetworkManagerEPNS_19PacketSocketFactoryEPNS_14TurnCustomizerEPNS_25RelayPortFactoryInterfaceENSt3__210unique_ptrINS_44LocalNetworkAccessPermissionFactoryInterfaceENSC_14default_deleteISE_EEEE.stub = true;

function __ZN6webrtc18BasicPortAllocatorD2Ev(...args) {
  abort("missing function: _ZN6webrtc18BasicPortAllocatorD2Ev");
}

__ZN6webrtc18BasicPortAllocatorD2Ev.stub = true;

function __ZN6webrtc18CreateIceCandidateENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEEiRKNS0_12basic_stringIcS3_NS0_9allocatorIcEEEEPNS_13SdpParseErrorE(...args) {
  abort("missing function: _ZN6webrtc18CreateIceCandidateENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEEiRKNS0_12basic_stringIcS3_NS0_9allocatorIcEEEEPNS_13SdpParseErrorE");
}

__ZN6webrtc18CreateIceCandidateENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEEiRKNS0_12basic_stringIcS3_NS0_9allocatorIcEEEEPNS_13SdpParseErrorE.stub = true;

function __ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrIKNS_15FieldTrialsViewENS1_14default_deleteIS4_EEEE(...args) {
  abort("missing function: _ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrIKNS_15FieldTrialsViewENS1_14default_deleteIS4_EEEE");
}

__ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrIKNS_15FieldTrialsViewENS1_14default_deleteIS4_EEEE.stub = true;

function __ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrINS_16TaskQueueFactoryENS1_14default_deleteIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrINS_16TaskQueueFactoryENS1_14default_deleteIS3_EEEE");
}

__ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrINS_16TaskQueueFactoryENS1_14default_deleteIS3_EEEE.stub = true;

function __ZN6webrtc18H264SupportedLevelEif(...args) {
  abort("missing function: _ZN6webrtc18H264SupportedLevelEif");
}

__ZN6webrtc18H264SupportedLevelEif.stub = true;

function __ZN6webrtc18NetworkManagerBase15IsVpnMacAddressENSt3__24spanIKhLm4294967295EEE(...args) {
  abort("missing function: _ZN6webrtc18NetworkManagerBase15IsVpnMacAddressENSt3__24spanIKhLm4294967295EEE");
}

__ZN6webrtc18NetworkManagerBase15IsVpnMacAddressENSt3__24spanIKhLm4294967295EEE.stub = true;

function __ZN6webrtc18NetworkManagerBase16MergeNetworkListENSt3__26vectorINS1_10unique_ptrINS_7NetworkENS1_14default_deleteIS4_EEEENS1_9allocatorIS7_EEEEPb(...args) {
  abort("missing function: _ZN6webrtc18NetworkManagerBase16MergeNetworkListENSt3__26vectorINS1_10unique_ptrINS_7NetworkENS1_14default_deleteIS4_EEEENS1_9allocatorIS7_EEEEPb");
}

__ZN6webrtc18NetworkManagerBase16MergeNetworkListENSt3__26vectorINS1_10unique_ptrINS_7NetworkENS1_14default_deleteIS4_EEEENS1_9allocatorIS7_EEEEPb.stub = true;

function __ZN6webrtc18NetworkManagerBase21GetAnyAddressNetworksEv(...args) {
  abort("missing function: _ZN6webrtc18NetworkManagerBase21GetAnyAddressNetworksEv");
}

__ZN6webrtc18NetworkManagerBase21GetAnyAddressNetworksEv.stub = true;

function __ZN6webrtc18NetworkManagerBase27set_default_local_addressesERKNS_9IPAddressES3_(...args) {
  abort("missing function: _ZN6webrtc18NetworkManagerBase27set_default_local_addressesERKNS_9IPAddressES3_");
}

__ZN6webrtc18NetworkManagerBase27set_default_local_addressesERKNS_9IPAddressES3_.stub = true;

function __ZN6webrtc18NetworkManagerBaseC2Ev(...args) {
  abort("missing function: _ZN6webrtc18NetworkManagerBaseC2Ev");
}

__ZN6webrtc18NetworkManagerBaseC2Ev.stub = true;

function __ZN6webrtc18RtpCodecCapabilityC1Ev(...args) {
  abort("missing function: _ZN6webrtc18RtpCodecCapabilityC1Ev");
}

__ZN6webrtc18RtpCodecCapabilityC1Ev.stub = true;

function __ZN6webrtc18RtpCodecParametersC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc18RtpCodecParametersC1ERKS0_");
}

__ZN6webrtc18RtpCodecParametersC1ERKS0_.stub = true;

function __ZN6webrtc18RtpTransceiverInitC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc18RtpTransceiverInitC1ERKS0_");
}

__ZN6webrtc18RtpTransceiverInitC1ERKS0_.stub = true;

function __ZN6webrtc18RtpTransceiverInitC1Ev(...args) {
  abort("missing function: _ZN6webrtc18RtpTransceiverInitC1Ev");
}

__ZN6webrtc18RtpTransceiverInitC1Ev.stub = true;

function __ZN6webrtc18RtpTransceiverInitD1Ev(...args) {
  abort("missing function: _ZN6webrtc18RtpTransceiverInitD1Ev");
}

__ZN6webrtc18RtpTransceiverInitD1Ev.stub = true;

function __ZN6webrtc18VP9ProfileToStringENS_10VP9ProfileE(...args) {
  abort("missing function: _ZN6webrtc18VP9ProfileToStringENS_10VP9ProfileE");
}

__ZN6webrtc18VP9ProfileToStringENS_10VP9ProfileE.stub = true;

function __ZN6webrtc18VideoFrameMetadata10SetFrameIdENSt3__28optionalIxEE(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata10SetFrameIdENSt3__28optionalIxEE");
}

__ZN6webrtc18VideoFrameMetadata10SetFrameIdENSt3__28optionalIxEE.stub = true;

function __ZN6webrtc18VideoFrameMetadata15SetDependenciesENSt3__28optionalINS1_4spanIKxLm4294967295EEEEE(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata15SetDependenciesENSt3__28optionalINS1_4spanIKxLm4294967295EEEEE");
}

__ZN6webrtc18VideoFrameMetadata15SetDependenciesENSt3__28optionalINS1_4spanIKxLm4294967295EEEEE.stub = true;

function __ZN6webrtc18VideoFrameMetadata15SetSpatialIndexEi(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata15SetSpatialIndexEi");
}

__ZN6webrtc18VideoFrameMetadata15SetSpatialIndexEi.stub = true;

function __ZN6webrtc18VideoFrameMetadata16SetTemporalIndexEi(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata16SetTemporalIndexEi");
}

__ZN6webrtc18VideoFrameMetadata16SetTemporalIndexEi.stub = true;

function __ZN6webrtc18VideoFrameMetadata7SetSsrcEj(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata7SetSsrcEj");
}

__ZN6webrtc18VideoFrameMetadata7SetSsrcEj.stub = true;

function __ZN6webrtc18VideoFrameMetadata8SetCsrcsENSt3__26vectorIjNS1_9allocatorIjEEEE(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata8SetCsrcsENSt3__26vectorIjNS1_9allocatorIjEEEE");
}

__ZN6webrtc18VideoFrameMetadata8SetCsrcsENSt3__26vectorIjNS1_9allocatorIjEEEE.stub = true;

function __ZN6webrtc18VideoFrameMetadata8SetWidthEt(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata8SetWidthEt");
}

__ZN6webrtc18VideoFrameMetadata8SetWidthEt.stub = true;

function __ZN6webrtc18VideoFrameMetadata9SetHeightEt(...args) {
  abort("missing function: _ZN6webrtc18VideoFrameMetadata9SetHeightEt");
}

__ZN6webrtc18VideoFrameMetadata9SetHeightEt.stub = true;

function __ZN6webrtc18callback_list_impl21CallbackListReceivers7ForeachENS_12FunctionViewIFvRNS_15UntypedFunctionEEEE(...args) {
  abort("missing function: _ZN6webrtc18callback_list_impl21CallbackListReceivers7ForeachENS_12FunctionViewIFvRNS_15UntypedFunctionEEEE");
}

__ZN6webrtc18callback_list_impl21CallbackListReceivers7ForeachENS_12FunctionViewIFvRNS_15UntypedFunctionEEEE.stub = true;

function __ZN6webrtc18callback_list_impl21CallbackListReceiversC1Ev(...args) {
  abort("missing function: _ZN6webrtc18callback_list_impl21CallbackListReceiversC1Ev");
}

__ZN6webrtc18callback_list_impl21CallbackListReceiversC1Ev.stub = true;

function __ZN6webrtc18callback_list_impl21CallbackListReceiversD1Ev(...args) {
  abort("missing function: _ZN6webrtc18callback_list_impl21CallbackListReceiversD1Ev");
}

__ZN6webrtc18callback_list_impl21CallbackListReceiversD1Ev.stub = true;

function __ZN6webrtc18webrtc_checks_impl22UnreachableCodeReachedEv(...args) {
  abort("missing function: _ZN6webrtc18webrtc_checks_impl22UnreachableCodeReachedEv");
}

__ZN6webrtc18webrtc_checks_impl22UnreachableCodeReachedEv.stub = true;

function __ZN6webrtc18webrtc_checks_impl8FatalLogEPKciS2_PKNS0_12CheckArgTypeEz(...args) {
  abort("missing function: _ZN6webrtc18webrtc_checks_impl8FatalLogEPKciS2_PKNS0_12CheckArgTypeEz");
}

__ZN6webrtc18webrtc_checks_impl8FatalLogEPKciS2_PKNS0_12CheckArgTypeEz.stub = true;

function __ZN6webrtc19AudioTrackInterface14GetSignalLevelEPi(...args) {
  abort("missing function: _ZN6webrtc19AudioTrackInterface14GetSignalLevelEPi");
}

__ZN6webrtc19AudioTrackInterface14GetSignalLevelEPi.stub = true;

function __ZN6webrtc19AudioTrackInterface17GetAudioProcessorEv(...args) {
  abort("missing function: _ZN6webrtc19AudioTrackInterface17GetAudioProcessorEv");
}

__ZN6webrtc19AudioTrackInterface17GetAudioProcessorEv.stub = true;

function __ZN6webrtc19I420BufferInterface6ToI420Ev(...args) {
  abort("missing function: _ZN6webrtc19I420BufferInterface6ToI420Ev");
}

__ZN6webrtc19I420BufferInterface6ToI420Ev.stub = true;

function __ZN6webrtc19NV12BufferInterface12CropAndScaleEiiiiii(...args) {
  abort("missing function: _ZN6webrtc19NV12BufferInterface12CropAndScaleEiiiiii");
}

__ZN6webrtc19NV12BufferInterface12CropAndScaleEiiiiii.stub = true;

function __ZN6webrtc19SSLCertificateStatsD1Ev(...args) {
  abort("missing function: _ZN6webrtc19SSLCertificateStatsD1Ev");
}

__ZN6webrtc19SSLCertificateStatsD1Ev.stub = true;

function __ZN6webrtc20AudioProcessingStatsC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc20AudioProcessingStatsC1ERKS0_");
}

__ZN6webrtc20AudioProcessingStatsC1ERKS0_.stub = true;

function __ZN6webrtc20AudioProcessingStatsC1Ev(...args) {
  abort("missing function: _ZN6webrtc20AudioProcessingStatsC1Ev");
}

__ZN6webrtc20AudioProcessingStatsC1Ev.stub = true;

function __ZN6webrtc20AudioProcessingStatsD1Ev(...args) {
  abort("missing function: _ZN6webrtc20AudioProcessingStatsD1Ev");
}

__ZN6webrtc20AudioProcessingStatsD1Ev.stub = true;

function __ZN6webrtc20DataChannelInterface16MaxSendQueueSizeEv(...args) {
  abort("missing function: _ZN6webrtc20DataChannelInterface16MaxSendQueueSizeEv");
}

__ZN6webrtc20DataChannelInterface16MaxSendQueueSizeEv.stub = true;

function __ZN6webrtc20DecodedImageCallback7DecodedERNS_10VideoFrameEx(...args) {
  abort("missing function: _ZN6webrtc20DecodedImageCallback7DecodedERNS_10VideoFrameEx");
}

__ZN6webrtc20DecodedImageCallback7DecodedERNS_10VideoFrameEx.stub = true;

function __ZN6webrtc20IceTransportInternal21SubscribeRoleConflictEPvN4absl12AnyInvocableIFvPS0_EEE(...args) {
  abort("missing function: _ZN6webrtc20IceTransportInternal21SubscribeRoleConflictEPvN4absl12AnyInvocableIFvPS0_EEE");
}

__ZN6webrtc20IceTransportInternal21SubscribeRoleConflictEPvN4absl12AnyInvocableIFvPS0_EEE.stub = true;

function __ZN6webrtc20IceTransportInternal25AddGatheringStateCallbackEPKvN4absl12AnyInvocableIFvPS0_EEE(...args) {
  abort("missing function: _ZN6webrtc20IceTransportInternal25AddGatheringStateCallbackEPKvN4absl12AnyInvocableIFvPS0_EEE");
}

__ZN6webrtc20IceTransportInternal25AddGatheringStateCallbackEPKvN4absl12AnyInvocableIFvPS0_EEE.stub = true;

function __ZN6webrtc20IceTransportInternal26SubscribeCandidateGatheredEPvN4absl12AnyInvocableIFvPS0_RKNS_9CandidateEEEE(...args) {
  abort("missing function: _ZN6webrtc20IceTransportInternal26SubscribeCandidateGatheredEPvN4absl12AnyInvocableIFvPS0_RKNS_9CandidateEEEE");
}

__ZN6webrtc20IceTransportInternal26SubscribeCandidateGatheredEPvN4absl12AnyInvocableIFvPS0_RKNS_9CandidateEEEE.stub = true;

function __ZN6webrtc20IceTransportInternal28RemoveGatheringStateCallbackEPKv(...args) {
  abort("missing function: _ZN6webrtc20IceTransportInternal28RemoveGatheringStateCallbackEPKv");
}

__ZN6webrtc20IceTransportInternal28RemoveGatheringStateCallbackEPKv.stub = true;

function __ZN6webrtc20IceTransportInternal33SubscribeIceTransportStateChangedEPvN4absl12AnyInvocableIFvPS0_EEE(...args) {
  abort("missing function: _ZN6webrtc20IceTransportInternal33SubscribeIceTransportStateChangedEPvN4absl12AnyInvocableIFvPS0_EEE");
}

__ZN6webrtc20IceTransportInternal33SubscribeIceTransportStateChangedEPvN4absl12AnyInvocableIFvPS0_EEE.stub = true;

function __ZN6webrtc20PhysicalSocketServerC1Ev(...args) {
  abort("missing function: _ZN6webrtc20PhysicalSocketServerC1Ev");
}

__ZN6webrtc20PhysicalSocketServerC1Ev.stub = true;

function __ZN6webrtc21ParseSdpForVP9ProfileERKNS_17CodecParameterMapE(...args) {
  abort("missing function: _ZN6webrtc21ParseSdpForVP9ProfileERKNS_17CodecParameterMapE");
}

__ZN6webrtc21ParseSdpForVP9ProfileERKNS_17CodecParameterMapE.stub = true;

function __ZN6webrtc21RtpEncodingParametersC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc21RtpEncodingParametersC1ERKS0_");
}

__ZN6webrtc21RtpEncodingParametersC1ERKS0_.stub = true;

function __ZN6webrtc21RtpEncodingParametersC1Ev(...args) {
  abort("missing function: _ZN6webrtc21RtpEncodingParametersC1Ev");
}

__ZN6webrtc21RtpEncodingParametersC1Ev.stub = true;

function __ZN6webrtc21RtpEncodingParametersD1Ev(...args) {
  abort("missing function: _ZN6webrtc21RtpEncodingParametersD1Ev");
}

__ZN6webrtc21RtpEncodingParametersD1Ev.stub = true;

function __ZN6webrtc22GetAdapterTypeFromNameENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE(...args) {
  abort("missing function: _ZN6webrtc22GetAdapterTypeFromNameENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE");
}

__ZN6webrtc22GetAdapterTypeFromNameENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE.stub = true;

function __ZN6webrtc22ParseIceServersOrErrorERKNSt3__26vectorINS_23PeerConnectionInterface9IceServerENS0_9allocatorIS3_EEEEPNS0_3setINS_13SocketAddressENS0_4lessISA_EENS4_ISA_EEEEPNS1_INS_17RelayServerConfigENS4_ISG_EEEE(...args) {
  abort("missing function: _ZN6webrtc22ParseIceServersOrErrorERKNSt3__26vectorINS_23PeerConnectionInterface9IceServerENS0_9allocatorIS3_EEEEPNS0_3setINS_13SocketAddressENS0_4lessISA_EENS4_ISA_EEEEPNS1_INS_17RelayServerConfigENS4_ISG_EEEE");
}

__ZN6webrtc22ParseIceServersOrErrorERKNSt3__26vectorINS_23PeerConnectionInterface9IceServerENS0_9allocatorIS3_EEEEPNS0_3setINS_13SocketAddressENS0_4lessISA_EENS4_ISA_EEEEPNS1_INS_17RelayServerConfigENS4_ISG_EEEE.stub = true;

function __ZN6webrtc22VideoBitrateAllocation10SetBitrateEmmj(...args) {
  abort("missing function: _ZN6webrtc22VideoBitrateAllocation10SetBitrateEmmj");
}

__ZN6webrtc22VideoBitrateAllocation10SetBitrateEmmj.stub = true;

function __ZN6webrtc22VideoBitrateAllocationC1Ev(...args) {
  abort("missing function: _ZN6webrtc22VideoBitrateAllocationC1Ev");
}

__ZN6webrtc22VideoBitrateAllocationC1Ev.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource10AdaptFrameEiixPiS1_S1_S1_S1_S1_(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource10AdaptFrameEiixPiS1_S1_S1_S1_S1_");
}

__ZN6webrtc23AdaptedVideoTrackSource10AdaptFrameEiixPiS1_S1_S1_S1_S1_.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE");
}

__ZN6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource14OnFrameDroppedEv(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource14OnFrameDroppedEv");
}

__ZN6webrtc23AdaptedVideoTrackSource14OnFrameDroppedEv.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE");
}

__ZN6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource18ProcessConstraintsERKNS_27VideoTrackSourceConstraintsE(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource18ProcessConstraintsERKNS_27VideoTrackSourceConstraintsE");
}

__ZN6webrtc23AdaptedVideoTrackSource18ProcessConstraintsERKNS_27VideoTrackSourceConstraintsE.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource7OnFrameERKNS_10VideoFrameE(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource7OnFrameERKNS_10VideoFrameE");
}

__ZN6webrtc23AdaptedVideoTrackSource7OnFrameERKNS_10VideoFrameE.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSource8GetStatsEPNS_25VideoTrackSourceInterface5StatsE(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSource8GetStatsEPNS_25VideoTrackSourceInterface5StatsE");
}

__ZN6webrtc23AdaptedVideoTrackSource8GetStatsEPNS_25VideoTrackSourceInterface5StatsE.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSourceC2Ei(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSourceC2Ei");
}

__ZN6webrtc23AdaptedVideoTrackSourceC2Ei.stub = true;

function __ZN6webrtc23AdaptedVideoTrackSourceD2Ev(...args) {
  abort("missing function: _ZN6webrtc23AdaptedVideoTrackSourceD2Ev");
}

__ZN6webrtc23AdaptedVideoTrackSourceD2Ev.stub = true;

function __ZN6webrtc23FakeVideoDecoderFactoryC1Ev(...args) {
  abort("missing function: _ZN6webrtc23FakeVideoDecoderFactoryC1Ev");
}

__ZN6webrtc23FakeVideoDecoderFactoryC1Ev.stub = true;

function __ZN6webrtc23PacketTransportInternal28SubscribeNetworkRouteChangedEPvN4absl12AnyInvocableIFvNSt3__28optionalINS_12NetworkRouteEEEEEE(...args) {
  abort("missing function: _ZN6webrtc23PacketTransportInternal28SubscribeNetworkRouteChangedEPvN4absl12AnyInvocableIFvNSt3__28optionalINS_12NetworkRouteEEEEEE");
}

__ZN6webrtc23PacketTransportInternal28SubscribeNetworkRouteChangedEPvN4absl12AnyInvocableIFvNSt3__28optionalINS_12NetworkRouteEEEEEE.stub = true;

function __ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1ERKS1_(...args) {
  abort("missing function: _ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1ERKS1_");
}

__ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1ERKS1_.stub = true;

function __ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1Ev(...args) {
  abort("missing function: _ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1Ev");
}

__ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1Ev.stub = true;

function __ZN6webrtc23PeerConnectionInterface16RTCConfigurationD1Ev(...args) {
  abort("missing function: _ZN6webrtc23PeerConnectionInterface16RTCConfigurationD1Ev");
}

__ZN6webrtc23PeerConnectionInterface16RTCConfigurationD1Ev.stub = true;

function __ZN6webrtc23PeerConnectionInterface9IceServerC1ERKS1_(...args) {
  abort("missing function: _ZN6webrtc23PeerConnectionInterface9IceServerC1ERKS1_");
}

__ZN6webrtc23PeerConnectionInterface9IceServerC1ERKS1_.stub = true;

function __ZN6webrtc23PeerConnectionInterface9IceServerC1Ev(...args) {
  abort("missing function: _ZN6webrtc23PeerConnectionInterface9IceServerC1Ev");
}

__ZN6webrtc23PeerConnectionInterface9IceServerC1Ev.stub = true;

function __ZN6webrtc23PeerConnectionInterface9IceServerD1Ev(...args) {
  abort("missing function: _ZN6webrtc23PeerConnectionInterface9IceServerD1Ev");
}

__ZN6webrtc23PeerConnectionInterface9IceServerD1Ev.stub = true;

function __ZN6webrtc23RTCCertificateGenerator19GenerateCertificateERKNS_9KeyParamsERKNSt3__28optionalIyEE(...args) {
  abort("missing function: _ZN6webrtc23RTCCertificateGenerator19GenerateCertificateERKNS_9KeyParamsERKNSt3__28optionalIyEE");
}

__ZN6webrtc23RTCCertificateGenerator19GenerateCertificateERKNS_9KeyParamsERKNSt3__28optionalIyEE.stub = true;

function __ZN6webrtc23SimulcastEncoderAdapterC1ERKNS_11EnvironmentEPNS_19VideoEncoderFactoryES5_RKNS_14SdpVideoFormatE(...args) {
  abort("missing function: _ZN6webrtc23SimulcastEncoderAdapterC1ERKNS_11EnvironmentEPNS_19VideoEncoderFactoryES5_RKNS_14SdpVideoFormatE");
}

__ZN6webrtc23SimulcastEncoderAdapterC1ERKNS_11EnvironmentEPNS_19VideoEncoderFactoryES5_RKNS_14SdpVideoFormatE.stub = true;

function __ZN6webrtc23SimulcastToSvcConverter12ConvertFrameERNS_12EncodedImageERNS_17CodecSpecificInfoE(...args) {
  abort("missing function: _ZN6webrtc23SimulcastToSvcConverter12ConvertFrameERNS_12EncodedImageERNS_17CodecSpecificInfoE");
}

__ZN6webrtc23SimulcastToSvcConverter12ConvertFrameERNS_12EncodedImageERNS_17CodecSpecificInfoE.stub = true;

function __ZN6webrtc23SimulcastToSvcConverter13EncodeStartedEb(...args) {
  abort("missing function: _ZN6webrtc23SimulcastToSvcConverter13EncodeStartedEb");
}

__ZN6webrtc23SimulcastToSvcConverter13EncodeStartedEb.stub = true;

function __ZN6webrtc23SimulcastToSvcConverter17IsConfigSupportedERKNS_10VideoCodecE(...args) {
  abort("missing function: _ZN6webrtc23SimulcastToSvcConverter17IsConfigSupportedERKNS_10VideoCodecE");
}

__ZN6webrtc23SimulcastToSvcConverter17IsConfigSupportedERKNS_10VideoCodecE.stub = true;

function __ZN6webrtc23SimulcastToSvcConverterC1ERKNS_10VideoCodecE(...args) {
  abort("missing function: _ZN6webrtc23SimulcastToSvcConverterC1ERKNS_10VideoCodecE");
}

__ZN6webrtc23SimulcastToSvcConverterC1ERKNS_10VideoCodecE.stub = true;

function __ZN6webrtc24AsyncSocketPacketOptionsC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc24AsyncSocketPacketOptionsC1ERKS0_");
}

__ZN6webrtc24AsyncSocketPacketOptionsC1ERKS0_.stub = true;

function __ZN6webrtc24AsyncSocketPacketOptionsD1Ev(...args) {
  abort("missing function: _ZN6webrtc24AsyncSocketPacketOptionsD1Ev");
}

__ZN6webrtc24AsyncSocketPacketOptionsD1Ev.stub = true;

function __ZN6webrtc24CreateDatagramConnectionERKNS_11EnvironmentENSt3__210unique_ptrINS_13PortAllocatorENS3_14default_deleteIS5_EEEENS3_17basic_string_viewIcNS3_11char_traitsIcEEEEbNS_13scoped_refptrINS_14RTCCertificateEEENS4_INS_18DatagramConnection8ObserverENS6_ISH_EEEENSG_12WireProtocolE(...args) {
  abort("missing function: _ZN6webrtc24CreateDatagramConnectionERKNS_11EnvironmentENSt3__210unique_ptrINS_13PortAllocatorENS3_14default_deleteIS5_EEEENS3_17basic_string_viewIcNS3_11char_traitsIcEEEEbNS_13scoped_refptrINS_14RTCCertificateEEENS4_INS_18DatagramConnection8ObserverENS6_ISH_EEEENSG_12WireProtocolE");
}

__ZN6webrtc24CreateDatagramConnectionERKNS_11EnvironmentENSt3__210unique_ptrINS_13PortAllocatorENS3_14default_deleteIS5_EEEENS3_17basic_string_viewIcNS3_11char_traitsIcEEEEbNS_13scoped_refptrINS_14RTCCertificateEEENS4_INS_18DatagramConnection8ObserverENS6_ISH_EEEENSG_12WireProtocolE.stub = true;

function __ZN6webrtc24CreateOutgoingAudioFrameENS_32TransformableAudioFrameInterface9FrameTypeENS_11PayloadTypeEjPKhmNSt3__28optionalIyEEjRKNS5_6vectorIjNS5_9allocatorIjEEEERKNS5_12basic_stringIcNS5_11char_traitsIcEENS9_IcEEEENS6_ItEENS6_IhEE(...args) {
  abort("missing function: _ZN6webrtc24CreateOutgoingAudioFrameENS_32TransformableAudioFrameInterface9FrameTypeENS_11PayloadTypeEjPKhmNSt3__28optionalIyEEjRKNS5_6vectorIjNS5_9allocatorIjEEEERKNS5_12basic_stringIcNS5_11char_traitsIcEENS9_IcEEEENS6_ItEENS6_IhEE");
}

__ZN6webrtc24CreateOutgoingAudioFrameENS_32TransformableAudioFrameInterface9FrameTypeENS_11PayloadTypeEjPKhmNSt3__28optionalIyEEjRKNS5_6vectorIjNS5_9allocatorIjEEEERKNS5_12basic_stringIcNS5_11char_traitsIcEENS9_IcEEEENS6_ItEENS6_IhEE.stub = true;

function __ZN6webrtc24CreateOutgoingVideoFrameENS_14VideoFrameTypeENS_11PayloadTypeEjNSt3__24spanIKhLm4294967295EEENS2_8optionalIxEERKNS2_6vectorIjNS2_9allocatorIjEEEENS_14VideoCodecTypeENS6_INS_9TimestampEEEtt(...args) {
  abort("missing function: _ZN6webrtc24CreateOutgoingVideoFrameENS_14VideoFrameTypeENS_11PayloadTypeEjNSt3__24spanIKhLm4294967295EEENS2_8optionalIxEERKNS2_6vectorIjNS2_9allocatorIjEEEENS_14VideoCodecTypeENS6_INS_9TimestampEEEtt");
}

__ZN6webrtc24CreateOutgoingVideoFrameENS_14VideoFrameTypeENS_11PayloadTypeEjNSt3__24spanIKhLm4294967295EEENS2_8optionalIxEERKNS2_6vectorIjNS2_9allocatorIjEEEENS_14VideoCodecTypeENS6_INS_9TimestampEEEtt.stub = true;

function __ZN6webrtc24CreateSessionDescriptionENS_7SdpTypeENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEPNS_13SdpParseErrorE(...args) {
  abort("missing function: _ZN6webrtc24CreateSessionDescriptionENS_7SdpTypeENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEPNS_13SdpParseErrorE");
}

__ZN6webrtc24CreateSessionDescriptionENS_7SdpTypeENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEPNS_13SdpParseErrorE.stub = true;

function __ZN6webrtc24DtlsTransportInformationC1ENS_18DtlsTransportStateE(...args) {
  abort("missing function: _ZN6webrtc24DtlsTransportInformationC1ENS_18DtlsTransportStateE");
}

__ZN6webrtc24DtlsTransportInformationC1ENS_18DtlsTransportStateE.stub = true;

function __ZN6webrtc24DtlsTransportInformationC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc24DtlsTransportInformationC1ERKS0_");
}

__ZN6webrtc24DtlsTransportInformationC1ERKS0_.stub = true;

function __ZN6webrtc24DtlsTransportInformationaSERKS0_(...args) {
  abort("missing function: _ZN6webrtc24DtlsTransportInformationaSERKS0_");
}

__ZN6webrtc24DtlsTransportInformationaSERKS0_.stub = true;

function __ZN6webrtc24PayloadStringToCodecTypeENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE(...args) {
  abort("missing function: _ZN6webrtc24PayloadStringToCodecTypeENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE");
}

__ZN6webrtc24PayloadStringToCodecTypeENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE.stub = true;

function __ZN6webrtc24SctpTransportInformationC1ENS_18SctpTransportStateE(...args) {
  abort("missing function: _ZN6webrtc24SctpTransportInformationC1ENS_18SctpTransportStateE");
}

__ZN6webrtc24SctpTransportInformationC1ENS_18SctpTransportStateE.stub = true;

function __ZN6webrtc24SctpTransportInformationD1Ev(...args) {
  abort("missing function: _ZN6webrtc24SctpTransportInformationD1Ev");
}

__ZN6webrtc24SctpTransportInformationD1Ev.stub = true;

function __ZN6webrtc25ScalabilityModeFromStringENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE(...args) {
  abort("missing function: _ZN6webrtc25ScalabilityModeFromStringENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE");
}

__ZN6webrtc25ScalabilityModeFromStringENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE.stub = true;

function __ZN6webrtc26CreateScalabilityStructureENS_15ScalabilityModeE(...args) {
  abort("missing function: _ZN6webrtc26CreateScalabilityStructureENS_15ScalabilityModeE");
}

__ZN6webrtc26CreateScalabilityStructureENS_15ScalabilityModeE.stub = true;

function __ZN6webrtc26H264ProfileLevelIdToStringERKNS_18H264ProfileLevelIdE(...args) {
  abort("missing function: _ZN6webrtc26H264ProfileLevelIdToStringERKNS_18H264ProfileLevelIdE");
}

__ZN6webrtc26H264ProfileLevelIdToStringERKNS_18H264ProfileLevelIdE.stub = true;

function __ZN6webrtc26PeerConnectionDependenciesC1EOS0_(...args) {
  abort("missing function: _ZN6webrtc26PeerConnectionDependenciesC1EOS0_");
}

__ZN6webrtc26PeerConnectionDependenciesC1EOS0_.stub = true;

function __ZN6webrtc26PeerConnectionDependenciesC1EPNS_22PeerConnectionObserverE(...args) {
  abort("missing function: _ZN6webrtc26PeerConnectionDependenciesC1EPNS_22PeerConnectionObserverE");
}

__ZN6webrtc26PeerConnectionDependenciesC1EPNS_22PeerConnectionObserverE.stub = true;

function __ZN6webrtc26PeerConnectionDependenciesD1Ev(...args) {
  abort("missing function: _ZN6webrtc26PeerConnectionDependenciesD1Ev");
}

__ZN6webrtc26PeerConnectionDependenciesD1Ev.stub = true;

function __ZN6webrtc27CreateVideoTrackSourceProxyEPNS_6ThreadES1_PNS_25VideoTrackSourceInterfaceE(...args) {
  abort("missing function: _ZN6webrtc27CreateVideoTrackSourceProxyEPNS_6ThreadES1_PNS_25VideoTrackSourceInterfaceE");
}

__ZN6webrtc27CreateVideoTrackSourceProxyEPNS_6ThreadES1_PNS_25VideoTrackSourceInterfaceE.stub = true;

function __ZN6webrtc27SessionDescriptionInterfaceD1Ev(...args) {
  abort("missing function: _ZN6webrtc27SessionDescriptionInterfaceD1Ev");
}

__ZN6webrtc27SessionDescriptionInterfaceD1Ev.stub = true;

function __ZN6webrtc28AudioDecoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc28AudioDecoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc28AudioDecoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc28AudioDecoderMultiChannelOpus16MakeAudioDecoderENS_34AudioDecoderMultiChannelOpusConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE(...args) {
  abort("missing function: _ZN6webrtc28AudioDecoderMultiChannelOpus16MakeAudioDecoderENS_34AudioDecoderMultiChannelOpusConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE");
}

__ZN6webrtc28AudioDecoderMultiChannelOpus16MakeAudioDecoderENS_34AudioDecoderMultiChannelOpusConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE.stub = true;

function __ZN6webrtc28AudioEncoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE(...args) {
  abort("missing function: _ZN6webrtc28AudioEncoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE");
}

__ZN6webrtc28AudioEncoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE.stub = true;

function __ZN6webrtc28AudioEncoderMultiChannelOpus16MakeAudioEncoderENS_34AudioEncoderMultiChannelOpusConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE(...args) {
  abort("missing function: _ZN6webrtc28AudioEncoderMultiChannelOpus16MakeAudioEncoderENS_34AudioEncoderMultiChannelOpusConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE");
}

__ZN6webrtc28AudioEncoderMultiChannelOpus16MakeAudioEncoderENS_34AudioEncoderMultiChannelOpusConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE.stub = true;

function __ZN6webrtc28AudioEncoderMultiChannelOpus17QueryAudioEncoderERKNS_34AudioEncoderMultiChannelOpusConfigE(...args) {
  abort("missing function: _ZN6webrtc28AudioEncoderMultiChannelOpus17QueryAudioEncoderERKNS_34AudioEncoderMultiChannelOpusConfigE");
}

__ZN6webrtc28AudioEncoderMultiChannelOpus17QueryAudioEncoderERKNS_34AudioEncoderMultiChannelOpusConfigE.stub = true;

function __ZN6webrtc28RtpHeaderExtensionCapabilityC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEENS_20RtpHeaderExtensionIdENS_23RtpTransceiverDirectionE(...args) {
  abort("missing function: _ZN6webrtc28RtpHeaderExtensionCapabilityC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEENS_20RtpHeaderExtensionIdENS_23RtpTransceiverDirectionE");
}

__ZN6webrtc28RtpHeaderExtensionCapabilityC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEENS_20RtpHeaderExtensionIdENS_23RtpTransceiverDirectionE.stub = true;

function __ZN6webrtc28RtpHeaderExtensionCapabilityD1Ev(...args) {
  abort("missing function: _ZN6webrtc28RtpHeaderExtensionCapabilityD1Ev");
}

__ZN6webrtc28RtpHeaderExtensionCapabilityD1Ev.stub = true;

function __ZN6webrtc29BuiltinAudioProcessingBuilder5BuildERKNS_11EnvironmentE(...args) {
  abort("missing function: _ZN6webrtc29BuiltinAudioProcessingBuilder5BuildERKNS_11EnvironmentE");
}

__ZN6webrtc29BuiltinAudioProcessingBuilder5BuildERKNS_11EnvironmentE.stub = true;

function __ZN6webrtc29ParseSdpForH264ProfileLevelIdERKNS_17CodecParameterMapE(...args) {
  abort("missing function: _ZN6webrtc29ParseSdpForH264ProfileLevelIdERKNS_17CodecParameterMapE");
}

__ZN6webrtc29ParseSdpForH264ProfileLevelIdERKNS_17CodecParameterMapE.stub = true;

function __ZN6webrtc32SocketAddressFromSockAddrStorageERK16sockaddr_storagePNS_13SocketAddressE(...args) {
  abort("missing function: _ZN6webrtc32SocketAddressFromSockAddrStorageERK16sockaddr_storagePNS_13SocketAddressE");
}

__ZN6webrtc32SocketAddressFromSockAddrStorageERK16sockaddr_storagePNS_13SocketAddressE.stub = true;

function __ZN6webrtc33CreateNeuralResidualEchoEstimatorEPKN6tflite4impl15FlatBufferModelEPKNS0_10OpResolverE(...args) {
  abort("missing function: _ZN6webrtc33CreateNeuralResidualEchoEstimatorEPKN6tflite4impl15FlatBufferModelEPKNS0_10OpResolverE");
}

__ZN6webrtc33CreateNeuralResidualEchoEstimatorEPKN6tflite4impl15FlatBufferModelEPKNS0_10OpResolverE.stub = true;

function __ZN6webrtc33PeerConnectionFactoryDependenciesC1EOS0_(...args) {
  abort("missing function: _ZN6webrtc33PeerConnectionFactoryDependenciesC1EOS0_");
}

__ZN6webrtc33PeerConnectionFactoryDependenciesC1EOS0_.stub = true;

function __ZN6webrtc33PeerConnectionFactoryDependenciesC1Ev(...args) {
  abort("missing function: _ZN6webrtc33PeerConnectionFactoryDependenciesC1Ev");
}

__ZN6webrtc33PeerConnectionFactoryDependenciesC1Ev.stub = true;

function __ZN6webrtc33PeerConnectionFactoryDependenciesD1Ev(...args) {
  abort("missing function: _ZN6webrtc33PeerConnectionFactoryDependenciesD1Ev");
}

__ZN6webrtc33PeerConnectionFactoryDependenciesD1Ev.stub = true;

function __ZN6webrtc34CreateModularPeerConnectionFactoryENS_33PeerConnectionFactoryDependenciesE(...args) {
  abort("missing function: _ZN6webrtc34CreateModularPeerConnectionFactoryENS_33PeerConnectionFactoryDependenciesE");
}

__ZN6webrtc34CreateModularPeerConnectionFactoryENS_33PeerConnectionFactoryDependenciesE.stub = true;

function __ZN6webrtc36CreateH264ConstrainedBaselineProfileERKNS_14SdpVideoFormatE(...args) {
  abort("missing function: _ZN6webrtc36CreateH264ConstrainedBaselineProfileERKNS_14SdpVideoFormatE");
}

__ZN6webrtc36CreateH264ConstrainedBaselineProfileERKNS_14SdpVideoFormatE.stub = true;

function __ZN6webrtc38CreateNeuralResidualEchoEstimatorAsyncERKNS_11EnvironmentENS_13scoped_refptrINS_17TfliteModelHandleEEENSt3__210unique_ptrIN6tflite10OpResolverENS6_14default_deleteIS9_EEEE(...args) {
  abort("missing function: _ZN6webrtc38CreateNeuralResidualEchoEstimatorAsyncERKNS_11EnvironmentENS_13scoped_refptrINS_17TfliteModelHandleEEENSt3__210unique_ptrIN6tflite10OpResolverENS6_14default_deleteIS9_EEEE");
}

__ZN6webrtc38CreateNeuralResidualEchoEstimatorAsyncERKNS_11EnvironmentENS_13scoped_refptrINS_17TfliteModelHandleEEENSt3__210unique_ptrIN6tflite10OpResolverENS6_14default_deleteIS9_EEEE.stub = true;

function __ZN6webrtc41CreateVideoDecoderSoftwareFallbackWrapperERKNS_11EnvironmentENSt3__210unique_ptrINS_12VideoDecoderENS3_14default_deleteIS5_EEEES8_(...args) {
  abort("missing function: _ZN6webrtc41CreateVideoDecoderSoftwareFallbackWrapperERKNS_11EnvironmentENSt3__210unique_ptrINS_12VideoDecoderENS3_14default_deleteIS5_EEEES8_");
}

__ZN6webrtc41CreateVideoDecoderSoftwareFallbackWrapperERKNS_11EnvironmentENSt3__210unique_ptrINS_12VideoDecoderENS3_14default_deleteIS5_EEEES8_.stub = true;

function __ZN6webrtc4H26413ParseNaluTypeEh(...args) {
  abort("missing function: _ZN6webrtc4H26413ParseNaluTypeEh");
}

__ZN6webrtc4H26413ParseNaluTypeEh.stub = true;

function __ZN6webrtc4H26415FindNaluIndicesENSt3__24spanIKhLm4294967295EEE(...args) {
  abort("missing function: _ZN6webrtc4H26415FindNaluIndicesENSt3__24spanIKhLm4294967295EEE");
}

__ZN6webrtc4H26415FindNaluIndicesENSt3__24spanIKhLm4294967295EEE.stub = true;

function __ZN6webrtc51AddH264ConstrainedBaselineProfileToSupportedFormatsEPNSt3__26vectorINS_14SdpVideoFormatENS0_9allocatorIS2_EEEE(...args) {
  abort("missing function: _ZN6webrtc51AddH264ConstrainedBaselineProfileToSupportedFormatsEPNSt3__26vectorINS_14SdpVideoFormatENS0_9allocatorIS2_EEEE");
}

__ZN6webrtc51AddH264ConstrainedBaselineProfileToSupportedFormatsEPNSt3__26vectorINS_14SdpVideoFormatENS0_9allocatorIS2_EEEE.stub = true;

function __ZN6webrtc5Clock16GetRealTimeClockEv(...args) {
  abort("missing function: _ZN6webrtc5Clock16GetRealTimeClockEv");
}

__ZN6webrtc5Clock16GetRealTimeClockEv.stub = true;

function __ZN6webrtc6Thread13UnwrapCurrentEv(...args) {
  abort("missing function: _ZN6webrtc6Thread13UnwrapCurrentEv");
}

__ZN6webrtc6Thread13UnwrapCurrentEv.stub = true;

function __ZN6webrtc6Thread15SafeWrapCurrentEv(...args) {
  abort("missing function: _ZN6webrtc6Thread15SafeWrapCurrentEv");
}

__ZN6webrtc6Thread15SafeWrapCurrentEv.stub = true;

function __ZN6webrtc6Thread30IsProcessingMessagesForTestingEv(...args) {
  abort("missing function: _ZN6webrtc6Thread30IsProcessingMessagesForTestingEv");
}

__ZN6webrtc6Thread30IsProcessingMessagesForTestingEv.stub = true;

function __ZN6webrtc6Thread6DeleteEv(...args) {
  abort("missing function: _ZN6webrtc6Thread6DeleteEv");
}

__ZN6webrtc6Thread6DeleteEv.stub = true;

function __ZN6webrtc6ThreadC2ENSt3__210unique_ptrINS_12SocketServerENS1_14default_deleteIS3_EEEE(...args) {
  abort("missing function: _ZN6webrtc6ThreadC2ENSt3__210unique_ptrINS_12SocketServerENS1_14default_deleteIS3_EEEE");
}

__ZN6webrtc6ThreadC2ENSt3__210unique_ptrINS_12SocketServerENS1_14default_deleteIS3_EEEE.stub = true;

function __ZN6webrtc6ThreadD2Ev(...args) {
  abort("missing function: _ZN6webrtc6ThreadD2Ev");
}

__ZN6webrtc6ThreadD2Ev.stub = true;

function __ZN6webrtc7NetworkD1Ev(...args) {
  abort("missing function: _ZN6webrtc7NetworkD1Ev");
}

__ZN6webrtc7NetworkD1Ev.stub = true;

function __ZN6webrtc8ResourceC2Ev(...args) {
  abort("missing function: _ZN6webrtc8ResourceC2Ev");
}

__ZN6webrtc8ResourceC2Ev.stub = true;

function __ZN6webrtc8ResourceD2Ev(...args) {
  abort("missing function: _ZN6webrtc8ResourceD2Ev");
}

__ZN6webrtc8ResourceD2Ev.stub = true;

function __ZN6webrtc8RtpCodecC1ERKS0_(...args) {
  abort("missing function: _ZN6webrtc8RtpCodecC1ERKS0_");
}

__ZN6webrtc8RtpCodecC1ERKS0_.stub = true;

function __ZN6webrtc8RtpCodecC1Ev(...args) {
  abort("missing function: _ZN6webrtc8RtpCodecC1Ev");
}

__ZN6webrtc8RtpCodecC1Ev.stub = true;

function __ZN6webrtc8RtpCodecC2ERKS0_(...args) {
  abort("missing function: _ZN6webrtc8RtpCodecC2ERKS0_");
}

__ZN6webrtc8RtpCodecC2ERKS0_.stub = true;

function __ZN6webrtc8RtpCodecD1Ev(...args) {
  abort("missing function: _ZN6webrtc8RtpCodecD1Ev");
}

__ZN6webrtc8RtpCodecD1Ev.stub = true;

function __ZN6webrtc8ToStringENS_12RTCErrorTypeE(...args) {
  abort("missing function: _ZN6webrtc8ToStringENS_12RTCErrorTypeE");
}

__ZN6webrtc8ToStringENS_12RTCErrorTypeE.stub = true;

function __ZN6webrtc9Candidate20ParseCandidateStringENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE(...args) {
  abort("missing function: _ZN6webrtc9Candidate20ParseCandidateStringENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE");
}

__ZN6webrtc9Candidate20ParseCandidateStringENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE.stub = true;

function __ZN6webrtc9Candidate6AssignERNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEENS1_17basic_string_viewIcS4_EE(...args) {
  abort("missing function: _ZN6webrtc9Candidate6AssignERNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEENS1_17basic_string_viewIcS4_EE");
}

__ZN6webrtc9Candidate6AssignERNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEENS1_17basic_string_viewIcS4_EE.stub = true;

function __ZN6webrtc9CandidateC1Ev(...args) {
  abort("missing function: _ZN6webrtc9CandidateC1Ev");
}

__ZN6webrtc9CandidateC1Ev.stub = true;

function __ZN6webrtc9KeyParams3RSAEii(...args) {
  abort("missing function: _ZN6webrtc9KeyParams3RSAEii");
}

__ZN6webrtc9KeyParams3RSAEii.stub = true;

function __ZN6webrtc9KeyParams5ECDSAENS_7ECCurveE(...args) {
  abort("missing function: _ZN6webrtc9KeyParams5ECDSAENS_7ECCurveE");
}

__ZN6webrtc9KeyParams5ECDSAENS_7ECCurveE.stub = true;

function __ZN6webrtc9SpsParser8ParseSpsENSt3__24spanIKhLm4294967295EEE(...args) {
  abort("missing function: _ZN6webrtc9SpsParser8ParseSpsENSt3__24spanIKhLm4294967295EEE");
}

__ZN6webrtc9SpsParser8ParseSpsENSt3__24spanIKhLm4294967295EEE.stub = true;

function __ZN6webrtc9SpsParser8SpsStateD1Ev(...args) {
  abort("missing function: _ZN6webrtc9SpsParser8SpsStateD1Ev");
}

__ZN6webrtc9SpsParser8SpsStateD1Ev.stub = true;

function __ZNK6tflite17MutableOpResolver24MayContainUserDefinedOpsEv(...args) {
  abort("missing function: _ZNK6tflite17MutableOpResolver24MayContainUserDefinedOpsEv");
}

__ZNK6tflite17MutableOpResolver24MayContainUserDefinedOpsEv.stub = true;

function __ZNK6tflite17MutableOpResolver6FindOpENS_15BuiltinOperatorEi(...args) {
  abort("missing function: _ZNK6tflite17MutableOpResolver6FindOpENS_15BuiltinOperatorEi");
}

__ZNK6tflite17MutableOpResolver6FindOpENS_15BuiltinOperatorEi.stub = true;

function __ZNK6tflite17MutableOpResolver6FindOpEPKci(...args) {
  abort("missing function: _ZNK6tflite17MutableOpResolver6FindOpEPKci");
}

__ZNK6tflite17MutableOpResolver6FindOpEPKci.stub = true;

function __ZNK6webrtc10ColorSpace5rangeEv(...args) {
  abort("missing function: _ZNK6webrtc10ColorSpace5rangeEv");
}

__ZNK6webrtc10ColorSpace5rangeEv.stub = true;

function __ZNK6webrtc10ColorSpace6matrixEv(...args) {
  abort("missing function: _ZNK6webrtc10ColorSpace6matrixEv");
}

__ZNK6webrtc10ColorSpace6matrixEv.stub = true;

function __ZNK6webrtc10ColorSpace8AsStringEv(...args) {
  abort("missing function: _ZNK6webrtc10ColorSpace8AsStringEv");
}

__ZNK6webrtc10ColorSpace8AsStringEv.stub = true;

function __ZNK6webrtc10ColorSpace8transferEv(...args) {
  abort("missing function: _ZNK6webrtc10ColorSpace8transferEv");
}

__ZNK6webrtc10ColorSpace8transferEv.stub = true;

function __ZNK6webrtc10ColorSpace9primariesEv(...args) {
  abort("missing function: _ZNK6webrtc10ColorSpace9primariesEv");
}

__ZNK6webrtc10ColorSpace9primariesEv.stub = true;

function __ZNK6webrtc10VideoCodec19GetFrameDropEnabledEv(...args) {
  abort("missing function: _ZNK6webrtc10VideoCodec19GetFrameDropEnabledEv");
}

__ZNK6webrtc10VideoCodec19GetFrameDropEnabledEv.stub = true;

function __ZNK6webrtc10VideoCodec3VP9Ev(...args) {
  abort("missing function: _ZNK6webrtc10VideoCodec3VP9Ev");
}

__ZNK6webrtc10VideoCodec3VP9Ev.stub = true;

function __ZNK6webrtc10VideoFrame14render_time_msEv(...args) {
  abort("missing function: _ZNK6webrtc10VideoFrame14render_time_msEv");
}

__ZNK6webrtc10VideoFrame14render_time_msEv.stub = true;

function __ZNK6webrtc10VideoFrame18video_frame_bufferEv(...args) {
  abort("missing function: _ZNK6webrtc10VideoFrame18video_frame_bufferEv");
}

__ZNK6webrtc10VideoFrame18video_frame_bufferEv.stub = true;

function __ZNK6webrtc10VideoFrame4sizeEv(...args) {
  abort("missing function: _ZNK6webrtc10VideoFrame4sizeEv");
}

__ZNK6webrtc10VideoFrame4sizeEv.stub = true;

function __ZNK6webrtc11ContentInfo17media_descriptionEv(...args) {
  abort("missing function: _ZNK6webrtc11ContentInfo17media_descriptionEv");
}

__ZNK6webrtc11ContentInfo17media_descriptionEv.stub = true;

function __ZNK6webrtc12EncodedImage21SpatialLayerFrameSizeEi(...args) {
  abort("missing function: _ZNK6webrtc12EncodedImage21SpatialLayerFrameSizeEi");
}

__ZNK6webrtc12EncodedImage21SpatialLayerFrameSizeEi.stub = true;

function __ZNK6webrtc12IceCandidate8ToStringEv(...args) {
  abort("missing function: _ZNK6webrtc12IceCandidate8ToStringEv");
}

__ZNK6webrtc12IceCandidate8ToStringEv.stub = true;

function __ZNK6webrtc12VideoAdapter15GetMaxFramerateEv(...args) {
  abort("missing function: _ZNK6webrtc12VideoAdapter15GetMaxFramerateEv");
}

__ZNK6webrtc12VideoAdapter15GetMaxFramerateEv.stub = true;

function __ZNK6webrtc12VideoAdapter15GetTargetPixelsEv(...args) {
  abort("missing function: _ZNK6webrtc12VideoAdapter15GetTargetPixelsEv");
}

__ZNK6webrtc12VideoAdapter15GetTargetPixelsEv.stub = true;

function __ZNK6webrtc12VideoDecoder18ImplementationNameEv(...args) {
  abort("missing function: _ZNK6webrtc12VideoDecoder18ImplementationNameEv");
}

__ZNK6webrtc12VideoDecoder18ImplementationNameEv.stub = true;

function __ZNK6webrtc13SocketAddress12IsLoopbackIPEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress12IsLoopbackIPEv");
}

__ZNK6webrtc13SocketAddress12IsLoopbackIPEv.stub = true;

function __ZNK6webrtc13SocketAddress14IsUnresolvedIPEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress14IsUnresolvedIPEv");
}

__ZNK6webrtc13SocketAddress14IsUnresolvedIPEv.stub = true;

function __ZNK6webrtc13SocketAddress15HostAsURIStringEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress15HostAsURIStringEv");
}

__ZNK6webrtc13SocketAddress15HostAsURIStringEv.stub = true;

function __ZNK6webrtc13SocketAddress16GetIPAddressTypeEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress16GetIPAddressTypeEv");
}

__ZNK6webrtc13SocketAddress16GetIPAddressTypeEv.stub = true;

function __ZNK6webrtc13SocketAddress17ToSockAddrStorageEP16sockaddr_storage(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress17ToSockAddrStorageEP16sockaddr_storage");
}

__ZNK6webrtc13SocketAddress17ToSockAddrStorageEP16sockaddr_storage.stub = true;

function __ZNK6webrtc13SocketAddress4portEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress4portEv");
}

__ZNK6webrtc13SocketAddress4portEv.stub = true;

function __ZNK6webrtc13SocketAddress5IsNilEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress5IsNilEv");
}

__ZNK6webrtc13SocketAddress5IsNilEv.stub = true;

function __ZNK6webrtc13SocketAddress6ipaddrEv(...args) {
  abort("missing function: _ZNK6webrtc13SocketAddress6ipaddrEv");
}

__ZNK6webrtc13SocketAddress6ipaddrEv.stub = true;

function __ZNK6webrtc14NetworkManager16GetMdnsResponderEv(...args) {
  abort("missing function: _ZNK6webrtc14NetworkManager16GetMdnsResponderEv");
}

__ZNK6webrtc14NetworkManager16GetMdnsResponderEv.stub = true;

function __ZNK6webrtc14RTCCertificate17GetSSLCertificateEv(...args) {
  abort("missing function: _ZNK6webrtc14RTCCertificate17GetSSLCertificateEv");
}

__ZNK6webrtc14RTCCertificate17GetSSLCertificateEv.stub = true;

function __ZNK6webrtc14RTCCertificate5ToPEMEv(...args) {
  abort("missing function: _ZNK6webrtc14RTCCertificate5ToPEMEv");
}

__ZNK6webrtc14RTCCertificate5ToPEMEv.stub = true;

function __ZNK6webrtc14RTCCertificate7ExpiresEv(...args) {
  abort("missing function: _ZNK6webrtc14RTCCertificate7ExpiresEv");
}

__ZNK6webrtc14RTCCertificate7ExpiresEv.stub = true;

function __ZNK6webrtc14RTCStatsReport13ConstIteratordeEv(...args) {
  abort("missing function: _ZNK6webrtc14RTCStatsReport13ConstIteratordeEv");
}

__ZNK6webrtc14RTCStatsReport13ConstIteratordeEv.stub = true;

function __ZNK6webrtc14RTCStatsReport13ConstIteratorneERKS1_(...args) {
  abort("missing function: _ZNK6webrtc14RTCStatsReport13ConstIteratorneERKS1_");
}

__ZNK6webrtc14RTCStatsReport13ConstIteratorneERKS1_.stub = true;

function __ZNK6webrtc14RTCStatsReport3GetERKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE(...args) {
  abort("missing function: _ZNK6webrtc14RTCStatsReport3GetERKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE");
}

__ZNK6webrtc14RTCStatsReport3GetERKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE.stub = true;

function __ZNK6webrtc14RTCStatsReport3endEv(...args) {
  abort("missing function: _ZNK6webrtc14RTCStatsReport3endEv");
}

__ZNK6webrtc14RTCStatsReport3endEv.stub = true;

function __ZNK6webrtc14RTCStatsReport5beginEv(...args) {
  abort("missing function: _ZNK6webrtc14RTCStatsReport5beginEv");
}

__ZNK6webrtc14RTCStatsReport5beginEv.stub = true;

function __ZNK6webrtc14SSLCertificate8GetStatsEv(...args) {
  abort("missing function: _ZNK6webrtc14SSLCertificate8GetStatsEv");
}

__ZNK6webrtc14SSLCertificate8GetStatsEv.stub = true;

function __ZNK6webrtc14SdpVideoFormat11IsSameCodecERKS0_(...args) {
  abort("missing function: _ZNK6webrtc14SdpVideoFormat11IsSameCodecERKS0_");
}

__ZNK6webrtc14SdpVideoFormat11IsSameCodecERKS0_.stub = true;

function __ZNK6webrtc14SdpVideoFormat13IsCodecInListENSt3__24spanIKS0_Lm4294967295EEE(...args) {
  abort("missing function: _ZNK6webrtc14SdpVideoFormat13IsCodecInListENSt3__24spanIKS0_Lm4294967295EEE");
}

__ZNK6webrtc14SdpVideoFormat13IsCodecInListENSt3__24spanIKS0_Lm4294967295EEE.stub = true;

function __ZNK6webrtc16VideoFrameBuffer22storage_representationEv(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer22storage_representationEv");
}

__ZNK6webrtc16VideoFrameBuffer22storage_representationEv.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetI010Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetI010Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetI010Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetI210Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetI210Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetI210Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetI410Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetI410Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetI410Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetI420Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetI420Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetI420Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetI422Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetI422Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetI422Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetI444Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetI444Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetI444Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer7GetNV12Ev(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer7GetNV12Ev");
}

__ZNK6webrtc16VideoFrameBuffer7GetNV12Ev.stub = true;

function __ZNK6webrtc16VideoFrameBuffer8GetI420AEv(...args) {
  abort("missing function: _ZNK6webrtc16VideoFrameBuffer8GetI420AEv");
}

__ZNK6webrtc16VideoFrameBuffer8GetI420AEv.stub = true;

function __ZNK6webrtc18BasicPortAllocator22MdnsObfuscationEnabledEv(...args) {
  abort("missing function: _ZNK6webrtc18BasicPortAllocator22MdnsObfuscationEnabledEv");
}

__ZNK6webrtc18BasicPortAllocator22MdnsObfuscationEnabledEv.stub = true;

function __ZNK6webrtc18EnvironmentFactory6CreateEv(...args) {
  abort("missing function: _ZNK6webrtc18EnvironmentFactory6CreateEv");
}

__ZNK6webrtc18EnvironmentFactory6CreateEv.stub = true;

function __ZNK6webrtc18NetworkManagerBase11GetNetworksEv(...args) {
  abort("missing function: _ZNK6webrtc18NetworkManagerBase11GetNetworksEv");
}

__ZNK6webrtc18NetworkManagerBase11GetNetworksEv.stub = true;

function __ZNK6webrtc18NetworkManagerBase13CreateNetworkENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEES5_RKNS_9IPAddressEiNS_11AdapterTypeE(...args) {
  abort("missing function: _ZNK6webrtc18NetworkManagerBase13CreateNetworkENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEES5_RKNS_9IPAddressEiNS_11AdapterTypeE");
}

__ZNK6webrtc18NetworkManagerBase13CreateNetworkENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEES5_RKNS_9IPAddressEiNS_11AdapterTypeE.stub = true;

function __ZNK6webrtc18NetworkManagerBase22GetDefaultLocalAddressEiPNS_9IPAddressE(...args) {
  abort("missing function: _ZNK6webrtc18NetworkManagerBase22GetDefaultLocalAddressEiPNS_9IPAddressE");
}

__ZNK6webrtc18NetworkManagerBase22GetDefaultLocalAddressEiPNS_9IPAddressE.stub = true;

function __ZNK6webrtc18NetworkManagerBase22enumeration_permissionEv(...args) {
  abort("missing function: _ZNK6webrtc18NetworkManagerBase22enumeration_permissionEv");
}

__ZNK6webrtc18NetworkManagerBase22enumeration_permissionEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata10GetFrameIdEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata10GetFrameIdEv");
}

__ZNK6webrtc18VideoFrameMetadata10GetFrameIdEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata15GetDependenciesEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata15GetDependenciesEv");
}

__ZNK6webrtc18VideoFrameMetadata15GetDependenciesEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata15GetSpatialIndexEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata15GetSpatialIndexEv");
}

__ZNK6webrtc18VideoFrameMetadata15GetSpatialIndexEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata16GetTemporalIndexEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata16GetTemporalIndexEv");
}

__ZNK6webrtc18VideoFrameMetadata16GetTemporalIndexEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata7GetSsrcEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata7GetSsrcEv");
}

__ZNK6webrtc18VideoFrameMetadata7GetSsrcEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata8GetCsrcsEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata8GetCsrcsEv");
}

__ZNK6webrtc18VideoFrameMetadata8GetCsrcsEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata8GetWidthEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata8GetWidthEv");
}

__ZNK6webrtc18VideoFrameMetadata8GetWidthEv.stub = true;

function __ZNK6webrtc18VideoFrameMetadata9GetHeightEv(...args) {
  abort("missing function: _ZNK6webrtc18VideoFrameMetadata9GetHeightEv");
}

__ZNK6webrtc18VideoFrameMetadata9GetHeightEv.stub = true;

function __ZNK6webrtc19I420BufferInterface11ChromaWidthEv(...args) {
  abort("missing function: _ZNK6webrtc19I420BufferInterface11ChromaWidthEv");
}

__ZNK6webrtc19I420BufferInterface11ChromaWidthEv.stub = true;

function __ZNK6webrtc19I420BufferInterface12ChromaHeightEv(...args) {
  abort("missing function: _ZNK6webrtc19I420BufferInterface12ChromaHeightEv");
}

__ZNK6webrtc19I420BufferInterface12ChromaHeightEv.stub = true;

function __ZNK6webrtc19I420BufferInterface4typeEv(...args) {
  abort("missing function: _ZNK6webrtc19I420BufferInterface4typeEv");
}

__ZNK6webrtc19I420BufferInterface4typeEv.stub = true;

function __ZNK6webrtc19I420BufferInterface7GetI420Ev(...args) {
  abort("missing function: _ZNK6webrtc19I420BufferInterface7GetI420Ev");
}

__ZNK6webrtc19I420BufferInterface7GetI420Ev.stub = true;

function __ZNK6webrtc19NV12BufferInterface11ChromaWidthEv(...args) {
  abort("missing function: _ZNK6webrtc19NV12BufferInterface11ChromaWidthEv");
}

__ZNK6webrtc19NV12BufferInterface11ChromaWidthEv.stub = true;

function __ZNK6webrtc19NV12BufferInterface12ChromaHeightEv(...args) {
  abort("missing function: _ZNK6webrtc19NV12BufferInterface12ChromaHeightEv");
}

__ZNK6webrtc19NV12BufferInterface12ChromaHeightEv.stub = true;

function __ZNK6webrtc19NV12BufferInterface4typeEv(...args) {
  abort("missing function: _ZNK6webrtc19NV12BufferInterface4typeEv");
}

__ZNK6webrtc19NV12BufferInterface4typeEv.stub = true;

function __ZNK6webrtc20I420ABufferInterface4typeEv(...args) {
  abort("missing function: _ZNK6webrtc20I420ABufferInterface4typeEv");
}

__ZNK6webrtc20I420ABufferInterface4typeEv.stub = true;

function __ZNK6webrtc22InternalDecoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatEbNSt3__28optionalINS_10ResolutionEEE(...args) {
  abort("missing function: _ZNK6webrtc22InternalDecoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatEbNSt3__28optionalINS_10ResolutionEEE");
}

__ZNK6webrtc22InternalDecoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatEbNSt3__28optionalINS_10ResolutionEEE.stub = true;

function __ZNK6webrtc22InternalDecoderFactory19GetSupportedFormatsEv(...args) {
  abort("missing function: _ZNK6webrtc22InternalDecoderFactory19GetSupportedFormatsEv");
}

__ZNK6webrtc22InternalDecoderFactory19GetSupportedFormatsEv.stub = true;

function __ZNK6webrtc22InternalEncoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatENSt3__28optionalINS4_12basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEEEENS5_INS_10ResolutionEEE(...args) {
  abort("missing function: _ZNK6webrtc22InternalEncoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatENSt3__28optionalINS4_12basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEEEENS5_INS_10ResolutionEEE");
}

__ZNK6webrtc22InternalEncoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatENSt3__28optionalINS4_12basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEEEENS5_INS_10ResolutionEEE.stub = true;

function __ZNK6webrtc22InternalEncoderFactory19GetSupportedFormatsEv(...args) {
  abort("missing function: _ZNK6webrtc22InternalEncoderFactory19GetSupportedFormatsEv");
}

__ZNK6webrtc22InternalEncoderFactory19GetSupportedFormatsEv.stub = true;

function __ZNK6webrtc22VideoBitrateAllocation10GetBitrateEmm(...args) {
  abort("missing function: _ZNK6webrtc22VideoBitrateAllocation10GetBitrateEmm");
}

__ZNK6webrtc22VideoBitrateAllocation10GetBitrateEmm.stub = true;

function __ZNK6webrtc22VideoBitrateAllocation8ToStringEv(...args) {
  abort("missing function: _ZNK6webrtc22VideoBitrateAllocation8ToStringEv");
}

__ZNK6webrtc22VideoBitrateAllocation8ToStringEv.stub = true;

function __ZNK6webrtc23SimulcastToSvcConverter9GetConfigEv(...args) {
  abort("missing function: _ZNK6webrtc23SimulcastToSvcConverter9GetConfigEv");
}

__ZNK6webrtc23SimulcastToSvcConverter9GetConfigEv.stub = true;

function __ZNK6webrtc27SessionDescriptionInterface5CloneEv(...args) {
  abort("missing function: _ZNK6webrtc27SessionDescriptionInterface5CloneEv");
}

__ZNK6webrtc27SessionDescriptionInterface5CloneEv.stub = true;

function __ZNK6webrtc27SessionDescriptionInterface8ToStringEv(...args) {
  abort("missing function: _ZNK6webrtc27SessionDescriptionInterface8ToStringEv");
}

__ZNK6webrtc27SessionDescriptionInterface8ToStringEv.stub = true;

function __ZNK6webrtc7Network5CloneEv(...args) {
  abort("missing function: _ZNK6webrtc7Network5CloneEv");
}

__ZNK6webrtc7Network5CloneEv.stub = true;

function __ZNK6webrtc8RTCError7messageEv(...args) {
  abort("missing function: _ZNK6webrtc8RTCError7messageEv");
}

__ZNK6webrtc8RTCError7messageEv.stub = true;

function __ZNK6webrtc8RTCStats10AttributesEv(...args) {
  abort("missing function: _ZNK6webrtc8RTCStats10AttributesEv");
}

__ZNK6webrtc8RTCStats10AttributesEv.stub = true;

function __ZNK6webrtc8RtpCodec9mime_typeEv(...args) {
  abort("missing function: _ZNK6webrtc8RtpCodec9mime_typeEv");
}

__ZNK6webrtc8RtpCodec9mime_typeEv.stub = true;

function __ZNK6webrtc9Attribute4nameEv(...args) {
  abort("missing function: _ZNK6webrtc9Attribute4nameEv");
}

__ZNK6webrtc9Attribute4nameEv.stub = true;

function __ZNK6webrtc9Attribute8ToStringEv(...args) {
  abort("missing function: _ZNK6webrtc9Attribute8ToStringEv");
}

__ZNK6webrtc9Attribute8ToStringEv.stub = true;

function __ZNK6webrtc9Attribute9has_valueEv(...args) {
  abort("missing function: _ZNK6webrtc9Attribute9has_valueEv");
}

__ZNK6webrtc9Attribute9has_valueEv.stub = true;

function __ZNK6webrtc9Candidate20ToCandidateAttributeEb(...args) {
  abort("missing function: _ZNK6webrtc9Candidate20ToCandidateAttributeEb");
}

__ZNK6webrtc9Candidate20ToCandidateAttributeEb.stub = true;

function __ZNK6webrtc9Candidate9type_nameEv(...args) {
  abort("missing function: _ZNK6webrtc9Candidate9type_nameEv");
}

__ZNK6webrtc9Candidate9type_nameEv.stub = true;

function __ZNK6webrtc9IPAddress17ToSensitiveStringEv(...args) {
  abort("missing function: _ZNK6webrtc9IPAddress17ToSensitiveStringEv");
}

__ZNK6webrtc9IPAddress17ToSensitiveStringEv.stub = true;

function __ZNK6webrtc9IPAddress5IsNilEv(...args) {
  abort("missing function: _ZNK6webrtc9IPAddress5IsNilEv");
}

__ZNK6webrtc9IPAddress5IsNilEv.stub = true;

function __ZNK6webrtc9IPAddress8ToStringEv(...args) {
  abort("missing function: _ZNK6webrtc9IPAddress8ToStringEv");
}

__ZNK6webrtc9IPAddress8ToStringEv.stub = true;

function __ZNK6webrtc9KeyParams10rsa_paramsEv(...args) {
  abort("missing function: _ZNK6webrtc9KeyParams10rsa_paramsEv");
}

__ZNK6webrtc9KeyParams10rsa_paramsEv.stub = true;

function __ZNK6webrtc9KeyParams7IsValidEv(...args) {
  abort("missing function: _ZNK6webrtc9KeyParams7IsValidEv");
}

__ZNK6webrtc9KeyParams7IsValidEv.stub = true;

function __ZThn4_NK6webrtc14NetworkManager16GetMdnsResponderEv(...args) {
  abort("missing function: _ZThn4_NK6webrtc14NetworkManager16GetMdnsResponderEv");
}

__ZThn4_NK6webrtc14NetworkManager16GetMdnsResponderEv.stub = true;

function __ZThn8_N6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE(...args) {
  abort("missing function: _ZThn8_N6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE");
}

__ZThn8_N6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE.stub = true;

function __ZThn8_N6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE(...args) {
  abort("missing function: _ZThn8_N6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE");
}

__ZThn8_N6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE.stub = true;

var ___call_sighandler = (fp, sig) => getWasmTableEntry(fp)(sig);

function pthreadCreateProxied(pthread_ptr, attr, startRoutine, arg) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(2, 0, 1, pthread_ptr, attr, startRoutine, arg);
  return ___pthread_create_js(pthread_ptr, attr, startRoutine, arg);
}

var _emscripten_has_threading_support = () => !!globalThis.SharedArrayBuffer;

var ___pthread_create_js = (pthread_ptr, attr, startRoutine, arg) => {
  if (!_emscripten_has_threading_support()) {
    return EAGAIN;
  }
  // List of JS objects that will transfer ownership to the Worker hosting the thread
  var transferList = [];
  var error = 0;
  // Synchronously proxy the thread creation to main thread if possible. If we
  // need to transfer ownership of objects, then proxy asynchronously via
  // postMessage.
  if (ENVIRONMENT_IS_PTHREAD && (!transferList.length || error)) {
    return pthreadCreateProxied(pthread_ptr, attr, startRoutine, arg);
  }
  // If on the main thread, and accessing Canvas/OffscreenCanvas failed, abort
  // with the detected error.
  if (error) return error;
  var threadParams = {
    startRoutine,
    pthread_ptr,
    arg,
    transferList
  };
  if (ENVIRONMENT_IS_PTHREAD) {
    // The prepopulated pool of web workers that can host pthreads is stored
    // in the main JS thread. Therefore if a pthread is attempting to spawn a
    // new thread, the thread creation must be deferred to the main JS thread.
    threadParams.cmd = CMD_SPAWN_THREAD;
    postMessage(threadParams, transferList);
    // When we defer thread creation this way, we have no way to detect thread
    // creation synchronously today, so we have to assume success and return 0.
    return 0;
  }
  // We are the main thread, so we have the pthread warmup pool in this
  // thread and can fire off JS thread creation directly ourselves.
  return spawnThread(threadParams);
};

const EACCES = 2;

const EBADF = 8;

const EBUSY = 10;

const EEXIST = 20;

const EFBIG = 22;

const EINVAL = 28;

const EIO = 29;

const EISDIR = 31;

const ELOOP = 32;

const EMFILE = 33;

const EMLINK = 34;

const ENODEV = 43;

const ENOENT = 44;

const ENOMEM = 48;

const ENOSYS = 52;

const ENOTDIR = 54;

const ENOTEMPTY = 55;

const ENOTTY = 59;

const EPERM = 63;

const ESPIPE = 70;

const EXDEV = 75;

const FS_MAX_OPEN_FDS = 4096;

var FS_createDataFile = (...args) => FS.createDataFile(...args);

var preloadPlugins = [];

var FS_handledByPreloadPlugin = async (byteArray, fullname) => {
  // Ensure plugins are ready.
  if (typeof Browser !== "undefined") Browser.init();
  for (var plugin of preloadPlugins) {
    if (plugin["canHandle"](fullname)) {
      return plugin["handle"](byteArray, fullname);
    }
  }
  // If no plugin handled this file then return the original/unmodified
  // byteArray.
  return byteArray;
};

var PATH = {
  isAbs: path => path.charAt(0) === "/",
  splitPath: filename => {
    var splitPathRe = /^(\/?|)([\s\S]*?)((?:\.{1,2}|[^\/]+?|)(\.[^.\/]*|))(?:[\/]*)$/;
    return splitPathRe.exec(filename).slice(1);
  },
  normalizeArray: (parts, allowAboveRoot) => {
    // if the path tries to go above the root, `up` ends up > 0
    var up = 0;
    for (var i = parts.length - 1; i >= 0; i--) {
      var last = parts[i];
      if (last === ".") {
        parts.splice(i, 1);
      } else if (last === "..") {
        parts.splice(i, 1);
        up++;
      } else if (up) {
        parts.splice(i, 1);
        up--;
      }
    }
    // if the path is allowed to go above the root, restore leading ..s
    if (allowAboveRoot) {
      for (;up; up--) {
        parts.unshift("..");
      }
    }
    return parts;
  },
  normalize: path => {
    var isAbsolute = PATH.isAbs(path), trailingSlash = path.slice(-1) === "/";
    // Normalize the path
    path = PATH.normalizeArray(path.split("/").filter(p => !!p), !isAbsolute).join("/");
    if (!path && !isAbsolute) {
      path = ".";
    }
    if (path && trailingSlash) {
      path += "/";
    }
    return (isAbsolute ? "/" : "") + path;
  },
  dirname: path => {
    var result = PATH.splitPath(path), root = result[0], dir = result[1];
    if (!root && !dir) {
      // No dirname whatsoever
      return ".";
    }
    if (dir) {
      // It has a dirname, strip trailing slash
      dir = dir.slice(0, -1);
    }
    return root + dir;
  },
  basename: path => path && path.match(/([^\/]+|\/)\/*$/)[1],
  join: (...paths) => PATH.normalize(paths.join("/")),
  join2: (l, r) => PATH.normalize(l + "/" + r)
};

var PATH_FS = {
  resolve: (...args) => {
    var resolvedPath = "", resolvedAbsolute = false;
    for (var i = args.length - 1; i >= -1 && !resolvedAbsolute; i--) {
      var path = (i >= 0) ? args[i] : FS.cwd();
      // Skip empty and invalid entries
      if (typeof path !== "string") {
        throw new TypeError("Arguments to path.resolve must be strings");
      } else if (!path) {
        return "";
      }
      resolvedPath = path + "/" + resolvedPath;
      resolvedAbsolute = PATH.isAbs(path);
    }
    // At this point the path should be resolved to a full absolute path, but
    // handle relative paths to be safe (might happen when process.cwd() fails)
    resolvedPath = PATH.normalizeArray(resolvedPath.split("/").filter(p => !!p), !resolvedAbsolute).join("/");
    return ((resolvedAbsolute ? "/" : "") + resolvedPath) || ".";
  },
  relative: (from, to) => {
    from = PATH_FS.resolve(from).slice(1);
    to = PATH_FS.resolve(to).slice(1);
    function trim(arr) {
      var start = 0;
      for (;start < arr.length; start++) {
        if (arr[start] !== "") break;
      }
      var end = arr.length - 1;
      for (;end >= 0; end--) {
        if (arr[end] !== "") break;
      }
      if (start > end) return [];
      return arr.slice(start, end - start + 1);
    }
    var fromParts = trim(from.split("/"));
    var toParts = trim(to.split("/"));
    var length = Math.min(fromParts.length, toParts.length);
    var samePartsLength = length;
    for (var i = 0; i < length; i++) {
      if (fromParts[i] !== toParts[i]) {
        samePartsLength = i;
        break;
      }
    }
    var outputParts = [];
    for (var i = samePartsLength; i < fromParts.length; i++) {
      outputParts.push("..");
    }
    outputParts = outputParts.concat(toParts.slice(samePartsLength));
    return outputParts.join("/");
  }
};

var dependenciesPromise = null;

var dependenciesPromiseResolve = null;

var resolveRunDependencies = async () => dependenciesPromise;

var runDependencies = 0;

var removeRunDependency = id => {
  runDependencies--;
  if (!runDependencies) {
    dependenciesPromiseResolve();
  }
};

var addRunDependency = id => {
  if (!runDependencies) {
    dependenciesPromise = new Promise(resolve => dependenciesPromiseResolve = resolve);
  }
  runDependencies++;
};

var asyncLoad = async url => {
  var arrayBuffer = await readAsync(url);
  return new Uint8Array(arrayBuffer);
};

var getUniqueRunDependency = id => id;

var FS_preloadFile = async (parent, name, url, canRead = undefined, canWrite = undefined, dontCreateFile = undefined, canOwn = undefined, preFinish = undefined) => {
  // TODO we should allow people to just pass in a complete filename instead
  // of parent and name being that we just join them anyways
  var fullname = name ? PATH_FS.resolve(PATH.join2(parent, name)) : parent;
  var dep = getUniqueRunDependency(`cp ${fullname}`);
  // might have several active requests for the same fullname
  addRunDependency(dep);
  try {
    var byteArray = url;
    if (typeof url === "string") {
      byteArray = await asyncLoad(url);
    }
    byteArray = await FS_handledByPreloadPlugin(byteArray, fullname);
    preFinish?.();
    if (!dontCreateFile) {
      FS_createDataFile(parent, name, byteArray, canRead, canWrite, canOwn);
    }
  } finally {
    removeRunDependency(dep);
  }
};

var FS_createPreloadedFile = (parent, name, url, canRead = undefined, canWrite = undefined, onload = undefined, onerror = undefined, dontCreateFile = undefined, canOwn = undefined, preFinish = undefined) => {
  FS_preloadFile(parent, name, url, canRead, canWrite, dontCreateFile, canOwn, preFinish).then(onload).catch(onerror);
};

var lengthBytesUTF8 = str => {
  var len = 0;
  for (var i = 0; i < str.length; ++i) {
    var u = str.codePointAt(i);
    if (u <= 127) {
      len++;
    } else if (u <= 2047) {
      len += 2;
    } else if (u <= 65535) {
      len += 3;
    } else {
      len += 4;
      // Gotcha: if codePoint is over 0xFFFF, it is represented as a surrogate pair in UTF-16.
      // We need to manually skip over the second code unit for correct iteration.
      i++;
    }
  }
  return len;
};

var stringToUTF8Array = (str, heap, outIdx, maxBytesToWrite) => {
  // Parameter maxBytesToWrite is not optional. Negative values, 0, null,
  // undefined and false each don't write out any bytes.
  if (!(maxBytesToWrite > 0)) return 0;
  var startIdx = outIdx;
  var endIdx = outIdx + maxBytesToWrite - 1;
  // -1 for string null terminator.
  for (var i = 0; i < str.length; ++i) {
    // For UTF8 byte structure, see http://en.wikipedia.org/wiki/UTF-8#Description
    // and https://www.ietf.org/rfc/rfc2279.txt
    // and https://tools.ietf.org/html/rfc3629
    var u = str.codePointAt(i);
    if (u <= 127) {
      if (outIdx >= endIdx) break;
      heap[outIdx++] = u;
    } else if (u <= 2047) {
      if (outIdx + 1 >= endIdx) break;
      heap[outIdx++] = 192 | (u >> 6);
      heap[outIdx++] = 128 | (u & 63);
    } else if (u <= 65535) {
      if (outIdx + 2 >= endIdx) break;
      heap[outIdx++] = 224 | (u >> 12);
      heap[outIdx++] = 128 | ((u >> 6) & 63);
      heap[outIdx++] = 128 | (u & 63);
    } else {
      if (outIdx + 3 >= endIdx) break;
      heap[outIdx++] = 240 | (u >> 18);
      heap[outIdx++] = 128 | ((u >> 12) & 63);
      heap[outIdx++] = 128 | ((u >> 6) & 63);
      heap[outIdx++] = 128 | (u & 63);
      // Gotcha: if codePoint is over 0xFFFF, it is represented as a surrogate pair in UTF-16.
      // We need to manually skip over the second code unit for correct iteration.
      i++;
    }
  }
  // Null-terminate the pointer to the buffer.
  heap[outIdx] = 0;
  return outIdx - startIdx;
};

/** @type {function(string, boolean=, number=)} */ var intArrayFromString = (stringy, dontAddNull, length) => {
  var len = length > 0 ? length : lengthBytesUTF8(stringy) + 1;
  var u8array = new Array(len);
  var numBytesWritten = stringToUTF8Array(stringy, u8array, 0, u8array.length);
  if (dontAddNull) u8array.length = numBytesWritten;
  return u8array;
};

var FS_fileDataToTypedArray = data => {
  if (typeof data === "string") {
    data = intArrayFromString(data, true);
  }
  if (!data.subarray) {
    data = new Uint8Array(data);
  }
  return data;
};

const S_IRUGO = 292;

const S_IWUGO = 146;

const S_IXUGO = 73;

var FS_getMode = (canRead, canWrite) => {
  var mode = 0;
  if (canRead) mode |= S_IRUGO | S_IXUGO;
  if (canWrite) mode |= S_IWUGO;
  return mode;
};

const O_APPEND = 1024;

const O_CREAT = 64;

const O_RDONLY = 0;

const O_RDWR = 2;

const O_TRUNC = 512;

const O_WRONLY = 1;

var FS_modeStringToFlags = str => {
  if (typeof str !== "string") return str;
  var flagModes = {
    "r": O_RDONLY,
    "r+": O_RDWR,
    "w": O_TRUNC | O_CREAT | O_WRONLY,
    "w+": O_TRUNC | O_CREAT | O_RDWR,
    "a": O_APPEND | O_CREAT | O_WRONLY,
    "a+": O_APPEND | O_CREAT | O_RDWR
  };
  var flags = flagModes[str];
  if (typeof flags === "undefined") {
    throw new Error(`Unknown file open mode: ${str}`);
  }
  return flags;
};

const MAP_PRIVATE = 2;

const SEEK_CUR = 1;

const SEEK_END = 2;

const S_IFDIR = 16384;

const S_IFLNK = 40960;

const S_IRWXUGO = 511;

var alignMemory = (size, alignment) => Math.ceil(size / alignment) * alignment;

/** @type {!Uint8Array} */ var HEAPU8;

var zeroMemory = (ptr, size) => (growMemViews(), HEAPU8).fill(0, ptr, ptr + size);

var mmapAlloc = size => {
  size = alignMemory(size, 65536);
  var ptr = _emscripten_builtin_memalign(65536, size);
  if (ptr) zeroMemory(ptr, size);
  return ptr;
};

var MEMFS = {
  ops_table: null,
  mount(mount) {
    return MEMFS.createNode(null, "/", S_IFDIR | S_IRWXUGO, 0);
  },
  createNode(parent, name, mode, dev = undefined) {
    if (FS.isBlkdev(mode) || FS.isFIFO(mode)) {
      // not supported
      throw new FS.ErrnoError(EPERM);
    }
    MEMFS.ops_table ||= {
      dir: {
        node: {
          getattr: MEMFS.node_ops.getattr,
          setattr: MEMFS.node_ops.setattr,
          lookup: MEMFS.node_ops.lookup,
          mknod: MEMFS.node_ops.mknod,
          rename: MEMFS.node_ops.rename,
          unlink: MEMFS.node_ops.unlink,
          rmdir: MEMFS.node_ops.rmdir,
          readdir: MEMFS.node_ops.readdir,
          symlink: MEMFS.node_ops.symlink
        },
        stream: {
          llseek: MEMFS.stream_ops.llseek
        }
      },
      file: {
        node: {
          getattr: MEMFS.node_ops.getattr,
          setattr: MEMFS.node_ops.setattr
        },
        stream: {
          llseek: MEMFS.stream_ops.llseek,
          read: MEMFS.stream_ops.read,
          write: MEMFS.stream_ops.write,
          mmap: MEMFS.stream_ops.mmap,
          msync: MEMFS.stream_ops.msync
        }
      },
      link: {
        node: {
          getattr: MEMFS.node_ops.getattr,
          setattr: MEMFS.node_ops.setattr,
          readlink: MEMFS.node_ops.readlink
        },
        stream: {}
      },
      chrdev: {
        node: {
          getattr: MEMFS.node_ops.getattr,
          setattr: MEMFS.node_ops.setattr
        },
        stream: FS.chrdev_stream_ops
      }
    };
    var node = FS.createNode(parent, name, mode, dev);
    if (FS.isDir(node.mode)) {
      node.node_ops = MEMFS.ops_table.dir.node;
      node.stream_ops = MEMFS.ops_table.dir.stream;
      node.contents = {};
    } else if (FS.isFile(node.mode)) {
      node.node_ops = MEMFS.ops_table.file.node;
      node.stream_ops = MEMFS.ops_table.file.stream;
      // The actual number of bytes used in the typed array, as opposed to
      // contents.length which gives the whole capacity.
      node.usedBytes = 0;
      // The byte data of the file is stored in a typed array.
      // Note: typed arrays are not resizable like normal JS arrays are, so
      // there is a small penalty involved for appending file writes that
      // continuously grow a file similar to std::vector capacity vs used.
      node.contents = MEMFS.emptyFileContents ??= new Uint8Array(0);
    } else if (FS.isLink(node.mode)) {
      node.node_ops = MEMFS.ops_table.link.node;
      node.stream_ops = MEMFS.ops_table.link.stream;
    } else if (FS.isChrdev(node.mode)) {
      node.node_ops = MEMFS.ops_table.chrdev.node;
      node.stream_ops = MEMFS.ops_table.chrdev.stream;
    }
    node.atime = node.mtime = node.ctime = Date.now();
    // add the new node to the parent
    if (parent) {
      parent.contents[name] = node;
      parent.atime = parent.mtime = parent.ctime = node.atime;
    }
    return node;
  },
  getFileDataAsTypedArray(node) {
    return node.contents.subarray(0, node.usedBytes);
  },
  expandFileStorage(node, newCapacity) {
    var prevCapacity = node.contents.length;
    if (prevCapacity >= newCapacity) return;
    // No need to expand, the storage was already large enough.
    // Don't expand strictly to the given requested limit if it's only a very
    // small increase, but instead geometrically grow capacity.
    // For small filesizes (<1MB), perform size*2 geometric increase, but for
    // large sizes, do a much more conservative size*1.125 increase to avoid
    // overshooting the allocation cap by a very large margin.
    const CAPACITY_DOUBLING_MAX = 1024 * 1024;
    newCapacity = Math.max(newCapacity, (prevCapacity * (prevCapacity < CAPACITY_DOUBLING_MAX ? 2 : 1.125)) >>> 0);
    if (prevCapacity) newCapacity = Math.max(newCapacity, 256);
    // At minimum allocate 256b for each file when expanding.
    var oldContents = MEMFS.getFileDataAsTypedArray(node);
    node.contents = new Uint8Array(newCapacity);
    // Allocate new storage.
    node.contents.set(oldContents);
  },
  resizeFileStorage(node, newSize) {
    if (node.usedBytes == newSize) return;
    var oldContents = node.contents;
    node.contents = new Uint8Array(newSize);
    // Allocate new storage.
    node.contents.set(oldContents.subarray(0, Math.min(newSize, node.usedBytes)));
    // Copy old data over to the new storage.
    node.usedBytes = newSize;
  },
  node_ops: {
    getattr(node) {
      var attr = {};
      // device numbers reuse inode numbers.
      attr.dev = FS.isChrdev(node.mode) ? node.id : 1;
      attr.ino = node.id;
      attr.mode = node.mode;
      attr.nlink = 1;
      attr.uid = 0;
      attr.gid = 0;
      attr.rdev = node.rdev;
      if (FS.isDir(node.mode)) {
        attr.size = 4096;
      } else if (FS.isFile(node.mode)) {
        attr.size = node.usedBytes;
      } else if (FS.isLink(node.mode)) {
        attr.size = node.link.length;
      } else {
        attr.size = 0;
      }
      attr.atime = new Date(node.atime);
      attr.mtime = new Date(node.mtime);
      attr.ctime = new Date(node.ctime);
      // NOTE: In our implementation, st_blocks = Math.ceil(st_size/st_blksize),
      //       but this is not required by the standard.
      attr.blksize = 4096;
      attr.blocks = Math.ceil(attr.size / attr.blksize);
      return attr;
    },
    setattr(node, attr) {
      for (const key of [ "mode", "atime", "mtime", "ctime" ]) {
        if (attr[key] != null) {
          node[key] = attr[key];
        }
      }
      if (attr.size !== undefined) {
        MEMFS.resizeFileStorage(node, attr.size);
      }
    },
    lookup(parent, name) {
      // This error may happen quite a bit. To avoid overhead we reuse it (and
      // suffer a lack of stack info).
      if (!MEMFS.doesNotExistError) {
        MEMFS.doesNotExistError = new FS.ErrnoError(ENOENT);
        /** @suppress {checkTypes} */ MEMFS.doesNotExistError.stack = "<generic error, no stack>";
      }
      throw MEMFS.doesNotExistError;
    },
    mknod(parent, name, mode, dev = undefined) {
      return MEMFS.createNode(parent, name, mode, dev);
    },
    rename(old_node, new_dir, new_name) {
      var new_node;
      try {
        new_node = FS.lookupNode(new_dir, new_name);
      } catch (e) {}
      if (new_node && FS.isDir(old_node.mode)) {
        // if we're overwriting a directory at new_name, make sure it's empty.
        for (var i in new_node.contents) {
          throw new FS.ErrnoError(ENOTEMPTY);
        }
      }
      // do the internal rewiring
      delete old_node.parent.contents[old_node.name];
      new_dir.contents[new_name] = old_node;
      old_node.name = new_name;
      new_dir.ctime = new_dir.mtime = old_node.parent.ctime = old_node.parent.mtime = Date.now();
    },
    unlink(parent, name) {
      delete parent.contents[name];
      parent.ctime = parent.mtime = Date.now();
    },
    rmdir(parent, name) {
      var node = FS.lookupNode(parent, name);
      for (var i in node.contents) {
        throw new FS.ErrnoError(ENOTEMPTY);
      }
      delete parent.contents[name];
      parent.ctime = parent.mtime = Date.now();
    },
    readdir(node) {
      return [ ".", "..", ...Object.keys(node.contents) ];
    },
    symlink(parent, newname, oldpath) {
      var node = MEMFS.createNode(parent, newname, S_IRWXUGO | S_IFLNK, 0);
      node.link = oldpath;
      return node;
    },
    readlink(node) {
      if (!FS.isLink(node.mode)) {
        throw new FS.ErrnoError(EINVAL);
      }
      return node.link;
    }
  },
  stream_ops: {
    read(stream, buffer, offset, length, position) {
      var contents = stream.node.contents;
      if (position >= stream.node.usedBytes) return 0;
      var size = Math.min(stream.node.usedBytes - position, length);
      buffer.set(contents.subarray(position, position + size), offset);
      return size;
    },
    write(stream, buffer, offset, length, position, canOwn) {
      // If the buffer is located in main memory (HEAP), and if
      // memory can grow, we can't hold on to references of the
      // memory buffer, as they may get invalidated. That means we
      // need to copy its contents.
      if (buffer.buffer === (growMemViews(), HEAP8).buffer) {
        canOwn = false;
      }
      if (!length) return 0;
      var node = stream.node;
      node.mtime = node.ctime = Date.now();
      if (canOwn) {
        node.contents = buffer.subarray(offset, offset + length);
        node.usedBytes = length;
      } else if (!node.usedBytes && !position) {
        // If this is a simple first write to an empty file, do a fast set since we don't need to care about old data.
        node.contents = buffer.slice(offset, offset + length);
        node.usedBytes = length;
      } else {
        MEMFS.expandFileStorage(node, position + length);
        // Use typed array write which is available.
        node.contents.set(buffer.subarray(offset, offset + length), position);
        node.usedBytes = Math.max(node.usedBytes, position + length);
      }
      return length;
    },
    llseek(stream, offset, whence) {
      var position = offset;
      if (whence === SEEK_CUR) {
        position += stream.position;
      } else if (whence === SEEK_END) {
        if (FS.isFile(stream.node.mode)) {
          position += stream.node.usedBytes;
        }
      }
      if (position < 0) {
        throw new FS.ErrnoError(EINVAL);
      }
      return position;
    },
    mmap(stream, length, position, prot, flags) {
      if (!FS.isFile(stream.node.mode)) {
        throw new FS.ErrnoError(ENODEV);
      }
      var ptr;
      var allocated;
      var contents = stream.node.contents;
      // Only make a new copy when MAP_PRIVATE is specified.
      if (!(flags & MAP_PRIVATE) && contents.buffer === (growMemViews(), HEAP8).buffer) {
        // We can't emulate MAP_SHARED when the file is not backed by the
        // buffer we're mapping to (e.g. the HEAP buffer).
        allocated = false;
        ptr = contents.byteOffset;
      } else {
        allocated = true;
        ptr = mmapAlloc(length);
        if (!ptr) {
          throw new FS.ErrnoError(ENOMEM);
        }
        if (contents) {
          // Try to avoid unnecessary slices.
          if (position > 0 || position + length < contents.length) {
            if (contents.subarray) {
              contents = contents.subarray(position, position + length);
            } else {
              contents = contents.slice(position, position + length);
            }
          }
          (growMemViews(), HEAP8).set(contents, ptr);
        }
      }
      return {
        ptr,
        allocated
      };
    },
    msync(stream, buffer, offset, length, mmapFlags) {
      MEMFS.stream_ops.write(stream, buffer, 0, length, offset, false);
      // should we check if bytesWritten and length are the same?
      return 0;
    }
  }
};

const NAME_MAX = 255;

const O_ACCMODE = 2097155;

const O_DIRECTORY = 65536;

const O_EXCL = 128;

const O_NOFOLLOW = 131072;

const POLLNVAL = 32;

const PROT_WRITE = 2;

const SEEK_SET = 0;

const SYMLOOP_MAX = 40;

const S_IALLUGO = 4095;

const S_IFBLK = 24576;

const S_IFCHR = 8192;

const S_IFIFO = 4096;

const S_IFMT = 61440;

const S_IFREG = 32768;

const S_IFSOCK = 49152;

const S_ISVTX = 512;

const B38400 = 15;

const CREAD = 128;

const CSIZE = 48;

const ECHO = 8;

const ECHOCTL = 512;

const ECHOE = 16;

const ECHOK = 32;

const ECHOKE = 2048;

const ENXIO = 60;

var FS_stdin_getChar_buffer = [];

var FS_stdin_getChar = () => {
  if (!FS_stdin_getChar_buffer.length) {
    var result = null;
    if (ENVIRONMENT_IS_NODE) {
      // we will read data by chunks of BUFSIZE
      var BUFSIZE = 256;
      var buf = Buffer.alloc(BUFSIZE);
      var bytesRead = 0;
      try {
        bytesRead = fs.readSync(process.stdin.fd, buf, 0, BUFSIZE);
      } catch (e) {
        // Cross-platform differences: on Windows, reading EOF throws an
        // exception, but on other OSes, reading EOF returns 0. Uniformize
        // behavior by treating the EOF exception to return 0.
        if (e.toString().includes("EOF")) bytesRead = 0; else throw e;
      }
      if (bytesRead > 0) {
        result = buf.toString("utf-8", 0, bytesRead);
      }
    } else if (globalThis.window?.prompt) {
      // Browser.
      result = window.prompt("Input: ");
      // returns null on cancel
      if (result !== null) {
        result += "\n";
      }
    } else {}
    if (!result) {
      return null;
    }
    FS_stdin_getChar_buffer = intArrayFromString(result, true);
  }
  return FS_stdin_getChar_buffer.shift();
};

const ICANON = 2;

const ICRNL = 256;

const IEXTEN = 32768;

const IMAXBEL = 8192;

const ISIG = 1;

const IUTF8 = 16384;

const IXON = 1024;

const ONLCR = 4;

const OPOST = 1;

var UTF8Decoder = globalThis.TextDecoder && new TextDecoder;

/**
   * heapOrArray is either a regular array, or a JavaScript typed array view.
   * @param {number} idx
   * @param {number=} maxBytesToRead
   * @param {boolean=} ignoreNul
   * @return {number}
   */ var findStringEnd = (heapOrArray, idx, maxBytesToRead, ignoreNul) => {
  var maxIdx = idx + maxBytesToRead;
  if (ignoreNul) return maxIdx;
  // TextDecoder needs to know the byte length in advance, it doesn't stop on
  // null terminator by itself.
  // As a tiny code save trick, compare idx against maxIdx using a negation,
  // so that maxBytesToRead=undefined/NaN means Infinity.
  while (heapOrArray[idx] && !(idx >= maxIdx)) ++idx;
  return idx;
};

/**
   * Given a pointer 'idx' to a null-terminated UTF8-encoded string in the given
   * array that contains uint8 values, returns a copy of that string as a
   * Javascript String object.
   * heapOrArray is either a regular array, or a JavaScript typed array view.
   * @param {number=} idx
   * @param {number=} maxBytesToRead
   * @param {boolean=} ignoreNul - If true, the function will not stop on a NUL character.
   * @return {string}
   */ var UTF8ArrayToString = (heapOrArray, idx = 0, maxBytesToRead, ignoreNul) => {
  var endPtr = findStringEnd(heapOrArray, idx, maxBytesToRead, ignoreNul);
  // When using conditional TextDecoder, skip it for short strings as the overhead of the native call is not worth it.
  if (endPtr - idx > 16 && heapOrArray.buffer && UTF8Decoder) {
    return UTF8Decoder.decode(heapOrArray.buffer instanceof ArrayBuffer ? heapOrArray.subarray(idx, endPtr) : heapOrArray.slice(idx, endPtr));
  }
  var str = "";
  while (idx < endPtr) {
    // For UTF8 byte structure, see:
    // http://en.wikipedia.org/wiki/UTF-8#Description
    // https://www.ietf.org/rfc/rfc2279.txt
    // https://tools.ietf.org/html/rfc3629
    var u0 = heapOrArray[idx++];
    if (!(u0 & 128)) {
      str += String.fromCharCode(u0);
      continue;
    }
    var u1 = heapOrArray[idx++] & 63;
    if ((u0 & 224) == 192) {
      str += String.fromCharCode(((u0 & 31) << 6) | u1);
      continue;
    }
    var u2 = heapOrArray[idx++] & 63;
    if ((u0 & 240) == 224) {
      u0 = ((u0 & 15) << 12) | (u1 << 6) | u2;
    } else {
      u0 = ((u0 & 7) << 18) | (u1 << 12) | (u2 << 6) | (heapOrArray[idx++] & 63);
    }
    if (u0 < 65536) {
      str += String.fromCharCode(u0);
    } else {
      var ch = u0 - 65536;
      str += String.fromCharCode(55296 | (ch >> 10), 56320 | (ch & 1023));
    }
  }
  return str;
};

var TTY = {
  ttys: [],
  init() {},
  shutdown() {},
  register(dev, ops) {
    TTY.ttys[dev] = {
      input: [],
      output: [],
      ops
    };
    FS.registerDevice(dev, TTY.stream_ops);
  },
  stream_ops: {
    open(stream) {
      var tty = TTY.ttys[stream.node.rdev];
      if (!tty) {
        throw new FS.ErrnoError(ENODEV);
      }
      stream.tty = tty;
      stream.seekable = false;
    },
    close(stream) {
      // flush any pending line data
      stream.tty.ops.fsync(stream.tty);
    },
    fsync(stream) {
      stream.tty.ops.fsync(stream.tty);
    },
    read(stream, buffer, offset, length, pos) {
      if (!stream.tty || !stream.tty.ops.get_char) {
        throw new FS.ErrnoError(ENXIO);
      }
      var bytesRead = 0;
      for (var i = 0; i < length; i++) {
        var result;
        try {
          result = stream.tty.ops.get_char(stream.tty);
        } catch (e) {
          throw new FS.ErrnoError(EIO);
        }
        if (result === undefined && !bytesRead) {
          throw new FS.ErrnoError(EAGAIN);
        }
        if (result === null || result === undefined) break;
        bytesRead++;
        buffer[offset + i] = result;
        // We currently only support canonical mode (ICANON), where
        // read(2) returns as soon as a line delimiter is read.
        if (result === 10) break;
      }
      if (bytesRead) {
        stream.node.atime = Date.now();
      }
      return bytesRead;
    },
    write(stream, buffer, offset, length, pos) {
      if (!stream.tty || !stream.tty.ops.put_char) {
        throw new FS.ErrnoError(ENXIO);
      }
      try {
        for (var i = 0; i < length; i++) {
          stream.tty.ops.put_char(stream.tty, buffer[offset + i]);
        }
      } catch (e) {
        throw new FS.ErrnoError(EIO);
      }
      if (length) {
        stream.node.mtime = stream.node.ctime = Date.now();
      }
      return i;
    }
  },
  default_tty_ops: {
    get_char(tty) {
      return FS_stdin_getChar();
    },
    put_char(tty, val) {
      if (val === null || val === 10) {
        out(UTF8ArrayToString(tty.output));
        tty.output = [];
      } else {
        if (val != 0) tty.output.push(val);
      }
    },
    fsync(tty) {
      if (tty.output?.length > 0) {
        out(UTF8ArrayToString(tty.output));
        tty.output = [];
      }
    },
    ioctl_tcgets(tty) {
      // typical setting
      return {
        c_iflag: ICRNL | IXON | IMAXBEL | IUTF8,
        c_oflag: OPOST | ONLCR,
        c_cflag: B38400 | CSIZE | CREAD,
        c_lflag: ISIG | ICANON | ECHO | ECHOE | ECHOK | ECHOCTL | ECHOKE | IEXTEN,
        c_cc: [ 3, 28, 127, 21, 4, 0, 1, 0, 17, 19, 26, 0, 18, 15, 23, 22, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ]
      };
    },
    ioctl_tcsets(tty, optional_actions, data) {
      // currently just ignore
      return 0;
    },
    ioctl_tiocgwinsz(tty) {
      return [ 24, 80 ];
    }
  },
  default_tty1_ops: {
    put_char(tty, val) {
      if (val === null || val === 10) {
        err(UTF8ArrayToString(tty.output));
        tty.output = [];
      } else {
        if (val != 0) tty.output.push(val);
      }
    },
    fsync(tty) {
      if (tty.output?.length > 0) {
        err(UTF8ArrayToString(tty.output));
        tty.output = [];
      }
    }
  }
};

var initRandomFill = () => {
  // This block is not needed on v19+ since crypto.getRandomValues is builtin
  if (ENVIRONMENT_IS_NODE) {
    var nodeCrypto = require("node:crypto");
    return view => (nodeCrypto.randomFillSync(view), 0);
  }
  // like with most Web APIs, we can't use Web Crypto API directly on shared or resizable memory,
  // so we need to create an intermediate buffer and copy it to the destination
  return view => (view.set(crypto.getRandomValues(new Uint8Array(view.byteLength))), 
  0);
};

var randomFill = view => (randomFill = initRandomFill())(view);

var FS = {
  root: null,
  mounts: [],
  devices: {},
  streams: [],
  nextInode: 1,
  nameTable: [],
  currentPath: "/",
  initialized: false,
  ignorePermissions: true,
  syncFSRequests: 0,
  ErrnoError: class {
    name="ErrnoError";
    // We set the `name` property to be able to identify `FS.ErrnoError`
    // - the `name` is a standard ECMA-262 property of error objects. Kind of good to have it anyway.
    // - when using PROXYFS, an error can come from an underlying FS
    // as different FS objects have their own FS.ErrnoError each,
    // the test `err instanceof FS.ErrnoError` won't detect an error coming from another filesystem, causing bugs.
    // we'll use the reliable test `err.name == "ErrnoError"` instead
    constructor(errno) {
      this.errno = errno;
    }
  },
  FSStream: class {
    shared={};
    get object() {
      return this.node;
    }
    set object(val) {
      this.node = val;
    }
    get isRead() {
      return (this.flags & O_ACCMODE) !== O_WRONLY;
    }
    get isWrite() {
      return (this.flags & O_ACCMODE) !== O_RDONLY;
    }
    get isAppend() {
      return (this.flags & O_APPEND);
    }
    get flags() {
      return this.shared.flags;
    }
    set flags(val) {
      this.shared.flags = val;
    }
    get position() {
      return this.shared.position;
    }
    set position(val) {
      this.shared.position = val;
    }
  },
  FSNode: class {
    node_ops={};
    stream_ops={};
    readMode=S_IRUGO | S_IXUGO;
    writeMode=S_IWUGO;
    mounted=null;
    constructor(parent, name, mode, rdev) {
      if (!parent) {
        parent = this;
      }
      this.parent = parent;
      this.mount = parent.mount;
      this.id = FS.nextInode++;
      this.name = name;
      this.mode = mode;
      this.rdev = rdev;
      this.atime = this.mtime = this.ctime = Date.now();
    }
    get read() {
      return (this.mode & this.readMode) === this.readMode;
    }
    set read(val) {
      val ? this.mode |= this.readMode : this.mode &= ~this.readMode;
    }
    get write() {
      return (this.mode & this.writeMode) === this.writeMode;
    }
    set write(val) {
      val ? this.mode |= this.writeMode : this.mode &= ~this.writeMode;
    }
    get isFolder() {
      return FS.isDir(this.mode);
    }
    get isDevice() {
      return FS.isChrdev(this.mode);
    }
    // The per-inode readiness wait-queue. The node carries a Set of listener
    // entries {cb}; producers (SOCKFS, PIPEFS) call notifyListeners on a
    // readiness transition, and poll()/epoll consume it. It lives on the node
    // (not the fd) so dup'd fds share one queue. Only nodes that derive real
    // readiness (sockets, pipes, and an epoll's own node) ever use this -
    // always-ready types (regular files, ttys) never register or notify.
    addListener(cb, exclusive = false) {
      var entry = {
        cb,
        exclusive
      };
      var listeners = (this.listeners ??= new Set);
      listeners.add(entry);
      return {
        listeners,
        entry
      };
    }
    notifyListeners(flags) {
      // Iterates the set without copying, which is safe ONLY under a
      // load-bearing contract that every internal listener must honour:
      //   1. A listener must not run user code synchronously (a poll waiter only
      //      resolves a Promise; an epoll registration only re-lists +
      //      re-notifies; the epoll callback only schedules a tick). User code
      //      runs on a later tick, never inside this loop.
      //   2. A listener may delete entries only from ITS OWN waiter, never from
      //      a sibling node's set that may be mid-iteration. (Deleting an entry
      //      of the set being iterated here is fine - a Set tolerates removal of
      //      a not-yet-visited entry mid-iteration; mutating a *different* node's
      //      set is fine because that set is not being iterated.)
      // Violating either gives silently skipped wakeups that are near-impossible
      // to reproduce. Any new producer/listener must preserve it.
      if (!this.listeners) return;
      // Fire every non-exclusive listener. Among EPOLLEXCLUSIVE registrations
      // (one fd watched by several epolls) wake only one, rotating round-robin
      // per node, to avoid a thundering herd. (Only epoll registrations are ever
      // exclusive; poll waiters and a node's own consumers are not.)
      var excl;
      for (var entry of this.listeners) {
        if (entry.exclusive) (excl ||= []).push(entry); else entry.cb(flags);
      }
      if (excl) {
        var i = (this.exclTurn || 0) % excl.length;
        this.exclTurn = i + 1;
        excl[i].cb(flags);
      }
    }
  },
  lookupPath(path, opts = {}) {
    if (!path) {
      throw new FS.ErrnoError(ENOENT);
    }
    opts.follow_mount ??= true;
    if (!PATH.isAbs(path)) {
      path = FS.cwd() + "/" + path;
    }
    // limit max consecutive symlinks to SYMLOOP_MAX.
    linkloop: for (var nlinks = 0; nlinks < SYMLOOP_MAX; nlinks++) {
      // split the absolute path
      var parts = path.split("/").filter(p => !!p);
      // start at the root
      var current = FS.root;
      var current_path = "/";
      for (var i = 0; i < parts.length; i++) {
        var islast = (i === parts.length - 1);
        if (islast && opts.parent) {
          // stop resolving
          break;
        }
        if (parts[i] === ".") {
          continue;
        }
        if (parts[i] === "..") {
          current_path = PATH.dirname(current_path);
          if (FS.isRoot(current)) {
            path = current_path + "/" + parts.slice(i + 1).join("/");
            // We're making progress here, don't let many consecutive ..'s
            // lead to ELOOP
            nlinks--;
            continue linkloop;
          } else {
            current = current.parent;
          }
          continue;
        }
        current_path = PATH.join2(current_path, parts[i]);
        try {
          current = FS.lookupNode(current, parts[i]);
        } catch (e) {
          // if noent_okay is true, suppress a ENOENT in the last component
          // and return an object with an undefined node. This is needed for
          // resolving symlinks in the path when creating a file.
          if ((e?.errno === ENOENT) && islast && opts.noent_okay) {
            return {
              path: current_path
            };
          }
          throw e;
        }
        // jump to the mount's root node if this is a mountpoint
        if (FS.isMountpoint(current) && (!islast || opts.follow_mount)) {
          current = current.mounted.root;
        }
        // by default, lookupPath will not follow a symlink if it is the final path component.
        // setting opts.follow = true will override this behavior.
        if (FS.isLink(current.mode) && (!islast || opts.follow)) {
          if (!current.node_ops.readlink) {
            throw new FS.ErrnoError(ENOSYS);
          }
          var link = current.node_ops.readlink(current);
          if (!PATH.isAbs(link)) {
            link = PATH.dirname(current_path) + "/" + link;
          }
          path = link + "/" + parts.slice(i + 1).join("/");
          continue linkloop;
        }
      }
      return {
        path: current_path,
        node: current
      };
    }
    throw new FS.ErrnoError(ELOOP);
  },
  getPath(node) {
    var path;
    while (true) {
      if (FS.isRoot(node)) {
        var mount = node.mount.mountpoint;
        if (!path) return mount;
        return mount[mount.length - 1] !== "/" ? `${mount}/${path}` : mount + path;
      }
      path = path ? `${node.name}/${path}` : node.name;
      node = node.parent;
    }
  },
  hashName(parentid, name) {
    var hash = 0;
    for (var i = 0; i < name.length; i++) {
      hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
    }
    return ((parentid + hash) >>> 0) % FS.nameTable.length;
  },
  hashAddNode(node) {
    var hash = FS.hashName(node.parent.id, node.name);
    node.name_next = FS.nameTable[hash];
    FS.nameTable[hash] = node;
  },
  hashRemoveNode(node) {
    var hash = FS.hashName(node.parent.id, node.name);
    if (FS.nameTable[hash] === node) {
      FS.nameTable[hash] = node.name_next;
    } else {
      var current = FS.nameTable[hash];
      while (current) {
        if (current.name_next === node) {
          current.name_next = node.name_next;
          break;
        }
        current = current.name_next;
      }
    }
  },
  lookupNode(parent, name) {
    var errCode = FS.mayLookup(parent);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    var hash = FS.hashName(parent.id, name);
    for (var node = FS.nameTable[hash]; node; node = node.name_next) {
      var nodeName = node.name;
      if (node.parent.id === parent.id && nodeName === name) {
        return node;
      }
    }
    // if we failed to find it in the cache, call into the VFS
    return FS.lookup(parent, name);
  },
  createNode(parent, name, mode, rdev = undefined) {
    var node = new FS.FSNode(parent, name, mode, rdev);
    FS.hashAddNode(node);
    return node;
  },
  destroyNode(node) {
    FS.hashRemoveNode(node);
  },
  isRoot(node) {
    return node === node.parent;
  },
  isMountpoint(node) {
    return !!node.mounted;
  },
  isFile(mode) {
    return (mode & S_IFMT) === S_IFREG;
  },
  isDir(mode) {
    return (mode & S_IFMT) === S_IFDIR;
  },
  isLink(mode) {
    return (mode & S_IFMT) === S_IFLNK;
  },
  isChrdev(mode) {
    return (mode & S_IFMT) === S_IFCHR;
  },
  isBlkdev(mode) {
    return (mode & S_IFMT) === S_IFBLK;
  },
  isFIFO(mode) {
    return (mode & S_IFMT) === S_IFIFO;
  },
  isSocket(mode) {
    return (mode & S_IFSOCK) === S_IFSOCK;
  },
  flagsToPermissionString(flag) {
    var perms = [ "r", "w", "rw" ][flag & 3];
    if ((flag & O_TRUNC)) {
      perms += "w";
    }
    return perms;
  },
  nodePermissions(node, perms) {
    if (FS.ignorePermissions) {
      return 0;
    }
    // return 0 if any user, group or owner bits are set.
    if (perms.includes("r") && !(node.mode & S_IRUGO)) {
      return EACCES;
    }
    if (perms.includes("w") && !(node.mode & S_IWUGO)) {
      return EACCES;
    }
    if (perms.includes("x") && !(node.mode & S_IXUGO)) {
      return EACCES;
    }
    return 0;
  },
  mayLookup(dir) {
    if (!FS.isDir(dir.mode)) return ENOTDIR;
    var errCode = FS.nodePermissions(dir, "x");
    if (errCode) return errCode;
    if (!dir.node_ops.lookup) return EACCES;
    return 0;
  },
  mayCreate(dir, name) {
    if (!FS.isDir(dir.mode)) {
      return ENOTDIR;
    }
    try {
      var node = FS.lookupNode(dir, name);
      return EEXIST;
    } catch (e) {}
    return FS.nodePermissions(dir, "wx");
  },
  mayDelete(dir, name, isdir) {
    var node;
    try {
      node = FS.lookupNode(dir, name);
    } catch (e) {
      return e.errno;
    }
    var errCode = FS.nodePermissions(dir, "wx");
    if (errCode) {
      return errCode;
    }
    if (isdir) {
      if (!FS.isDir(node.mode)) {
        return ENOTDIR;
      }
      if (FS.isRoot(node) || FS.getPath(node) === FS.cwd()) {
        return EBUSY;
      }
    } else if (FS.isDir(node.mode)) {
      return EISDIR;
    }
    return 0;
  },
  mayOpen(node, flags) {
    if (!node) {
      return ENOENT;
    }
    if (FS.isLink(node.mode)) {
      return ELOOP;
    }
    var mode = FS.flagsToPermissionString(flags);
    if (FS.isDir(node.mode)) {
      // opening for write
      // TODO: check for O_SEARCH? (== search for dir only)
      if (mode !== "r" || (flags & (O_TRUNC | O_CREAT))) {
        return EISDIR;
      }
    }
    return FS.nodePermissions(node, mode);
  },
  checkOpExists(op, err) {
    if (!op) {
      throw new FS.ErrnoError(err);
    }
    return op;
  },
  nextfd() {
    for (var fd = 0; fd <= FS_MAX_OPEN_FDS; fd++) {
      if (!FS.streams[fd]) {
        return fd;
      }
    }
    throw new FS.ErrnoError(EMFILE);
  },
  getStreamChecked(fd) {
    var stream = FS.getStream(fd);
    if (!stream) {
      throw new FS.ErrnoError(EBADF);
    }
    return stream;
  },
  getStream: fd => FS.streams[fd],
  createStream(stream, fd = -1) {
    // clone it, so we can return an instance of FSStream
    stream = Object.assign(new FS.FSStream, stream);
    if (fd == -1) {
      fd = FS.nextfd();
    }
    stream.fd = fd;
    FS.streams[fd] = stream;
    return stream;
  },
  closeStream(fd) {
    FS.streams[fd] = null;
  },
  dupStream(origStream, fd = -1) {
    var stream = FS.createStream(origStream, fd);
    stream.stream_ops?.dup?.(stream);
    return stream;
  },
  doSetAttr(stream, node, attr) {
    var setattr = stream?.stream_ops.setattr;
    var arg = setattr ? stream : node;
    setattr ??= node.node_ops.setattr;
    FS.checkOpExists(setattr, EPERM);
    try {
      setattr(arg, attr);
    } catch (e) {
      if (e instanceof RangeError) {
        throw new FS.ErrnoError(EFBIG);
      }
      throw e;
    }
  },
  chrdev_stream_ops: {
    open(stream) {
      var device = FS.getDevice(stream.node.rdev);
      // override node's stream ops with the device's
      stream.stream_ops = device.stream_ops;
      // forward the open call
      stream.stream_ops.open?.(stream);
    },
    llseek() {
      throw new FS.ErrnoError(ESPIPE);
    }
  },
  major: dev => ((dev) >> 8),
  minor: dev => ((dev) & 255),
  makedev: (ma, mi) => ((ma) << 8 | (mi)),
  registerDevice(dev, ops) {
    FS.devices[dev] = {
      stream_ops: ops
    };
  },
  getDevice: dev => FS.devices[dev],
  getMounts(mount) {
    var mounts = [];
    var check = [ mount ];
    while (check.length) {
      var m = check.pop();
      mounts.push(m);
      check.push(...m.mounts);
    }
    return mounts;
  },
  syncfs(populate, callback) {
    if (typeof populate === "function") {
      callback = populate;
      populate = false;
    }
    FS.syncFSRequests++;
    if (FS.syncFSRequests > 1) {
      err(`warning: ${FS.syncFSRequests} FS.syncfs operations in flight at once, probably just doing extra work`);
    }
    var mounts = FS.getMounts(FS.root.mount);
    var completed = 0;
    function doCallback(errCode) {
      FS.syncFSRequests--;
      return callback(errCode);
    }
    function done(errCode) {
      if (errCode) {
        if (!done.errored) {
          done.errored = true;
          return doCallback(errCode);
        }
        return;
      }
      if (++completed >= mounts.length) {
        doCallback(null);
      }
    }
    // sync all mounts
    for (var mount of mounts) {
      if (mount.type.syncfs) {
        mount.type.syncfs(mount, populate, done);
      } else {
        done(null);
      }
    }
  },
  mount(type, opts, mountpoint) {
    var root = mountpoint === "/";
    var pseudo = !mountpoint;
    var node;
    if (root && FS.root) {
      throw new FS.ErrnoError(EBUSY);
    } else if (!root && !pseudo) {
      var lookup = FS.lookupPath(mountpoint, {
        follow_mount: false
      });
      mountpoint = lookup.path;
      // use the absolute path
      node = lookup.node;
      if (FS.isMountpoint(node)) {
        throw new FS.ErrnoError(EBUSY);
      }
      if (!FS.isDir(node.mode)) {
        throw new FS.ErrnoError(ENOTDIR);
      }
    }
    var mount = {
      type,
      opts,
      mountpoint,
      mounts: []
    };
    // create a root node for the fs
    var mountRoot = type.mount(mount);
    mountRoot.mount = mount;
    mount.root = mountRoot;
    if (root) {
      FS.root = mountRoot;
    } else if (node) {
      // set as a mountpoint
      node.mounted = mount;
      // add the new mount to the current mount's children
      if (node.mount) {
        node.mount.mounts.push(mount);
      }
    }
    return mountRoot;
  },
  unmount(mountpoint) {
    var lookup = FS.lookupPath(mountpoint, {
      follow_mount: false
    });
    if (!FS.isMountpoint(lookup.node)) {
      throw new FS.ErrnoError(EINVAL);
    }
    // destroy the nodes for this mount, and all its child mounts
    var node = lookup.node;
    var mount = node.mounted;
    var mounts = FS.getMounts(mount);
    for (var [hash, current] of Object.entries(FS.nameTable)) {
      while (current) {
        var next = current.name_next;
        if (mounts.includes(current.mount)) {
          FS.destroyNode(current);
        }
        current = next;
      }
    }
    // no longer a mountpoint
    node.mounted = null;
    // remove this mount from the child mounts
    var idx = node.mount.mounts.indexOf(mount);
    node.mount.mounts.splice(idx, 1);
  },
  lookup(parent, name) {
    return parent.node_ops.lookup(parent, name);
  },
  mknod(path, mode, dev) {
    var lookup = FS.lookupPath(path, {
      parent: true
    });
    var parent = lookup.node;
    var name = PATH.basename(path);
    if (!name) {
      throw new FS.ErrnoError(EINVAL);
    }
    if (name === "." || name === "..") {
      throw new FS.ErrnoError(EEXIST);
    }
    var errCode = FS.mayCreate(parent, name);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    if (!parent.node_ops.mknod) {
      throw new FS.ErrnoError(EPERM);
    }
    return parent.node_ops.mknod(parent, name, mode, dev);
  },
  statfs(path) {
    return FS.statfsNode(FS.lookupPath(path, {
      follow: true
    }).node);
  },
  statfsStream(stream) {
    // We keep a separate statfsStream function because noderawfs overrides
    // it. In noderawfs, stream.node is sometimes null. Instead, we need to
    // look at stream.path.
    return FS.statfsNode(stream.node);
  },
  statfsNode(node) {
    // NOTE: None of the defaults here are true. We're just returning safe and
    //       sane values. Currently nodefs and rawfs replace these defaults,
    //       other file systems leave them alone.
    var rtn = {
      bsize: 4096,
      frsize: 4096,
      blocks: 1e6,
      bfree: 5e5,
      bavail: 5e5,
      files: FS.nextInode,
      ffree: FS.nextInode - 1,
      fsid: 42,
      flags: 2,
      namelen: NAME_MAX
    };
    if (node.node_ops.statfs) {
      Object.assign(rtn, node.node_ops.statfs(node.mount.opts.root));
    }
    return rtn;
  },
  create(path, mode = S_IRUGO | S_IWUGO) {
    mode &= S_IALLUGO;
    mode |= S_IFREG;
    return FS.mknod(path, mode, 0);
  },
  mkdir(path, mode = S_IRWXUGO) {
    mode &= S_IRWXUGO | S_ISVTX;
    mode |= S_IFDIR;
    return FS.mknod(path, mode, 0);
  },
  mkdirTree(path, mode = S_IRWXUGO) {
    var dirs = path.split("/");
    var d = "";
    for (var dir of dirs) {
      if (!dir) continue;
      if (d || PATH.isAbs(path)) d += "/";
      d += dir;
      try {
        FS.mkdir(d, mode);
      } catch (e) {
        if (e.errno != EEXIST) throw e;
      }
    }
  },
  mkdev(path, mode, dev = undefined) {
    if (typeof dev === "undefined") {
      dev = mode;
      mode = S_IRUGO | S_IWUGO;
    }
    mode |= S_IFCHR;
    return FS.mknod(path, mode, dev);
  },
  symlink(oldpath, newpath) {
    if (!PATH_FS.resolve(oldpath)) {
      throw new FS.ErrnoError(ENOENT);
    }
    var lookup = FS.lookupPath(newpath, {
      parent: true
    });
    var parent = lookup.node;
    if (!parent) {
      throw new FS.ErrnoError(ENOENT);
    }
    var newname = PATH.basename(newpath);
    var errCode = FS.mayCreate(parent, newname);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    if (!parent.node_ops.symlink) {
      throw new FS.ErrnoError(EPERM);
    }
    return parent.node_ops.symlink(parent, newname, oldpath);
  },
  link(oldpath, newpath, flags) {
    var lookup = FS.lookupPath(newpath, {
      parent: true
    });
    var parent = lookup.node;
    if (!parent) {
      throw new FS.ErrnoError(ENOENT);
    }
    var newname = PATH.basename(newpath);
    var errCode = FS.mayCreate(parent, newname);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    // Hardlinks are only supported by filesystem backends that provide a
    // `link` node op (e.g. NODERAWFS backed by the host). NODEFS omits it:
    // a host hardlink cannot be confined to the mount root.
    if (!parent.node_ops.link) {
      throw new FS.ErrnoError(EMLINK);
    }
    return parent.node_ops.link(parent, newname, oldpath, flags);
  },
  rename(old_path, new_path) {
    var old_dirname = PATH.dirname(old_path);
    var new_dirname = PATH.dirname(new_path);
    var old_name = PATH.basename(old_path);
    var new_name = PATH.basename(new_path);
    // parents must exist
    var lookup, old_dir, new_dir;
    // let the errors from non existent directories percolate up
    lookup = FS.lookupPath(old_path, {
      parent: true
    });
    old_dir = lookup.node;
    lookup = FS.lookupPath(new_path, {
      parent: true
    });
    new_dir = lookup.node;
    if (!old_dir || !new_dir) throw new FS.ErrnoError(ENOENT);
    // need to be part of the same mount
    if (old_dir.mount !== new_dir.mount) {
      throw new FS.ErrnoError(EXDEV);
    }
    // source must exist
    var old_node = FS.lookupNode(old_dir, old_name);
    // old path should not be an ancestor of the new path
    var relative = PATH_FS.relative(old_path, new_dirname);
    if (relative.charAt(0) !== ".") {
      throw new FS.ErrnoError(EINVAL);
    }
    // new path should not be an ancestor of the old path
    relative = PATH_FS.relative(new_path, old_dirname);
    if (relative.charAt(0) !== ".") {
      throw new FS.ErrnoError(ENOTEMPTY);
    }
    // see if the new path already exists
    var new_node;
    try {
      new_node = FS.lookupNode(new_dir, new_name);
    } catch (e) {}
    // early out if nothing needs to change
    if (old_node === new_node) {
      return;
    }
    // we'll need to delete the old entry
    var isdir = FS.isDir(old_node.mode);
    var errCode = FS.mayDelete(old_dir, old_name, isdir);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    // need delete permissions if we'll be overwriting.
    // need create permissions if new doesn't already exist.
    errCode = new_node ? FS.mayDelete(new_dir, new_name, isdir) : FS.mayCreate(new_dir, new_name);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    if (!old_dir.node_ops.rename) {
      throw new FS.ErrnoError(EPERM);
    }
    if (FS.isMountpoint(old_node) || (new_node && FS.isMountpoint(new_node))) {
      throw new FS.ErrnoError(EBUSY);
    }
    // if we are going to change the parent, check write permissions
    if (new_dir !== old_dir) {
      errCode = FS.nodePermissions(old_dir, "w");
      if (errCode) {
        throw new FS.ErrnoError(errCode);
      }
    }
    // remove the node from the lookup hash
    FS.hashRemoveNode(old_node);
    // do the underlying fs rename
    try {
      old_dir.node_ops.rename(old_node, new_dir, new_name);
      // The replaced node is stale now. Evict it only after the rename
      // succeeded: backends like NODEFS report node.id as st_ino.
      if (new_node) {
        FS.hashRemoveNode(new_node);
      }
      // update old node (we do this here to avoid each backend
      // needing to)
      old_node.parent = new_dir;
    } catch (e) {
      throw e;
    } finally {
      // add the node back to the hash (in case node_ops.rename
      // changed its name)
      FS.hashAddNode(old_node);
    }
  },
  rmdir(path) {
    var lookup = FS.lookupPath(path, {
      parent: true
    });
    var parent = lookup.node;
    var name = PATH.basename(path);
    var node = FS.lookupNode(parent, name);
    var errCode = FS.mayDelete(parent, name, true);
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    if (!parent.node_ops.rmdir) {
      throw new FS.ErrnoError(EPERM);
    }
    if (FS.isMountpoint(node)) {
      throw new FS.ErrnoError(EBUSY);
    }
    parent.node_ops.rmdir(parent, name);
    FS.destroyNode(node);
  },
  readdir(path) {
    var lookup = FS.lookupPath(path, {
      follow: true
    });
    var node = lookup.node;
    var readdir = FS.checkOpExists(node.node_ops.readdir, ENOTDIR);
    return readdir(node);
  },
  unlink(path) {
    var lookup = FS.lookupPath(path, {
      parent: true
    });
    var parent = lookup.node;
    if (!parent) {
      throw new FS.ErrnoError(ENOENT);
    }
    var name = PATH.basename(path);
    var node = FS.lookupNode(parent, name);
    var errCode = FS.mayDelete(parent, name, false);
    if (errCode) {
      // According to POSIX, we should map EISDIR to EPERM, but
      // we instead do what Linux does (and we must, as we use
      // the musl linux libc).
      throw new FS.ErrnoError(errCode);
    }
    if (!parent.node_ops.unlink) {
      throw new FS.ErrnoError(EPERM);
    }
    if (FS.isMountpoint(node)) {
      throw new FS.ErrnoError(EBUSY);
    }
    parent.node_ops.unlink(parent, name);
    FS.destroyNode(node);
  },
  readlink(path) {
    var lookup = FS.lookupPath(path);
    var link = lookup.node;
    if (!link) {
      throw new FS.ErrnoError(ENOENT);
    }
    if (!link.node_ops.readlink) {
      throw new FS.ErrnoError(EINVAL);
    }
    return link.node_ops.readlink(link);
  },
  stat(path, dontFollow = false) {
    var lookup = FS.lookupPath(path, {
      follow: !dontFollow
    });
    var node = lookup.node;
    var getattr = FS.checkOpExists(node.node_ops.getattr, EPERM);
    return getattr(node);
  },
  fstat(fd) {
    var stream = FS.getStreamChecked(fd);
    var node = stream.node;
    var getattr = stream.stream_ops.getattr;
    var arg = getattr ? stream : node;
    getattr ??= node.node_ops.getattr;
    FS.checkOpExists(getattr, EPERM);
    return getattr(arg);
  },
  lstat(path) {
    return FS.stat(path, true);
  },
  doChmod(stream, node, mode, dontFollow = false) {
    FS.doSetAttr(stream, node, {
      mode: (mode & S_IALLUGO) | (node.mode & ~S_IALLUGO),
      ctime: Date.now(),
      dontFollow
    });
  },
  chmod(path, mode, dontFollow = false) {
    var node;
    if (typeof path === "string") {
      var lookup = FS.lookupPath(path, {
        follow: !dontFollow
      });
      node = lookup.node;
    } else {
      node = path;
    }
    FS.doChmod(null, node, mode, dontFollow);
  },
  lchmod(path, mode) {
    FS.chmod(path, mode, true);
  },
  fchmod(fd, mode) {
    var stream = FS.getStreamChecked(fd);
    FS.doChmod(stream, stream.node, mode, false);
  },
  doChown(stream, node, dontFollow = false) {
    FS.doSetAttr(stream, node, {
      timestamp: Date.now(),
      dontFollow
    });
  },
  chown(path, uid, gid, dontFollow = false) {
    var node;
    if (typeof path === "string") {
      var lookup = FS.lookupPath(path, {
        follow: !dontFollow
      });
      node = lookup.node;
    } else {
      node = path;
    }
    FS.doChown(null, node, dontFollow);
  },
  lchown(path, uid, gid) {
    FS.chown(path, uid, gid, true);
  },
  fchown(fd, uid, gid) {
    var stream = FS.getStreamChecked(fd);
    FS.doChown(stream, stream.node, false);
  },
  doTruncate(stream, node, len) {
    if (FS.isDir(node.mode)) {
      throw new FS.ErrnoError(EISDIR);
    }
    if (!FS.isFile(node.mode)) {
      throw new FS.ErrnoError(EINVAL);
    }
    var errCode = FS.nodePermissions(node, "w");
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    FS.doSetAttr(stream, node, {
      size: len,
      timestamp: Date.now()
    });
  },
  truncate(path, len) {
    if (len < 0) {
      throw new FS.ErrnoError(EINVAL);
    }
    var node;
    if (typeof path === "string") {
      var lookup = FS.lookupPath(path, {
        follow: true
      });
      node = lookup.node;
    } else {
      node = path;
    }
    FS.doTruncate(null, node, len);
  },
  ftruncate(fd, len) {
    var stream = FS.getStreamChecked(fd);
    if (len < 0 || (stream.flags & O_ACCMODE) === O_RDONLY) {
      throw new FS.ErrnoError(EINVAL);
    }
    FS.doTruncate(stream, stream.node, len);
  },
  utime(path, atime, mtime, dontFollow = false) {
    var lookup = FS.lookupPath(path, {
      follow: !dontFollow
    });
    FS.doSetAttr(null, lookup.node, {
      atime,
      mtime,
      dontFollow
    });
  },
  open(path, flags, mode = S_IRUGO | S_IWUGO) {
    if (path === "") {
      throw new FS.ErrnoError(ENOENT);
    }
    flags = FS_modeStringToFlags(flags);
    if ((flags & O_CREAT)) {
      mode = (mode & S_IALLUGO) | S_IFREG;
    } else {
      mode = 0;
    }
    var node;
    var isDirPath;
    if (typeof path === "object") {
      node = path;
    } else {
      isDirPath = path.endsWith("/");
      // noent_okay makes it so that if the final component of the path
      // doesn't exist, lookupPath returns `node: undefined`. `path` will be
      // updated to point to the target of all symlinks.
      ({node, path} = FS.lookupPath(path, {
        follow: !(flags & O_NOFOLLOW),
        noent_okay: true
      }));
    }
    // perhaps we need to create the node
    var created = false;
    if ((flags & O_CREAT)) {
      if (node) {
        // if O_CREAT and O_EXCL are set, error out if the node already exists
        if ((flags & O_EXCL)) {
          throw new FS.ErrnoError(EEXIST);
        }
      } else if (isDirPath) {
        throw new FS.ErrnoError(EISDIR);
      } else {
        // node doesn't exist, try to create it
        // Ignore the permission bits here to ensure we can `open` this new
        // file below. We use chmod below to apply the permissions once the
        // file is open.
        node = FS.mknod(path, mode | S_IRWXUGO, 0);
        created = true;
      }
    }
    if (!node) {
      throw new FS.ErrnoError(ENOENT);
    }
    // can't truncate a device
    if (FS.isChrdev(node.mode)) {
      flags &= ~O_TRUNC;
    }
    // if asked only for a directory, then this must be one
    if ((flags & O_DIRECTORY) && !FS.isDir(node.mode)) {
      throw new FS.ErrnoError(ENOTDIR);
    }
    // check permissions, if this is not a file we just created now (it is ok to
    // create and write to a file with read-only permissions; it is read-only
    // for later use)
    if (!created) {
      var errCode = FS.mayOpen(node, flags);
      if (errCode) {
        throw new FS.ErrnoError(errCode);
      }
    }
    // do truncation if necessary
    if ((flags & O_TRUNC) && !created) {
      FS.truncate(node, 0);
    }
    // we've already handled these, don't pass down to the underlying vfs
    flags &= ~(O_EXCL | O_TRUNC | O_NOFOLLOW);
    // register the stream with the filesystem
    var stream = FS.createStream({
      node,
      path: FS.getPath(node),
      // we want the absolute path to the node
      flags,
      seekable: true,
      position: 0,
      stream_ops: node.stream_ops,
      // used by the file family libc calls (fopen, fwrite, ferror, etc.)
      ungotten: [],
      error: false
    });
    // call the new stream's open function
    if (stream.stream_ops.open) {
      stream.stream_ops.open(stream);
    }
    if (created) {
      FS.chmod(node, mode & S_IRWXUGO);
    }
    return stream;
  },
  close(stream) {
    if (FS.isClosed(stream)) {
      throw new FS.ErrnoError(EBADF);
    }
    if (stream.getdents) stream.getdents = null;
    // free readdir state
    // The fd is going away: wake anything waiting on it (poll/epoll) with
    // POLLNVAL so a blocking wait unblocks and an epoll registration is evicted
    // on its next derive. Only sockets/pipes/epoll ever carry a wait-queue, so
    // for every other stream (incl. nodeless noderawfs stdio) this is a no-op.
    stream.node?.notifyListeners(POLLNVAL);
    try {
      if (stream.stream_ops.close) {
        stream.stream_ops.close(stream);
      }
    } catch (e) {
      throw e;
    } finally {
      FS.closeStream(stream.fd);
    }
    stream.fd = null;
  },
  isClosed(stream) {
    return stream.fd === null;
  },
  llseek(stream, offset, whence) {
    if (FS.isClosed(stream)) {
      throw new FS.ErrnoError(EBADF);
    }
    if (!stream.seekable || !stream.stream_ops.llseek) {
      throw new FS.ErrnoError(ESPIPE);
    }
    if (whence != SEEK_SET && whence != SEEK_CUR && whence != SEEK_END) {
      throw new FS.ErrnoError(EINVAL);
    }
    stream.position = stream.stream_ops.llseek(stream, offset, whence);
    stream.ungotten = [];
    return stream.position;
  },
  read(stream, buffer, offset, length, position = undefined) {
    if (length < 0 || position < 0) {
      throw new FS.ErrnoError(EINVAL);
    }
    if (FS.isClosed(stream)) {
      throw new FS.ErrnoError(EBADF);
    }
    if ((stream.flags & O_ACCMODE) === O_WRONLY) {
      throw new FS.ErrnoError(EBADF);
    }
    if (FS.isDir(stream.node.mode)) {
      throw new FS.ErrnoError(EISDIR);
    }
    if (!stream.stream_ops.read) {
      throw new FS.ErrnoError(EINVAL);
    }
    var seeking = typeof position !== "undefined";
    if (!seeking) {
      position = stream.position;
    } else if (!stream.seekable) {
      throw new FS.ErrnoError(ESPIPE);
    }
    var bytesRead = stream.stream_ops.read(stream, buffer, offset, length, position);
    if (!seeking) stream.position += bytesRead;
    return bytesRead;
  },
  write(stream, buffer, offset, length, position = undefined, canOwn = undefined) {
    if (length < 0 || position < 0) {
      throw new FS.ErrnoError(EINVAL);
    }
    if (FS.isClosed(stream)) {
      throw new FS.ErrnoError(EBADF);
    }
    if ((stream.flags & O_ACCMODE) === O_RDONLY) {
      throw new FS.ErrnoError(EBADF);
    }
    if (FS.isDir(stream.node.mode)) {
      throw new FS.ErrnoError(EISDIR);
    }
    if (!stream.stream_ops.write) {
      throw new FS.ErrnoError(EINVAL);
    }
    if (stream.seekable && stream.flags & O_APPEND) {
      // seek to the end before writing in append mode
      FS.llseek(stream, 0, SEEK_END);
    }
    var seeking = typeof position !== "undefined";
    if (!seeking) {
      position = stream.position;
    } else if (!stream.seekable) {
      throw new FS.ErrnoError(ESPIPE);
    }
    var bytesWritten = stream.stream_ops.write(stream, buffer, offset, length, position, canOwn);
    if (!seeking) stream.position += bytesWritten;
    return bytesWritten;
  },
  mmap(stream, length, position, prot, flags) {
    // User requests writing to file (prot & PROT_WRITE != 0).
    // Checking if we have permissions to write to the file unless
    // MAP_PRIVATE flag is set. According to POSIX spec it is possible
    // to write to file opened in read-only mode with MAP_PRIVATE flag,
    // as all modifications will be visible only in the memory of
    // the current process.
    if ((prot & PROT_WRITE) && !(flags & MAP_PRIVATE) && (stream.flags & O_ACCMODE) !== O_RDWR) {
      throw new FS.ErrnoError(EACCES);
    }
    if ((stream.flags & O_ACCMODE) === O_WRONLY) {
      throw new FS.ErrnoError(EACCES);
    }
    if (!stream.stream_ops.mmap) {
      throw new FS.ErrnoError(ENODEV);
    }
    if (!length) {
      throw new FS.ErrnoError(EINVAL);
    }
    return stream.stream_ops.mmap(stream, length, position, prot, flags);
  },
  msync(stream, buffer, offset, length, mmapFlags) {
    if (!stream.stream_ops.msync) {
      return 0;
    }
    return stream.stream_ops.msync(stream, buffer, offset, length, mmapFlags);
  },
  ioctl(stream, cmd, arg) {
    if (!stream.stream_ops.ioctl) {
      throw new FS.ErrnoError(ENOTTY);
    }
    return stream.stream_ops.ioctl(stream, cmd, arg);
  },
  readFile(path, opts = {}) {
    opts.flags ??= O_RDONLY;
    opts.encoding ??= "binary";
    if (opts.encoding !== "utf8" && opts.encoding !== "binary") {
      abort(`Invalid encoding type "${opts.encoding}"`);
    }
    var stream = FS.open(path, opts.flags);
    var stat = FS.stat(path);
    var length = stat.size;
    var buf = new Uint8Array(length);
    FS.read(stream, buf, 0, length, 0);
    if (opts.encoding === "utf8") {
      buf = UTF8ArrayToString(buf);
    }
    FS.close(stream);
    return buf;
  },
  writeFile(path, data, opts = {}) {
    opts.flags ??= O_TRUNC | O_CREAT | O_WRONLY;
    var stream = FS.open(path, opts.flags, opts.mode);
    data = FS_fileDataToTypedArray(data);
    FS.write(stream, data, 0, data.byteLength, undefined, opts.canOwn);
    FS.close(stream);
  },
  cwd: () => FS.currentPath,
  chdir(path) {
    var lookup = FS.lookupPath(path, {
      follow: true
    });
    if (lookup.node === null) {
      throw new FS.ErrnoError(ENOENT);
    }
    if (!FS.isDir(lookup.node.mode)) {
      throw new FS.ErrnoError(ENOTDIR);
    }
    var errCode = FS.nodePermissions(lookup.node, "x");
    if (errCode) {
      throw new FS.ErrnoError(errCode);
    }
    FS.currentPath = lookup.path;
  },
  createDefaultDirectories() {
    FS.mkdir("/tmp");
    FS.mkdir("/home");
    FS.mkdir("/home/web_user");
  },
  createDefaultDevices() {
    // create /dev
    FS.mkdir("/dev");
    // setup /dev/null
    FS.registerDevice(FS.makedev(1, 3), {
      read: () => 0,
      write: (stream, buffer, offset, length, pos) => length,
      llseek: () => 0
    });
    FS.mkdev("/dev/null", FS.makedev(1, 3));
    // setup /dev/tty and /dev/tty1
    // stderr needs to print output using err() rather than out()
    // so we register a second tty just for it.
    TTY.register(FS.makedev(5, 0), TTY.default_tty_ops);
    TTY.register(FS.makedev(6, 0), TTY.default_tty1_ops);
    FS.mkdev("/dev/tty", FS.makedev(5, 0));
    FS.mkdev("/dev/tty1", FS.makedev(6, 0));
    // setup /dev/[u]random
    // use a buffer to avoid overhead of individual crypto calls per byte
    var randomBuffer = new Uint8Array(1024), randomLeft = 0;
    var randomByte = () => {
      if (!randomLeft) {
        randomFill(randomBuffer);
        randomLeft = randomBuffer.byteLength;
      }
      return randomBuffer[--randomLeft];
    };
    FS.createDevice("/dev", "random", randomByte);
    FS.createDevice("/dev", "urandom", randomByte);
    // we're not going to emulate the actual shm device,
    // just create the tmp dirs that reside in it commonly
    FS.mkdir("/dev/shm");
    FS.mkdir("/dev/shm/tmp");
  },
  createSpecialDirectories() {
    // create /proc/self/fd which allows /proc/self/fd/6 => readlink gives the
    // name of the stream for fd 6 (see test_unistd_ttyname)
    FS.mkdir("/proc");
    var proc_self = FS.mkdir("/proc/self");
    FS.mkdir("/proc/self/fd");
    FS.mount({
      mount() {
        var node = FS.createNode(proc_self, "fd", S_IFDIR | S_IRWXUGO, S_IXUGO);
        node.stream_ops = {
          llseek: MEMFS.stream_ops.llseek
        };
        node.node_ops = {
          lookup(parent, name) {
            var fd = +name;
            var stream = FS.getStreamChecked(fd);
            var ret = {
              parent: null,
              mount: {
                mountpoint: "fake"
              },
              node_ops: {
                readlink: () => stream.path
              },
              id: fd + 1
            };
            ret.parent = ret;
            // make it look like a simple root node
            return ret;
          },
          readdir() {
            return Array.from(FS.streams.entries()).filter(([k, v]) => v).map(([k, v]) => k.toString());
          }
        };
        return node;
      }
    }, {}, "/proc/self/fd");
  },
  createStandardStreams(input, output, error) {
    // TODO deprecate the old functionality of a single
    // input / output callback and that utilizes FS.createDevice
    // and instead require a unique set of stream ops
    // by default, we symlink the standard streams to the
    // default tty devices. however, if the standard streams
    // have been overwritten we create a unique device for
    // them instead.
    if (input) {
      FS.createDevice("/dev", "stdin", input);
    } else {
      FS.symlink("/dev/tty", "/dev/stdin");
    }
    if (output) {
      FS.createDevice("/dev", "stdout", null, output);
    } else {
      FS.symlink("/dev/tty", "/dev/stdout");
    }
    if (error) {
      FS.createDevice("/dev", "stderr", null, error);
    } else {
      FS.symlink("/dev/tty1", "/dev/stderr");
    }
    // open default streams for the stdin, stdout and stderr devices
    var stdin = FS.open("/dev/stdin", O_RDONLY);
    var stdout = FS.open("/dev/stdout", O_WRONLY);
    var stderr = FS.open("/dev/stderr", O_WRONLY);
  },
  staticInit() {
    FS.nameTable.length = 4096;
    FS.mount(MEMFS, {}, "/");
    FS.createDefaultDirectories();
    FS.createDefaultDevices();
    FS.createSpecialDirectories();
  },
  init(input = undefined, output = undefined, error = undefined) {
    FS.initialized = true;
    // Allow Module.stdin etc. to provide defaults, if none explicitly passed to us here
    FS.createStandardStreams(input, output, error);
  },
  quit() {
    FS.initialized = false;
    // force-flush all streams, so we get musl std streams printed out
    // close all of our streams
    for (var stream of FS.streams) {
      if (stream) {
        FS.close(stream);
      }
    }
  },
  analyzePath(path, dontResolveLastLink = false) {
    // operate from within the context of the symlink's target
    try {
      var lookup = FS.lookupPath(path, {
        follow: !dontResolveLastLink
      });
      path = lookup.path;
    } catch (e) {}
    var ret = {
      isRoot: false,
      exists: false,
      error: 0,
      name: null,
      path: null,
      object: null,
      parentExists: false,
      parentPath: null,
      parentObject: null
    };
    try {
      var lookup = FS.lookupPath(path, {
        parent: true
      });
      ret.parentExists = true;
      ret.parentPath = lookup.path;
      ret.parentObject = lookup.node;
      ret.name = PATH.basename(path);
      lookup = FS.lookupPath(path, {
        follow: !dontResolveLastLink
      });
      ret.exists = true;
      ret.path = lookup.path;
      ret.object = lookup.node;
      ret.name = lookup.node.name;
      ret.isRoot = lookup.path === "/";
    } catch (e) {
      ret.error = e.errno;
    }
    return ret;
  },
  createPath(parent, path, canRead = undefined, canWrite = undefined) {
    parent = typeof parent === "string" ? parent : FS.getPath(parent);
    var parts = path.split("/").reverse();
    while (parts.length) {
      var part = parts.pop();
      if (!part) continue;
      var current = PATH.join2(parent, part);
      try {
        FS.mkdir(current);
      } catch (e) {
        if (e.errno != EEXIST) throw e;
      }
      parent = current;
    }
    return current;
  },
  createFile(parent, name, properties, canRead = undefined, canWrite = undefined) {
    var path = PATH.join2(typeof parent === "string" ? parent : FS.getPath(parent), name);
    var mode = FS_getMode(canRead, canWrite);
    return FS.create(path, mode);
  },
  createDataFile(parent, name, data = undefined, canRead = undefined, canWrite = undefined, canOwn = undefined) {
    var path = name;
    if (parent) {
      parent = typeof parent === "string" ? parent : FS.getPath(parent);
      path = name ? PATH.join2(parent, name) : parent;
    }
    var mode = FS_getMode(canRead, canWrite);
    var node = FS.create(path, mode);
    if (data) {
      data = FS_fileDataToTypedArray(data);
      // make sure we can write to the file
      FS.chmod(node, mode | S_IWUGO);
      var stream = FS.open(node, O_TRUNC | O_CREAT | O_WRONLY);
      FS.write(stream, data, 0, data.length, 0, canOwn);
      FS.close(stream);
      FS.chmod(node, mode);
    }
  },
  createDevice(parent, name, input = undefined, output = undefined) {
    var path = PATH.join2(typeof parent === "string" ? parent : FS.getPath(parent), name);
    var mode = FS_getMode(!!input, !!output);
    FS.createDevice.major ??= 64;
    var dev = FS.makedev(FS.createDevice.major++, 0);
    // Create a fake device that a set of stream ops to emulate
    // the old behavior.
    FS.registerDevice(dev, {
      open(stream) {
        stream.seekable = false;
      },
      close(stream) {
        // flush any pending line data
        if (output?.buffer?.length) {
          output(10);
        }
      },
      read(stream, buffer, offset, length, pos) {
        var bytesRead = 0;
        for (var i = 0; i < length; i++) {
          var result;
          try {
            result = input();
          } catch (e) {
            throw new FS.ErrnoError(EIO);
          }
          if (result === undefined && !bytesRead) {
            throw new FS.ErrnoError(EAGAIN);
          }
          if (result === null || result === undefined) break;
          bytesRead++;
          buffer[offset + i] = result;
        }
        if (bytesRead) {
          stream.node.atime = Date.now();
        }
        return bytesRead;
      },
      write(stream, buffer, offset, length, pos) {
        for (var i = 0; i < length; i++) {
          try {
            output(buffer[offset + i]);
          } catch (e) {
            throw new FS.ErrnoError(EIO);
          }
        }
        if (length) {
          stream.node.mtime = stream.node.ctime = Date.now();
        }
        return i;
      }
    });
    return FS.mkdev(path, mode, dev);
  },
  forceLoadFile(obj) {
    if (obj.isDevice || obj.isFolder || obj.link || obj.contents) return true;
    if (globalThis.XMLHttpRequest) {
      abort("Lazy loading should have been performed (contents set) in createLazyFile, but it was not. Lazy loading only works in web workers. Use --embed-file or --preload-file in emcc on the main thread.");
    } else {
      // Command-line.
      try {
        obj.contents = readBinary(obj.url);
      } catch (e) {
        throw new FS.ErrnoError(EIO);
      }
    }
  },
  createLazyFile(parent, name, url, canRead = undefined, canWrite = undefined) {
    // Lazy chunked Uint8Array (implements get and length from Uint8Array).
    // Actual getting is abstracted away for eventual reuse.
    class LazyUint8Array {
      lengthKnown=false;
      chunks=[];
      // Loaded chunks. Index is the chunk number
      get(idx) {
        if (idx > this.length - 1 || idx < 0) {
          return undefined;
        }
        var chunkOffset = idx % this.chunkSize;
        var chunkNum = (idx / this.chunkSize) | 0;
        return this.getter(chunkNum)[chunkOffset];
      }
      setDataGetter(getter) {
        this.getter = getter;
      }
      cacheLength() {
        // Find length
        var xhr = new XMLHttpRequest;
        xhr.open("HEAD", url, false);
        xhr.send(null);
        if (!(xhr.status >= 200 && xhr.status < 300 || xhr.status === 304)) abort(`Couldn't load ${url}. Status: ${xhr.status}`);
        var datalength = Number(xhr.getResponseHeader("Content-length"));
        var header;
        var hasByteServing = (header = xhr.getResponseHeader("Accept-Ranges")) && header === "bytes";
        var usesGzip = (header = xhr.getResponseHeader("Content-Encoding")) && header === "gzip";
        var chunkSize = 1024 * 1024;
        // Chunk size in bytes
        if (!hasByteServing) chunkSize = datalength;
        // Function to get a range from the remote URL.
        var doXHR = (from, to) => {
          if (from > to) abort(`invalid range (${from}, ${to}) or no bytes requested!`);
          if (to > datalength - 1) abort(`only ${datalength} bytes available! programmer error!`);
          // TODO: Use mozResponseArrayBuffer, responseStream, etc. if available.
          var xhr = new XMLHttpRequest;
          xhr.open("GET", url, false);
          if (datalength !== chunkSize) xhr.setRequestHeader("Range", `bytes=${from}-${to}`);
          // Some hints to the browser that we want binary data.
          xhr.responseType = "arraybuffer";
          if (xhr.overrideMimeType) {
            xhr.overrideMimeType("text/plain; charset=x-user-defined");
          }
          xhr.send(null);
          if (!(xhr.status >= 200 && xhr.status < 300 || xhr.status === 304)) abort(`Couldn't load ${url}. Status: ${xhr.status}`);
          if (xhr.response !== undefined) {
            return new Uint8Array(/** @type{Array<number>} */ (xhr.response || []));
          }
          return intArrayFromString(xhr.responseText ?? "", true);
        };
        var lazyArray = this;
        lazyArray.setDataGetter(chunkNum => {
          var start = chunkNum * chunkSize;
          var end = (chunkNum + 1) * chunkSize - 1;
          // including this byte
          end = Math.min(end, datalength - 1);
          // if datalength-1 is selected, this is the last block
          if (typeof lazyArray.chunks[chunkNum] === "undefined") {
            lazyArray.chunks[chunkNum] = doXHR(start, end);
          }
          if (typeof lazyArray.chunks[chunkNum] === "undefined") abort("doXHR failed!");
          return lazyArray.chunks[chunkNum];
        });
        if (usesGzip || !datalength) {
          // if the server uses gzip or doesn't supply the length, we have to download the whole file to get the (uncompressed) length
          chunkSize = datalength = 1;
          // this will force getter(0)/doXHR do download the whole file
          datalength = this.getter(0).length;
          chunkSize = datalength;
          out("LazyFiles on gzip forces download of the whole file when length is accessed");
        }
        this._length = datalength;
        this._chunkSize = chunkSize;
        this.lengthKnown = true;
      }
      get length() {
        if (!this.lengthKnown) {
          this.cacheLength();
        }
        return this._length;
      }
      get chunkSize() {
        if (!this.lengthKnown) {
          this.cacheLength();
        }
        return this._chunkSize;
      }
    }
    if (globalThis.XMLHttpRequest) {
      if (!ENVIRONMENT_IS_WORKER) abort("Cannot do synchronous binary XHRs outside webworkers in modern browsers. Use --embed-file or --preload-file in emcc");
      var lazyArray = new LazyUint8Array;
      var properties = {
        isDevice: false,
        contents: lazyArray
      };
    } else {
      var properties = {
        isDevice: false,
        url
      };
    }
    var node = FS.createFile(parent, name, properties, canRead, canWrite);
    // This is a total hack, but I want to get this lazy file code out of the
    // core of MEMFS. If we want to keep this lazy file concept I feel it should
    // be its own thin LAZYFS proxying calls to MEMFS.
    if (properties.contents) {
      node.contents = properties.contents;
    } else if (properties.url) {
      node.contents = null;
      node.url = properties.url;
    }
    // Add a function that defers querying the file size until it is asked the first time.
    Object.defineProperties(node, {
      usedBytes: {
        get: function() {
          return this.contents.length;
        }
      }
    });
    // override each stream op with one that tries to force load the lazy file first
    var stream_ops = {};
    for (const [key, fn] of Object.entries(node.stream_ops)) {
      stream_ops[key] = (...args) => {
        FS.forceLoadFile(node);
        return fn(...args);
      };
    }
    function writeChunks(stream, buffer, offset, length, position) {
      var contents = stream.node.contents;
      if (position >= contents.length) return 0;
      var size = Math.min(contents.length - position, length);
      if (contents.slice) {
        // normal array
        for (var i = 0; i < size; i++) {
          buffer[offset + i] = contents[position + i];
        }
      } else {
        for (var i = 0; i < size; i++) {
          // LazyUint8Array from sync binary XHR
          buffer[offset + i] = contents.get(position + i);
        }
      }
      return size;
    }
    // use a custom read function
    stream_ops.read = (stream, buffer, offset, length, position) => {
      FS.forceLoadFile(node);
      return writeChunks(stream, buffer, offset, length, position);
    };
    // use a custom mmap function
    stream_ops.mmap = (stream, length, position, prot, flags) => {
      FS.forceLoadFile(node);
      var ptr = mmapAlloc(length);
      if (!ptr) {
        throw new FS.ErrnoError(ENOMEM);
      }
      writeChunks(stream, (growMemViews(), HEAP8), ptr, length, position);
      return {
        ptr,
        allocated: true
      };
    };
    node.stream_ops = stream_ops;
    return node;
  }
};

const AT_FDCWD = -100;

var UTF8ToString_cache = {};

/**
   * Given a pointer 'ptr' to a null-terminated UTF8-encoded string in the
   * emscripten HEAP, returns a copy of that string as a Javascript String object.
   *
   * @param {number} ptr
   * @param {number=} maxBytesToRead - An optional length that specifies the
   *   maximum number of bytes to read. You can omit this parameter to scan the
   *   string until the first 0 byte. If maxBytesToRead is passed, and the string
   *   at [ptr, ptr+maxBytesToReadr[ contains a null byte in the middle, then the
   *   string will cut short at that byte index.
   * @param {boolean=} ignoreNul - If true, the function will not stop on a NUL character.
   * @return {string}
   */ var UTF8ToString = (ptr, maxBytesToRead, ignoreNul) => {
  // Only cache full string reads (when maxBytesToRead is omitted).
  // We use `== null` here since its shorter than `=== undefined`
  var useCache = maxBytesToRead == null && ptr >= 1024 && ptr < 21657792;
  if (useCache) {
    var rtn = UTF8ToString_cache[ptr];
    if (rtn != null) {
      return rtn;
    }
  }
  var rtn = ptr ? UTF8ArrayToString((growMemViews(), HEAPU8), ptr, maxBytesToRead, ignoreNul) : "";
  if (useCache) {
    UTF8ToString_cache[ptr] = rtn;
  }
  return rtn;
};

var SYSCALLS = {
  currentUmask: 18,
  calculateAt(dirfd, path, allowEmpty = false) {
    if (PATH.isAbs(path)) {
      return path;
    }
    // relative path
    var dir;
    if (dirfd === AT_FDCWD) {
      dir = FS.cwd();
    } else {
      var dirstream = SYSCALLS.getStreamFromFD(dirfd);
      dir = dirstream.path;
    }
    if (path.length == 0) {
      if (!allowEmpty) {
        throw new FS.ErrnoError(ENOENT);
      }
      return dir;
    }
    return dir + "/" + path;
  },
  writeStat(buf, stat) {
    (growMemViews(), HEAPU32)[((buf) >> 2)] = stat.dev;
    (growMemViews(), HEAPU32)[(((buf) + (4)) >> 2)] = stat.mode;
    (growMemViews(), HEAPU32)[(((buf) + (8)) >> 2)] = stat.nlink;
    (growMemViews(), HEAPU32)[(((buf) + (12)) >> 2)] = stat.uid;
    (growMemViews(), HEAPU32)[(((buf) + (16)) >> 2)] = stat.gid;
    (growMemViews(), HEAPU32)[(((buf) + (20)) >> 2)] = stat.rdev;
    (growMemViews(), HEAP64)[(((buf) + (24)) >> 3)] = BigInt(stat.size);
    (growMemViews(), HEAP32)[(((buf) + (32)) >> 2)] = 4096;
    (growMemViews(), HEAP32)[(((buf) + (36)) >> 2)] = stat.blocks;
    var atime = stat.atime.getTime();
    var mtime = stat.mtime.getTime();
    var ctime = stat.ctime.getTime();
    (growMemViews(), HEAP64)[(((buf) + (40)) >> 3)] = BigInt(Math.floor(atime / 1e3));
    (growMemViews(), HEAPU32)[(((buf) + (48)) >> 2)] = (atime % 1e3) * 1e3 * 1e3;
    (growMemViews(), HEAP64)[(((buf) + (56)) >> 3)] = BigInt(Math.floor(mtime / 1e3));
    (growMemViews(), HEAPU32)[(((buf) + (64)) >> 2)] = (mtime % 1e3) * 1e3 * 1e3;
    (growMemViews(), HEAP64)[(((buf) + (72)) >> 3)] = BigInt(Math.floor(ctime / 1e3));
    (growMemViews(), HEAPU32)[(((buf) + (80)) >> 2)] = (ctime % 1e3) * 1e3 * 1e3;
    (growMemViews(), HEAP64)[(((buf) + (88)) >> 3)] = BigInt(stat.ino);
    return 0;
  },
  writeStatFs(buf, stats) {
    (growMemViews(), HEAPU32)[(((buf) + (4)) >> 2)] = stats.bsize;
    (growMemViews(), HEAPU32)[(((buf) + (60)) >> 2)] = stats.bsize;
    (growMemViews(), HEAP64)[(((buf) + (8)) >> 3)] = BigInt(stats.blocks);
    (growMemViews(), HEAP64)[(((buf) + (16)) >> 3)] = BigInt(stats.bfree);
    (growMemViews(), HEAP64)[(((buf) + (24)) >> 3)] = BigInt(stats.bavail);
    (growMemViews(), HEAP64)[(((buf) + (32)) >> 3)] = BigInt(stats.files);
    (growMemViews(), HEAP64)[(((buf) + (40)) >> 3)] = BigInt(stats.ffree);
    (growMemViews(), HEAPU32)[(((buf) + (48)) >> 2)] = stats.fsid;
    (growMemViews(), HEAPU32)[(((buf) + (64)) >> 2)] = stats.flags;
    // ST_NOSUID
    (growMemViews(), HEAPU32)[(((buf) + (56)) >> 2)] = stats.namelen;
  },
  doMsync(addr, stream, len, flags, offset) {
    if (!FS.isFile(stream.node.mode)) {
      throw new FS.ErrnoError(ENODEV);
    }
    if (flags & MAP_PRIVATE) {
      // MAP_PRIVATE calls need not to be synced back to underlying fs
      return 0;
    }
    var buffer = (growMemViews(), HEAPU8).subarray(addr, addr + len);
    FS.msync(stream, buffer, offset, len, flags);
  },
  getStreamFromFD(fd) {
    var stream = FS.getStreamChecked(fd);
    return stream;
  },
  varargs: undefined,
  getStr(ptr) {
    var ret = UTF8ToString(ptr);
    return ret;
  }
};

function ___syscall_chmod(path, mode) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(3, 0, 1, path, mode);
  try {
    path = SYSCALLS.getStr(path);
    FS.chmod(path, mode);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_dup(fd) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(4, 0, 1, fd);
  try {
    var old = SYSCALLS.getStreamFromFD(fd);
    return FS.dupStream(old).fd;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const R_OK = 4;

const S_IRWXO = 7;

const W_OK = 2;

const X_OK = 1;

function ___syscall_faccessat(dirfd, path, amode, flags) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(5, 0, 1, dirfd, path, amode, flags);
  try {
    path = SYSCALLS.getStr(path);
    path = SYSCALLS.calculateAt(dirfd, path);
    if (amode & ~S_IRWXO) {
      // need a valid mode
      return -EINVAL;
    }
    var lookup = FS.lookupPath(path, {
      follow: true
    });
    var node = lookup.node;
    if (!node) {
      return -ENOENT;
    }
    var perms = "";
    if (amode & R_OK) perms += "r";
    if (amode & W_OK) perms += "w";
    if (amode & X_OK) perms += "x";
    if (perms && FS.nodePermissions(node, perms)) {
      return -EACCES;
    }
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_fchmod(fd, mode) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(6, 0, 1, fd, mode);
  try {
    FS.fchmod(fd, mode);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_fchown32(fd, owner, group) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(7, 0, 1, fd, owner, group);
  try {
    FS.fchown(fd, owner, group);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const F_DUPFD = 0;

const F_GETFD = 1;

const F_GETFL = 3;

const F_GETLK = 12;

const F_SETFD = 2;

const F_SETFL = 4;

const F_SETLK = 13;

const F_SETLKW = 14;

const F_UNLCK = 2;

/** @type {!Int16Array} */ var HEAP16;

const O_ASYNC = 8192;

const O_DIRECT = 16384;

const O_NOATIME = 262144;

const O_NONBLOCK = 2048;

var syscallGetVarargI = () => {
  // the `+` prepended here is necessary to convince the JSCompiler that varargs is indeed a number.
  var ret = (growMemViews(), HEAP32)[((+SYSCALLS.varargs) >> 2)];
  SYSCALLS.varargs += 4;
  return ret;
};

function ___syscall_fcntl64(fd, cmd, varargs) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(8, 0, 1, fd, cmd, varargs);
  SYSCALLS.varargs = varargs;
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    switch (cmd) {
     case F_DUPFD:
      {
        var arg = syscallGetVarargI();
        if (arg < 0) {
          return -EINVAL;
        }
        while (FS.streams[arg]) {
          arg++;
        }
        var newStream;
        newStream = FS.dupStream(stream, arg);
        return newStream.fd;
      }

     case F_GETFD:
     case F_SETFD:
      return 0;

     // FD_CLOEXEC makes no sense for a single process.
      case F_GETFL:
      return stream.flags;

     case F_SETFL:
      {
        var arg = syscallGetVarargI();
        var mask = O_APPEND | O_ASYNC | O_DIRECT | O_NOATIME | O_NONBLOCK;
        stream.flags = (stream.flags & ~mask) | (arg & mask);
        return 0;
      }

     case F_GETLK:
      {
        var arg = syscallGetVarargP();
        var offset = 0;
        // We're always unlocked.
        (growMemViews(), HEAP16)[(((arg) + (offset)) >> 1)] = F_UNLCK;
        return 0;
      }

     case F_SETLK:
     case F_SETLKW:
      // Pretend that the locking is successful. These are process-level locks,
      // and Emscripten programs are a single process. If we supported linking a
      // filesystem between programs, we'd need to do more here.
      // See https://github.com/emscripten-core/emscripten/issues/23697
      return 0;
    }
    return -EINVAL;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_fstat64(fd, buf) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(9, 0, 1, fd, buf);
  try {
    return SYSCALLS.writeStat(buf, FS.fstat(fd));
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const INT53_MAX = 9007199254740992;

const INT53_MIN = -9007199254740992;

var bigintToI53Checked = num => (num < INT53_MIN || num > INT53_MAX) ? NaN : Number(num);

function ___syscall_ftruncate64(fd, length) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(10, 0, 1, fd, length);
  length = bigintToI53Checked(length);
  try {
    if (isNaN(length)) return -EFBIG;
    FS.ftruncate(fd, length);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const ERANGE = 68;

var stringToUTF8 = (str, outPtr, maxBytesToWrite) => stringToUTF8Array(str, (growMemViews(), 
HEAPU8), outPtr, maxBytesToWrite);

function ___syscall_getcwd(buf, size) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(11, 0, 1, buf, size);
  try {
    if (!size) return -EINVAL;
    var cwd = FS.cwd();
    var cwdLengthInBytes = lengthBytesUTF8(cwd) + 1;
    if (size < cwdLengthInBytes) return -ERANGE;
    stringToUTF8(cwd, buf, size);
    return cwdLengthInBytes;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

var ___syscall_geteuid32 = () => 0;

const FIONBIO = 21537;

const FIONREAD = 21531;

const NCCS = 32;

const TCFLSH = 21515;

const TCGETA = 21509;

const TCGETS = 21505;

const TCSETA = 21510;

const TCSETAF = 21512;

const TCSETAW = 21511;

const TCSETS = 21506;

const TCSETSF = 21508;

const TCSETSW = 21507;

const TIOCGPGRP = 21519;

const TIOCGWINSZ = 21523;

const TIOCSPGRP = 21520;

const TIOCSWINSZ = 21524;

function ___syscall_ioctl(fd, op, varargs) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(12, 0, 1, fd, op, varargs);
  SYSCALLS.varargs = varargs;
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    switch (op) {
     case TCGETA:
      {
        if (!stream.tty) return -ENOTTY;
        return 0;
      }

     case TCGETS:
      {
        if (!stream.tty) return -ENOTTY;
        if (stream.tty.ops.ioctl_tcgets) {
          var termios = stream.tty.ops.ioctl_tcgets(stream);
          var argp = syscallGetVarargP();
          (growMemViews(), HEAP32)[((argp) >> 2)] = termios.c_iflag || 0;
          (growMemViews(), HEAP32)[(((argp) + (4)) >> 2)] = termios.c_oflag || 0;
          (growMemViews(), HEAP32)[(((argp) + (8)) >> 2)] = termios.c_cflag || 0;
          (growMemViews(), HEAP32)[(((argp) + (12)) >> 2)] = termios.c_lflag || 0;
          for (var i = 0; i < NCCS; i++) {
            (growMemViews(), HEAP8)[(argp + i) + (17)] = termios.c_cc[i] || 0;
          }
          return 0;
        }
        return 0;
      }

     case TCSETA:
     case TCSETAW:
     case TCSETAF:
      {
        if (!stream.tty) return -ENOTTY;
        return 0;
      }

     case TCSETS:
     case TCSETSW:
     case TCSETSF:
      {
        if (!stream.tty) return -ENOTTY;
        if (stream.tty.ops.ioctl_tcsets) {
          var argp = syscallGetVarargP();
          var c_iflag = (growMemViews(), HEAP32)[((argp) >> 2)];
          var c_oflag = (growMemViews(), HEAP32)[(((argp) + (4)) >> 2)];
          var c_cflag = (growMemViews(), HEAP32)[(((argp) + (8)) >> 2)];
          var c_lflag = (growMemViews(), HEAP32)[(((argp) + (12)) >> 2)];
          var c_cc = [];
          for (var i = 0; i < NCCS; i++) {
            c_cc.push((growMemViews(), HEAP8)[(argp + i) + (17)]);
          }
          return stream.tty.ops.ioctl_tcsets(stream.tty, op, {
            c_iflag,
            c_oflag,
            c_cflag,
            c_lflag,
            c_cc
          });
        }
        return 0;
      }

     case TIOCGPGRP:
      {
        if (!stream.tty) return -ENOTTY;
        var argp = syscallGetVarargP();
        (growMemViews(), HEAP32)[((argp) >> 2)] = 0;
        return 0;
      }

     case TIOCSPGRP:
      {
        if (!stream.tty) return -ENOTTY;
        return -EINVAL;
      }

     case FIONBIO:
     case FIONREAD:
      {
        var argp = syscallGetVarargP();
        return FS.ioctl(stream, op, argp);
      }

     case TIOCGWINSZ:
      {
        // TODO: in theory we should write to the winsize struct that gets
        // passed in, but for now musl doesn't read anything on it
        if (!stream.tty) return -ENOTTY;
        if (stream.tty.ops.ioctl_tiocgwinsz) {
          var winsize = stream.tty.ops.ioctl_tiocgwinsz(stream.tty);
          var argp = syscallGetVarargP();
          (growMemViews(), HEAP16)[((argp) >> 1)] = winsize[0];
          (growMemViews(), HEAP16)[(((argp) + (2)) >> 1)] = winsize[1];
        }
        return 0;
      }

     case TIOCSWINSZ:
      {
        // TODO: technically, this ioctl call should change the window size.
        // but, since emscripten doesn't have any concept of a terminal window
        // yet, we'll just silently throw it away as we do TIOCGWINSZ
        if (!stream.tty) return -ENOTTY;
        return 0;
      }

     case TCFLSH:
      {
        if (!stream.tty) return -ENOTTY;
        return 0;
      }

     default:
      return -EINVAL;
    }
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_lstat64(path, buf) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(13, 0, 1, path, buf);
  try {
    path = SYSCALLS.getStr(path);
    return SYSCALLS.writeStat(buf, FS.lstat(path));
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_mkdirat(dirfd, path, mode) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(14, 0, 1, dirfd, path, mode);
  try {
    path = SYSCALLS.getStr(path);
    path = SYSCALLS.calculateAt(dirfd, path);
    mode &= ~SYSCALLS.currentUmask;
    FS.mkdir(path, mode);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const AT_EMPTY_PATH = 4096;

const AT_NO_AUTOMOUNT = 2048;

const AT_SYMLINK_NOFOLLOW = 256;

function ___syscall_newfstatat(dirfd, path, buf, flags) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(15, 0, 1, dirfd, path, buf, flags);
  try {
    path = SYSCALLS.getStr(path);
    var nofollow = flags & AT_SYMLINK_NOFOLLOW;
    var allowEmpty = flags & AT_EMPTY_PATH;
    flags = flags & (~(AT_SYMLINK_NOFOLLOW | AT_EMPTY_PATH | AT_NO_AUTOMOUNT));
    path = SYSCALLS.calculateAt(dirfd, path, allowEmpty);
    return SYSCALLS.writeStat(buf, nofollow ? FS.lstat(path) : FS.stat(path));
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_openat(dirfd, path, flags, varargs) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(16, 0, 1, dirfd, path, flags, varargs);
  SYSCALLS.varargs = varargs;
  try {
    path = SYSCALLS.getStr(path);
    path = SYSCALLS.calculateAt(dirfd, path);
    var mode = varargs ? syscallGetVarargI() : 0;
    if (flags & O_CREAT) {
      mode &= ~SYSCALLS.currentUmask;
    }
    return FS.open(path, flags, mode).fd;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const POLLERR = 8;

const POLLHUP = 16;

const POLLIN = 1;

const POLLOUT = 4;

var pollOne = (fd, events) => {
  var stream = FS.getStream(fd);
  if (!stream) return POLLNVAL;
  // Streams without a poll handler (regular files, incl. NODERAWFS/NODEFS
  // which leave stream_ops unset) are treated as always readable+writable.
  var flags = stream.stream_ops?.poll?.(stream) ?? (POLLIN | POLLOUT);
  return flags & (events | POLLERR | POLLHUP | POLLNVAL);
};

var doPollAsync = (fds, nfds, timeout) => new Promise(resolve => {
  var regs = [];
  var timer;
  var done = false;
  function derive() {
    var count = 0;
    for (var i = 0, pollfd = fds; i < nfds; i++, pollfd += 8) {
      var revents = pollOne((growMemViews(), HEAP32)[((pollfd) >> 2)], (growMemViews(), 
      HEAP16)[(((pollfd) + (4)) >> 1)]);
      if (revents) count++;
      (growMemViews(), HEAP16)[(((pollfd) + (6)) >> 1)] = revents;
    }
    return count;
  }
  function finish(count) {
    if (done) return;
    done = true;
    for (var r of regs) r.listeners.delete(r.entry);
    if (timer) clearTimeout(timer);
    resolve(count);
  }
  var count = derive();
  if (count || !timeout) {
    finish(count);
  } else {
    function recheck() {
      if (done) return;
      var c = derive();
      if (c) finish(c);
    }
    for (var i = 0, pollfd = fds; i < nfds; i++, pollfd += 8) {
      var stream = FS.getStream((growMemViews(), HEAP32)[((pollfd) >> 2)]);
      if (stream) regs.push(stream.node.addListener(recheck));
    }
    if (timeout > 0) timer = setTimeout(() => finish(0), timeout);
  }
});

var doPollSync = (fds, nfds) => {
  var count = 0;
  for (var i = 0, pollfd = fds; i < nfds; i++, pollfd += 8) {
    var revents = pollOne((growMemViews(), HEAP32)[((pollfd) >> 2)], (growMemViews(), 
    HEAP16)[(((pollfd) + (4)) >> 1)]);
    if (revents) count++;
    (growMemViews(), HEAP16)[(((pollfd) + (6)) >> 1)] = revents;
  }
  return count;
};

function ___syscall_poll(fds, nfds, timeout) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(17, 0, 2, fds, nfds, timeout);
  return (((fds, nfds, timeout, sync) => {
    try {
      // When proxied from a worker (PTHREADS) or able to suspend (ASYNCIFY/JSPI),
      // block on the wait-queue. This must run for every timeout (including zero):
      // a proxied syscall's return is awaited by the caller thread, so it has to
      // be a Promise even for a probe.
      if (!sync) {
        return doPollAsync(fds, nfds, timeout);
      }
      var count = doPollSync(fds, nfds);
      return count;
    } catch (e) {
      if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
      return -e.errno;
    }
  }))(fds, nfds, timeout, !PThread.currentProxiedOperationCallerThread);
}

function ___syscall_poll_nonblocking(fds, nfds) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(18, 0, 1, fds, nfds);
  try {
    return doPollSync(fds, nfds);
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_readlinkat(dirfd, path, buf, bufsize) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(19, 0, 1, dirfd, path, buf, bufsize);
  try {
    path = SYSCALLS.getStr(path);
    path = SYSCALLS.calculateAt(dirfd, path);
    if (bufsize <= 0) return -EINVAL;
    var ret = FS.readlink(path);
    var len = Math.min(bufsize, lengthBytesUTF8(ret));
    var endChar = (growMemViews(), HEAP8)[buf + len];
    stringToUTF8(ret, buf, bufsize + 1);
    // readlink is one of the rare functions that write out a C string, but does never append a null to the output buffer(!)
    // stringToUTF8() always appends a null byte, so restore the character under the null byte after the write.
    (growMemViews(), HEAP8)[buf + len] = endChar;
    return len;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const AF_INET = 2;

const EAFNOSUPPORT = 5;

const EALREADY = 7;

const ECONNREFUSED = 14;

const EDESTADDRREQ = 17;

const EHOSTUNREACH = 23;

const EISCONN = 30;

const ENOTCONN = 53;

const EOPNOTSUPP = 138;

const EPROTONOSUPPORT = 66;

var ERRNO_CODES = {
  "EPERM": 63,
  "ENOENT": 44,
  "ESRCH": 71,
  "EINTR": 27,
  "EIO": 29,
  "ENXIO": 60,
  "E2BIG": 1,
  "ENOEXEC": 45,
  "EBADF": 8,
  "ECHILD": 12,
  "EAGAIN": 6,
  "EWOULDBLOCK": 6,
  "ENOMEM": 48,
  "EACCES": 2,
  "EFAULT": 21,
  "ENOTBLK": 105,
  "EBUSY": 10,
  "EEXIST": 20,
  "EXDEV": 75,
  "ENODEV": 43,
  "ENOTDIR": 54,
  "EISDIR": 31,
  "EINVAL": 28,
  "ENFILE": 41,
  "EMFILE": 33,
  "ENOTTY": 59,
  "ETXTBSY": 74,
  "EFBIG": 22,
  "ENOSPC": 51,
  "ESPIPE": 70,
  "EROFS": 69,
  "EMLINK": 34,
  "EPIPE": 64,
  "EDOM": 18,
  "ERANGE": 68,
  "ENOMSG": 49,
  "EIDRM": 24,
  "ECHRNG": 106,
  "EL2NSYNC": 156,
  "EL3HLT": 107,
  "EL3RST": 108,
  "ELNRNG": 109,
  "EUNATCH": 110,
  "ENOCSI": 111,
  "EL2HLT": 112,
  "EDEADLK": 16,
  "ENOLCK": 46,
  "EBADE": 113,
  "EBADR": 114,
  "EXFULL": 115,
  "ENOANO": 104,
  "EBADRQC": 103,
  "EBADSLT": 102,
  "EDEADLOCK": 16,
  "EBFONT": 101,
  "ENOSTR": 100,
  "ENODATA": 116,
  "ETIME": 117,
  "ENOSR": 118,
  "ENONET": 119,
  "ENOPKG": 120,
  "EREMOTE": 121,
  "ENOLINK": 47,
  "EADV": 122,
  "ESRMNT": 123,
  "ECOMM": 124,
  "EPROTO": 65,
  "EMULTIHOP": 36,
  "EDOTDOT": 125,
  "EBADMSG": 9,
  "ENOTUNIQ": 126,
  "EBADFD": 127,
  "EREMCHG": 128,
  "ELIBACC": 129,
  "ELIBBAD": 130,
  "ELIBSCN": 131,
  "ELIBMAX": 132,
  "ELIBEXEC": 133,
  "ENOSYS": 52,
  "ENOTEMPTY": 55,
  "ENAMETOOLONG": 37,
  "ELOOP": 32,
  "EOPNOTSUPP": 138,
  "EPFNOSUPPORT": 139,
  "ECONNRESET": 15,
  "ENOBUFS": 42,
  "EAFNOSUPPORT": 5,
  "EPROTOTYPE": 67,
  "ENOTSOCK": 57,
  "ENOPROTOOPT": 50,
  "ESHUTDOWN": 140,
  "ECONNREFUSED": 14,
  "EADDRINUSE": 3,
  "ECONNABORTED": 13,
  "ENETUNREACH": 40,
  "ENETDOWN": 38,
  "ETIMEDOUT": 73,
  "EHOSTDOWN": 142,
  "EHOSTUNREACH": 23,
  "EINPROGRESS": 26,
  "EALREADY": 7,
  "EDESTADDRREQ": 17,
  "EMSGSIZE": 35,
  "EPROTONOSUPPORT": 66,
  "ESOCKTNOSUPPORT": 137,
  "EADDRNOTAVAIL": 4,
  "ENETRESET": 39,
  "EISCONN": 30,
  "ENOTCONN": 53,
  "ETOOMANYREFS": 141,
  "EUSERS": 136,
  "EDQUOT": 19,
  "ESTALE": 72,
  "ENOTSUP": 138,
  "ENOMEDIUM": 148,
  "EILSEQ": 25,
  "EOVERFLOW": 61,
  "ECANCELED": 11,
  "ENOTRECOVERABLE": 56,
  "EOWNERDEAD": 62,
  "ESTRPIPE": 135
};

const IPPROTO_TCP = 6;

const POLLRDHUP = 8192;

const POLLRDNORM = 64;

const SOCK_CLOEXEC = 524288;

const SOCK_DGRAM = 2;

const SOCK_NONBLOCK = 2048;

const SOCK_STREAM = 1;

var SOCKFS = {
  callbacks: {},
  on(event, callback) {
    SOCKFS.callbacks[event] = callback;
  },
  emit(event, param) {
    SOCKFS.callbacks[event]?.(param);
    // Bridge socket readiness into the inode wait-queue (poll/epoll). The
    // 'error' event carries [fd, ...]; the rest carry the fd directly.
    var fd = event === "error" ? param[0] : param;
    var flags = {
      "message": POLLRDNORM | POLLIN,
      "open": POLLOUT,
      "connection": POLLRDNORM | POLLIN,
      "close": POLLIN | POLLHUP,
      "error": POLLERR
    }[event];
    // 'listen' has no readiness mapping; skip it.
    if (flags) FS.getStream(fd)?.node.notifyListeners(flags);
  },
  mount(mount) {
    return FS.createNode(null, "/", S_IFDIR | S_IRWXUGO, 0);
  },
  createSocket(family, type, protocol) {
    if (family != AF_INET) {
      throw new FS.ErrnoError(EAFNOSUPPORT);
    }
    var flags = O_RDWR;
    type &= ~(SOCK_CLOEXEC | SOCK_NONBLOCK);
    // SOCK_CLOEXEC makes no sense for a single process.
    // Emscripten only supports SOCK_STREAM and SOCK_DGRAM
    if (type != SOCK_STREAM && type != SOCK_DGRAM) {
      throw new FS.ErrnoError(EINVAL);
    }
    var streaming = type == SOCK_STREAM;
    // The IPPROTO_TCP protocol guard only applies to INET stream sockets; unix
    // stream sockets use protocol 0.
    if (streaming && protocol && protocol != IPPROTO_TCP) {
      throw new FS.ErrnoError(EPROTONOSUPPORT);
    }
    // create our internal socket structure
    var sock = {
      family,
      type,
      protocol,
      server: null,
      error: null,
      // Used in getsockopt for SOL_SOCKET/SO_ERROR test
      peers: new Map,
      pending: [],
      recv_queue: [],
      sock_ops: SOCKFS.websocket_sock_ops
    };
    // create the filesystem node to store the socket structure
    var name = SOCKFS.nextname();
    var node = FS.createNode(SOCKFS.root, name, S_IFSOCK, 0);
    node.sock = sock;
    // and the wrapping stream that enables library functions such
    // as read and write to indirectly interact with the socket
    var stream = FS.createStream({
      path: name,
      node,
      flags,
      seekable: false,
      stream_ops: SOCKFS.stream_ops
    });
    // map the new stream to the socket structure (sockets have a 1:1
    // relationship with a stream)
    sock.stream = stream;
    return sock;
  },
  getSocket(fd) {
    var stream = FS.getStream(fd);
    if (!stream || !FS.isSocket(stream.node.mode)) {
      return null;
    }
    return stream.node.sock;
  },
  stream_ops: {
    getattr(stream) {
      var node = stream.node;
      return {
        dev: 1,
        ino: node.id,
        mode: S_IFSOCK | S_IRWXUGO,
        nlink: 1,
        uid: 0,
        gid: 0,
        rdev: 0,
        size: 0,
        atime: new Date(0),
        mtime: new Date(0),
        ctime: new Date(0),
        blksize: 4096,
        blocks: 0
      };
    },
    poll(stream) {
      var sock = stream.node.sock;
      return sock.sock_ops.poll(sock);
    },
    ioctl(stream, request, varargs) {
      var sock = stream.node.sock;
      return sock.sock_ops.ioctl(sock, request, varargs);
    },
    read(stream, buffer, offset, length, position) {
      var sock = stream.node.sock;
      var msg = sock.sock_ops.recvmsg(sock, length);
      if (!msg) {
        // socket is closed
        return 0;
      }
      buffer.set(msg.buffer, offset);
      return msg.buffer.length;
    },
    write(stream, buffer, offset, length, position) {
      var sock = stream.node.sock;
      return sock.sock_ops.sendmsg(sock, buffer, offset, length);
    },
    close(stream) {
      var sock = stream.node.sock;
      sock.sock_ops.close(sock);
    }
  },
  nextname() {
    if (!SOCKFS.nextname.current) {
      SOCKFS.nextname.current = 0;
    }
    return `socket[${SOCKFS.nextname.current++}]`;
  },
  websocket_sock_ops: {
    createPeer(sock, addr, port = undefined) {
      var ws;
      if (typeof addr === "object") {
        ws = addr;
        addr = null;
        port = null;
      }
      if (ws) {
        // for sockets that've already connected (e.g. we're the server)
        // we can inspect the _socket property for the address
        if (ws._socket) {
          addr = ws._socket.remoteAddress;
          port = ws._socket.remotePort;
        } else {
          var result = /ws[s]?:\/\/([^:]+):(\d+)/.exec(ws.url);
          if (!result) {
            throw new Error("WebSocket URL must be in the format ws(s)://address:port");
          }
          addr = result[1];
          port = parseInt(result[2], 10);
        }
      } else {
        // create the actual websocket object and connect
        try {
          var url = "ws://";
          // Make the WebSocket subprotocol (Sec-WebSocket-Protocol) default to binary if no configuration is set.
          var subProtocols = "binary";
          // The default value is 'binary'
          // The default WebSocket options
          var opts = undefined;
          if (url === "ws://" || url === "wss://") {
            // Is the supplied URL config just a prefix, if so complete it.
            var parts = addr.split("/");
            url = url + parts[0] + ":" + port + "/" + parts.slice(1).join("/");
          }
          if (subProtocols !== "null") {
            // The regex trims the string (removes spaces at the beginning and end), then splits the string by
            // <any space>,<any space> into an Array. Whitespace removal is important for Websockify and ws.
            subProtocols = subProtocols.replace(/^ +| +$/g, "").split(/ *, */);
            opts = subProtocols;
          }
          // If node we use the ws library.
          var WebSocketConstructor;
          if (ENVIRONMENT_IS_NODE) {
            WebSocketConstructor = /** @type{(typeof WebSocket)} */ (require("ws"));
          } else {
            WebSocketConstructor = WebSocket;
          }
          ws = new WebSocketConstructor(url, opts);
          ws.binaryType = "arraybuffer";
        } catch (e) {
          throw new FS.ErrnoError(EHOSTUNREACH);
        }
      }
      var peer = {
        addr,
        port,
        socket: ws,
        msg_send_queue: []
      };
      SOCKFS.websocket_sock_ops.addPeer(sock, peer);
      SOCKFS.websocket_sock_ops.handlePeerEvents(sock, peer);
      // if this is a bound dgram socket, send the port number first to allow
      // us to override the ephemeral port reported to us by remotePort on the
      // remote end.
      if (sock.type === SOCK_DGRAM && typeof sock.sport !== "undefined") {
        peer.msg_send_queue.push(new Uint8Array([ 255, 255, 255, 255, "p".charCodeAt(0), "o".charCodeAt(0), "r".charCodeAt(0), "t".charCodeAt(0), ((sock.sport & 65280) >> 8), (sock.sport & 255) ]));
      }
      return peer;
    },
    getPeer(sock, addr, port) {
      return sock.peers.get(addr + ":" + port);
    },
    addPeer(sock, peer) {
      sock.peers.set(peer.addr + ":" + peer.port, peer);
    },
    removePeer(sock, peer) {
      sock.peers.delete(peer.addr + ":" + peer.port);
    },
    handlePeerEvents(sock, peer) {
      var first = true;
      function handleOpen() {
        sock.connecting = false;
        SOCKFS.emit("open", sock.stream.fd);
        try {
          var queued = peer.msg_send_queue.shift();
          while (queued) {
            peer.socket.send(queued);
            queued = peer.msg_send_queue.shift();
          }
        } catch (e) {
          // not much we can do here in the way of proper error handling as we've already
          // lied and said this data was sent. shut it down.
          peer.socket.close();
        }
      }
      function handleMessage(data) {
        if (typeof data === "string") {
          var encoder = new TextEncoder;
          // should be utf-8
          data = encoder.encode(data);
        } else {
          if (data.byteLength == 0) {
            // An empty ArrayBuffer will emit a pseudo disconnect event
            // as recv/recvmsg will return zero which indicates that a socket
            // has performed a shutdown although the connection has not been disconnected yet.
            return;
          }
          data = new Uint8Array(data);
        }
        // if this is the port message, override the peer's port with it
        var wasfirst = first;
        first = false;
        if (wasfirst && data.length === 10 && data[0] === 255 && data[1] === 255 && data[2] === 255 && data[3] === 255 && data[4] === "p".charCodeAt(0) && data[5] === "o".charCodeAt(0) && data[6] === "r".charCodeAt(0) && data[7] === "t".charCodeAt(0)) {
          // update the peer's port and its key in the peer map
          var newport = ((data[8] << 8) | data[9]);
          SOCKFS.websocket_sock_ops.removePeer(sock, peer);
          peer.port = newport;
          SOCKFS.websocket_sock_ops.addPeer(sock, peer);
          return;
        }
        sock.recv_queue.push({
          addr: peer.addr,
          port: peer.port,
          data
        });
        SOCKFS.emit("message", sock.stream.fd);
      }
      if (ENVIRONMENT_IS_NODE) {
        // EventEmitter-style events use by ws library objects in Node.js).
        peer.socket.on("open", handleOpen);
        peer.socket.on("message", (data, isBinary) => {
          if (!isBinary) {
            return;
          }
          handleMessage((new Uint8Array(data)).buffer);
        });
        peer.socket.on("close", () => SOCKFS.emit("close", sock.stream.fd));
        peer.socket.on("error", error => {
          // Although the ws library may pass errors that may be more descriptive than
          // ECONNREFUSED they are not necessarily the expected error code e.g.
          // ENOTFOUND on getaddrinfo seems to be node.js specific, so using ECONNREFUSED
          // is still probably the most useful thing to do.
          sock.error = ECONNREFUSED;
          // Used in getsockopt for SOL_SOCKET/SO_ERROR test.
          SOCKFS.emit("error", [ sock.stream.fd, sock.error, "ECONNREFUSED: Connection refused" ]);
        });
        return;
      }
      peer.socket.onopen = handleOpen;
      peer.socket.onclose = () => SOCKFS.emit("close", sock.stream.fd);
      peer.socket.onmessage = event => handleMessage(event.data);
      peer.socket.onerror = error => {
        // The WebSocket spec only allows a 'simple event' to be thrown on error,
        // so we only really know as much as ECONNREFUSED.
        sock.error = ECONNREFUSED;
        // Used in getsockopt for SOL_SOCKET/SO_ERROR test.
        SOCKFS.emit("error", [ sock.stream.fd, sock.error, "ECONNREFUSED: Connection refused" ]);
      };
    },
    poll(sock) {
      if (sock.type === SOCK_STREAM && (sock.server || sock.listening)) {
        if (sock.error) {
          return POLLERR;
        }
        if (!sock.server) {
          return POLLHUP;
        }
        // listen sockets should only say they're available for reading
        // if there are pending clients.
        return sock.pending.length ? (POLLRDNORM | POLLIN) : 0;
      }
      var mask = 0;
      if (sock.error) {
        mask |= POLLERR;
      }
      var dest = sock.type === SOCK_STREAM ? // we only care about the socket state for connection-based sockets
      SOCKFS.websocket_sock_ops.getPeer(sock, sock.daddr, sock.dport) : null;
      if (sock.recv_queue.length || !dest || // connection-less sockets are always ready to read
      (dest && dest.socket.readyState === dest.socket.CLOSING) || (dest && dest.socket.readyState === dest.socket.CLOSED)) {
        // let recv return 0 once closed
        mask |= (POLLRDNORM | POLLIN);
      }
      if (!dest || // connection-less sockets are always ready to write
      (dest && dest.socket.readyState === dest.socket.OPEN)) {
        mask |= POLLOUT;
      }
      if ((dest && dest.socket.readyState === dest.socket.CLOSING) || (dest && dest.socket.readyState === dest.socket.CLOSED)) {
        // When an non-blocking connect fails mark the socket as writable.
        // Its up to the calling code to then use getsockopt with SO_ERROR to
        // retrieve the error.
        // See https://man7.org/linux/man-pages/man2/connect.2.html
        if (sock.connecting) {
          mask |= POLLOUT;
        } else {
          // A closed peer is both a full hangup and a read-side hangup.
          mask |= POLLHUP | POLLRDHUP;
        }
      }
      return mask;
    },
    ioctl(sock, request, arg) {
      switch (request) {
       case FIONREAD:
        var bytes = 0;
        if (sock.recv_queue.length) {
          bytes = sock.recv_queue[0].data.length;
        }
        (growMemViews(), HEAP32)[((arg) >> 2)] = bytes;
        return 0;

       case FIONBIO:
        var on = (growMemViews(), HEAP32)[((arg) >> 2)];
        if (on) {
          sock.stream.flags |= O_NONBLOCK;
        } else {
          sock.stream.flags &= ~O_NONBLOCK;
        }
        return 0;

       default:
        return EINVAL;
      }
    },
    close(sock) {
      sock.listening = false;
      // if we've spawned a listen server, close it
      if (sock.server) {
        try {
          sock.server.close();
        } catch (e) {}
        sock.server = null;
      }
      // close any peer connections
      for (var peer of sock.peers.values()) {
        try {
          peer.socket.close();
        } catch (e) {}
      }
      sock.peers.clear();
      return 0;
    },
    bind(sock, addr, port) {
      if (typeof sock.saddr !== "undefined" || typeof sock.sport !== "undefined") {
        throw new FS.ErrnoError(EINVAL);
      }
      sock.saddr = addr;
      sock.sport = port;
      // in order to emulate dgram sockets, we need to launch a listen server when
      // binding on a connection-less socket
      // note: this is only required on the server side
      if (sock.type === SOCK_DGRAM) {
        // close the existing server if it exists
        if (sock.server) {
          sock.server.close();
          sock.server = null;
        }
        // swallow error operation not supported error that occurs when binding in the
        // browser where this isn't supported
        try {
          sock.sock_ops.listen(sock, 0);
        } catch (e) {
          if (!(e.name === "ErrnoError")) throw e;
          if (e.errno !== EOPNOTSUPP) throw e;
        }
      }
    },
    connect(sock, addr, port) {
      if (sock.server) {
        throw new FS.ErrnoError(EOPNOTSUPP);
      }
      // TODO autobind
      // if (!sock.addr && sock.type == SOCK_DGRAM) {
      // }
      // early out if we're already connected / in the middle of connecting
      if (typeof sock.daddr !== "undefined" && typeof sock.dport !== "undefined") {
        var dest = SOCKFS.websocket_sock_ops.getPeer(sock, sock.daddr, sock.dport);
        if (dest) {
          if (dest.socket.readyState === dest.socket.CONNECTING) {
            throw new FS.ErrnoError(EALREADY);
          } else {
            throw new FS.ErrnoError(EISCONN);
          }
        }
      }
      // add the socket to our peer list and set our
      // destination address / port to match
      var peer = SOCKFS.websocket_sock_ops.createPeer(sock, addr, port);
      sock.daddr = peer.addr;
      sock.dport = peer.port;
      // because we cannot synchronously block to wait for the WebSocket
      // connection to complete, we return here pretending that the connection
      // was a success.
      sock.connecting = true;
    },
    listen(sock, backlog) {
      if (!ENVIRONMENT_IS_NODE) {
        throw new FS.ErrnoError(EOPNOTSUPP);
      }
      if (sock.server || sock.listening) {
        throw new FS.ErrnoError(EINVAL);
      }
      var WebSocketServer = require("ws").Server;
      var host = sock.saddr;
      sock.server = new WebSocketServer({
        host,
        port: sock.sport
      });
      sock.listening = true;
      SOCKFS.emit("listen", sock.stream.fd);
      // Send Event with listen fd.
      sock.server.on("connection", ws => {
        if (sock.type === SOCK_STREAM) {
          var newsock = SOCKFS.createSocket(sock.family, sock.type, sock.protocol);
          // create a peer on the new socket
          var peer = SOCKFS.websocket_sock_ops.createPeer(newsock, ws);
          newsock.daddr = peer.addr;
          newsock.dport = peer.port;
          // push to queue for accept to pick up
          sock.pending.push(newsock);
          SOCKFS.emit("connection", newsock.stream.fd);
          // A queued client makes the listening socket readable (POLLIN).
          sock.stream.node.notifyListeners(POLLRDNORM | POLLIN);
        } else {
          // create a peer on the listen socket so calling sendto
          // with the listen socket and an address will resolve
          // to the correct client
          SOCKFS.websocket_sock_ops.createPeer(sock, ws);
          SOCKFS.emit("connection", sock.stream.fd);
        }
      });
      sock.server.on("close", () => {
        SOCKFS.emit("close", sock.stream.fd);
        sock.server = null;
      });
      sock.server.on("error", error => {
        sock.error = (error.code && ERRNO_CODES[error.code]) || EIO;
        SOCKFS.emit("error", [ sock.stream.fd, sock.error, error.message || error.code || "Server error" ]);
        if (sock.server) {
          try {
            sock.server.close();
          } catch (e) {}
          sock.server = null;
        }
      });
    },
    accept(listensock) {
      if (listensock.error) {
        var err = listensock.error;
        listensock.error = null;
        throw new FS.ErrnoError(err);
      }
      if (!listensock.server || !listensock.pending.length) {
        throw new FS.ErrnoError(EINVAL);
      }
      var newsock = listensock.pending.shift();
      newsock.stream.flags = listensock.stream.flags;
      return newsock;
    },
    getname(sock, peer) {
      var addr, port;
      if (peer) {
        if (sock.daddr === undefined || sock.dport === undefined) {
          throw new FS.ErrnoError(ENOTCONN);
        }
        addr = sock.daddr;
        port = sock.dport;
      } else {
        // TODO saddr and sport will be set for bind()'d UDP sockets, but what
        // should we be returning for TCP sockets that've been connect()'d?
        addr = sock.saddr || 0;
        port = sock.sport || 0;
      }
      return {
        addr,
        port
      };
    },
    sendmsg(sock, buffer, offset, length, addr, port) {
      if (sock.type === SOCK_DGRAM) {
        // connection-less sockets will honor the message address,
        // and otherwise fall back to the bound destination address
        if (addr === undefined || port === undefined) {
          addr = sock.daddr;
          port = sock.dport;
        }
        // if there was no address to fall back to, error out
        if (addr === undefined || port === undefined) {
          throw new FS.ErrnoError(EDESTADDRREQ);
        }
      } else {
        // connection-based sockets will only use the bound
        addr = sock.daddr;
        port = sock.dport;
      }
      // find the peer for the destination address
      var dest = SOCKFS.websocket_sock_ops.getPeer(sock, addr, port);
      // early out if not connected with a connection-based socket
      if (sock.type === SOCK_STREAM) {
        if (!dest || dest.socket.readyState === dest.socket.CLOSING || dest.socket.readyState === dest.socket.CLOSED) {
          throw new FS.ErrnoError(ENOTCONN);
        }
      }
      // create a copy of the incoming data to send, as the WebSocket API
      // doesn't work entirely with an ArrayBufferView, it'll just send
      // the entire underlying buffer
      if (ArrayBuffer.isView(buffer)) {
        offset += buffer.byteOffset;
        buffer = buffer.buffer;
      }
      var data = buffer.slice(offset, offset + length);
      // WebSockets .send() does not allow passing a SharedArrayBuffer, so
      // clone the SharedArrayBuffer as regular ArrayBuffer before
      // sending.
      if (data instanceof SharedArrayBuffer) {
        data = new Uint8Array(new Uint8Array(data)).buffer;
      }
      // if we don't have a cached connectionless UDP datagram connection, or
      // the TCP socket is still connecting, queue the message to be sent upon
      // connect, and lie, saying the data was sent now.
      if (!dest || dest.socket.readyState !== dest.socket.OPEN) {
        // if we're not connected, open a new connection
        if (sock.type === SOCK_DGRAM) {
          if (!dest || dest.socket.readyState === dest.socket.CLOSING || dest.socket.readyState === dest.socket.CLOSED) {
            dest = SOCKFS.websocket_sock_ops.createPeer(sock, addr, port);
          }
        }
        dest.msg_send_queue.push(data);
        return length;
      }
      try {
        // send the actual data
        dest.socket.send(data);
        return length;
      } catch (e) {
        throw new FS.ErrnoError(EINVAL);
      }
    },
    recvmsg(sock, length, flags) {
      // http://pubs.opengroup.org/onlinepubs/7908799/xns/recvmsg.html
      if (sock.type === SOCK_STREAM && sock.server) {
        // tcp servers should not be recv()'ing on the listen socket
        throw new FS.ErrnoError(ENOTCONN);
      }
      // MSG_PEEK returns the head of the queue without consuming it, so a
      // later recv sees the same bytes and poll still reports it readable.
      // Note: this uses cDefs.MSG_PEEK rather than the bare MSG_PEEK constant.
      // Bare constants are emitted as `const MSG_PEEK = 2;`, and Closure Compiler
      // treats any MSG_-prefixed variable as a translatable message that must be
      // initialized with goog.getMsg(). Builds that enable Closure's message checks
      // (e.g. --jscomp_warning=messageConventions, or when using translations)
      // reject it with JSC_MSG_NOT_INITIALIZED_CORRECTLY.
      var peek = flags & 2;
      var queued = sock.recv_queue[0];
      if (!queued) {
        if (sock.type === SOCK_STREAM) {
          var dest = SOCKFS.websocket_sock_ops.getPeer(sock, sock.daddr, sock.dport);
          if (!dest) {
            // if we have a destination address but are not connected, error out
            throw new FS.ErrnoError(ENOTCONN);
          }
          if (dest.socket.readyState === dest.socket.CLOSING || dest.socket.readyState === dest.socket.CLOSED) {
            // return null if the socket has closed
            return null;
          }
          // else, our socket is in a valid state but truly has nothing available
          throw new FS.ErrnoError(EAGAIN);
        }
        throw new FS.ErrnoError(EAGAIN);
      }
      // queued.data will be an ArrayBuffer if it's unadulterated, but if it's
      // requeued TCP data it'll be an ArrayBufferView
      var queuedLength = queued.data.byteLength || queued.data.length;
      var queuedOffset = queued.data.byteOffset || 0;
      var queuedBuffer = queued.data.buffer || queued.data;
      var bytesRead = Math.min(length, queuedLength);
      var res = {
        buffer: new Uint8Array(queuedBuffer, queuedOffset, bytesRead),
        addr: queued.addr,
        port: queued.port
      };
      if (peek) return res;
      sock.recv_queue.shift();
      // push back any unread data for TCP connections
      if (sock.type === SOCK_STREAM && bytesRead < queuedLength) {
        var bytesRemaining = queuedLength - bytesRead;
        queued.data = new Uint8Array(queuedBuffer, queuedOffset + bytesRead, bytesRemaining);
        sock.recv_queue.unshift(queued);
      }
      return res;
    }
  }
};

var getSocketFromFD = fd => {
  var socket = SOCKFS.getSocket(fd);
  if (!socket) throw new FS.ErrnoError(EBADF);
  return socket;
};

const AF_INET6 = 10;

var inetPton4 = str => {
  var b = str.split(".");
  for (var i = 0; i < 4; i++) {
    var tmp = Number(b[i]);
    if (isNaN(tmp)) return null;
    b[i] = tmp;
  }
  return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
};

var inetPton6 = str => {
  var words;
  var w, offset, z, i;
  /* http://home.deds.nl/~aeron/regex/ */ var valid6regx = /^((?=.*::)(?!.*::.+::)(::)?([\dA-F]{1,4}:(:|\b)|){5}|([\dA-F]{1,4}:){6})((([\dA-F]{1,4}((?!\3)::|:\b|$))|(?!\2\3)){2}|(((2[0-4]|1\d|[1-9])?\d|25[0-5])\.?\b){4})$/i;
  var parts = [];
  if (!valid6regx.test(str)) {
    return null;
  }
  if (str === "::") {
    return [ 0, 0, 0, 0, 0, 0, 0, 0 ];
  }
  // Z placeholder to keep track of zeros when splitting the string on ':'
  if (str.startsWith("::")) {
    str = str.replace("::", "Z:");
  } else {
    str = str.replace("::", ":Z:");
  }
  if (str.indexOf(".") > 0) {
    // parse IPv4 embedded address
    str = str.replace(new RegExp("[.]", "g"), ":");
    words = str.split(":");
    words[words.length - 4] = Number(words[words.length - 4]) + Number(words[words.length - 3]) * 256;
    words[words.length - 3] = Number(words[words.length - 2]) + Number(words[words.length - 1]) * 256;
    words = words.slice(0, words.length - 2);
  } else {
    words = str.split(":");
  }
  offset = 0;
  z = 0;
  for (w = 0; w < words.length; w++) {
    if (typeof words[w] === "string") {
      if (words[w] === "Z") {
        // compressed zeros - write appropriate number of zero words
        for (z = 0; z < (8 - words.length + 1); z++) {
          parts[w + z] = 0;
        }
        offset = z - 1;
      } else {
        // parse hex field to 16-bit value and write it in network byte-order
        parts[w + offset] = _htons(parseInt(words[w], 16));
      }
    } else {
      // parsed IPv4 words
      parts[w + offset] = words[w];
    }
  }
  return [ (parts[1] << 16) | parts[0], (parts[3] << 16) | parts[2], (parts[5] << 16) | parts[4], (parts[7] << 16) | parts[6] ];
};

var DNS = {
  address_map: {
    id: 1,
    addrs: {},
    names: {}
  },
  lookup_name(name) {
    // If the name is already a valid ipv4 / ipv6 address, don't generate a fake one.
    var res = inetPton4(name);
    if (res !== null) {
      return name;
    }
    res = inetPton6(name);
    if (res !== null) {
      return name;
    }
    // See if this name is already mapped.
    var addr;
    if (DNS.address_map.addrs[name]) {
      addr = DNS.address_map.addrs[name];
    } else {
      var id = DNS.address_map.id++;
      addr = "172.29." + (id & 255) + "." + (id & 65280);
      DNS.address_map.names[addr] = name;
      DNS.address_map.addrs[name] = addr;
    }
    return addr;
  },
  lookup_addr(addr) {
    if (DNS.address_map.names[addr]) {
      return DNS.address_map.names[addr];
    }
    return null;
  }
};

/** @param {number=} addrlen */ var writeSockaddr = (sa, family, addr, port, addrlen) => {
  switch (family) {
   case AF_INET:
    // The address may still be an unresolved hostname (e.g. a peer name
    // recorded at connect time); map it to its fake IP here so callers can
    // pass names and IPs alike. Real sockets only ever see numeric addresses.
    addr = inetPton4(DNS.lookup_name(addr));
    zeroMemory(sa, 16);
    if (addrlen) {
      (growMemViews(), HEAP32)[((addrlen) >> 2)] = 16;
    }
    (growMemViews(), HEAP16)[((sa) >> 1)] = family;
    (growMemViews(), HEAP32)[(((sa) + (4)) >> 2)] = addr;
    (growMemViews(), HEAP16)[(((sa) + (2)) >> 1)] = _htons(port);
    break;

   case AF_INET6:
    addr = inetPton6(DNS.lookup_name(addr));
    zeroMemory(sa, 28);
    if (addrlen) {
      (growMemViews(), HEAP32)[((addrlen) >> 2)] = 28;
    }
    (growMemViews(), HEAP32)[((sa) >> 2)] = family;
    (growMemViews(), HEAP32)[(((sa) + (8)) >> 2)] = addr[0];
    (growMemViews(), HEAP32)[(((sa) + (12)) >> 2)] = addr[1];
    (growMemViews(), HEAP32)[(((sa) + (16)) >> 2)] = addr[2];
    (growMemViews(), HEAP32)[(((sa) + (20)) >> 2)] = addr[3];
    (growMemViews(), HEAP16)[(((sa) + (2)) >> 1)] = _htons(port);
    break;

   default:
    return EAFNOSUPPORT;
  }
  return 0;
};

function ___syscall_recvmsg(fd, message, flags, u1, u2, u3) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(20, 0, 1, fd, message, flags, u1, u2, u3);
  try {
    var sock = getSocketFromFD(fd);
    var iov = (growMemViews(), HEAPU32)[(((message) + (8)) >> 2)];
    var num = (growMemViews(), HEAP32)[(((message) + (12)) >> 2)];
    // get the total amount of data we can read across all arrays
    var total = 0;
    for (var i = 0; i < num; i++) {
      total += (growMemViews(), HEAP32)[(((iov) + ((8 * i) + 4)) >> 2)];
    }
    // try to read total data (MSG_PEEK, when set, leaves it buffered)
    var msg = sock.sock_ops.recvmsg(sock, total, flags);
    if (!msg) return 0;
    // socket is closed
    // TODO honor flags:
    // MSG_OOB
    // Requests out-of-band data. The significance and semantics of out-of-band data are protocol-specific.
    // MSG_WAITALL
    // Requests that the function block until the full amount of data requested can be returned. The function may return a smaller amount of data if a signal is caught, if the connection is terminated, if MSG_PEEK was specified, or if an error is pending for the socket.
    // write the source address out
    var name = (growMemViews(), HEAPU32)[((message) >> 2)];
    if (name) {
      var namelen = message + 4;
      var errno = writeSockaddr(name, sock.family, msg.addr, msg.port, namelen);
    }
    // write the buffer out to the scatter-gather arrays
    var bytesRead = 0;
    var bytesRemaining = msg.buffer.byteLength;
    for (var i = 0; bytesRemaining > 0 && i < num; i++) {
      var iovbase = (growMemViews(), HEAPU32)[(((iov) + ((8 * i) + 0)) >> 2)];
      var iovlen = (growMemViews(), HEAP32)[(((iov) + ((8 * i) + 4)) >> 2)];
      if (!iovlen) {
        continue;
      }
      var length = Math.min(iovlen, bytesRemaining);
      var buf = msg.buffer.subarray(bytesRead, bytesRead + length);
      (growMemViews(), HEAPU8).set(buf, iovbase);
      bytesRead += length;
      bytesRemaining -= length;
    }
    (growMemViews(), HEAP32)[(((message) + (20)) >> 2)] = 0;
    (growMemViews(), HEAP32)[(((message) + (24)) >> 2)] = 0;
    // TODO report truncation in msghdr.msg_flags
    // MSG_EOR
    // End of record was received (if supported by the protocol).
    // MSG_OOB
    // Out-of-band data was received.
    // MSG_TRUNC
    // Normal data was truncated.
    // MSG_CTRUNC
    return bytesRead;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_rmdir(path) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(21, 0, 1, path);
  try {
    path = SYSCALLS.getStr(path);
    FS.rmdir(path);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

/** @type {!Uint16Array} */ var HEAPU16;

var inetNtop4 = addr => (addr & 255) + "." + ((addr >> 8) & 255) + "." + ((addr >> 16) & 255) + "." + ((addr >> 24) & 255);

var inetNtop6 = ints => {
  //  ref:  http://www.ietf.org/rfc/rfc2373.txt - section 2.5.4
  //  Format for IPv4 compatible and mapped  128-bit IPv6 Addresses
  //  128-bits are split into eight 16-bit words
  //  stored in network byte order (big-endian)
  //  |                80 bits               | 16 |      32 bits        |
  //  +-----------------------------------------------------------------+
  //  |               10 bytes               |  2 |      4 bytes        |
  //  +--------------------------------------+--------------------------+
  //  +               5 words                |  1 |      2 words        |
  //  +--------------------------------------+--------------------------+
  //  |0000..............................0000|0000|    IPv4 ADDRESS     | (compatible)
  //  +--------------------------------------+----+---------------------+
  //  |0000..............................0000|FFFF|    IPv4 ADDRESS     | (mapped)
  //  +--------------------------------------+----+---------------------+
  var str = "";
  var word = 0;
  var longest = 0;
  var lastzero = 0;
  var zstart = 0;
  var len = 0;
  var i = 0;
  var parts = [ ints[0] & 65535, (ints[0] >> 16), ints[1] & 65535, (ints[1] >> 16), ints[2] & 65535, (ints[2] >> 16), ints[3] & 65535, (ints[3] >> 16) ];
  // Handle IPv4-compatible, IPv4-mapped, loopback and any/unspecified addresses
  var hasipv4 = true;
  var v4part = "";
  // check if the 10 high-order bytes are all zeros (first 5 words)
  for (i = 0; i < 5; i++) {
    if (parts[i]) {
      hasipv4 = false;
      break;
    }
  }
  if (hasipv4) {
    // low-order 32-bits store an IPv4 address (bytes 13 to 16) (last 2 words)
    v4part = inetNtop4(parts[6] | (parts[7] << 16));
    // IPv4-mapped IPv6 address if 16-bit value (bytes 11 and 12) == 0xFFFF (6th word)
    if (parts[5] === -1) {
      str = "::ffff:";
      str += v4part;
      return str;
    }
    // IPv4-compatible IPv6 address if 16-bit value (bytes 11 and 12) == 0x0000 (6th word)
    if (!parts[5]) {
      str = "::";
      // special case IPv6 addresses
      if (v4part === "0.0.0.0") v4part = "";
      // any/unspecified address
      if (v4part === "0.0.0.1") v4part = "1";
      // loopback address
      str += v4part;
      return str;
    }
  }
  // Handle all other IPv6 addresses
  // first run to find the longest contiguous zero words
  for (word = 0; word < 8; word++) {
    if (!parts[word]) {
      if (word - lastzero > 1) {
        len = 0;
      }
      lastzero = word;
      len++;
    }
    if (len > longest) {
      longest = len;
      zstart = word - longest + 1;
    }
  }
  for (word = 0; word < 8; word++) {
    if (longest > 1) {
      // compress contiguous zeros - to produce '::'
      if (!parts[word] && word >= zstart && word < (zstart + longest)) {
        if (word === zstart) {
          str += ":";
          if (!zstart) str += ":";
        }
        continue;
      }
    }
    // converts 16-bit words from big-endian to little-endian before converting to hex string
    str += Number(_ntohs(parts[word] & 65535)).toString(16);
    str += word < 7 ? ":" : "";
  }
  return str;
};

var readSockaddr = (sa, salen) => {
  // family / port offsets are common to both sockaddr_in and sockaddr_in6
  var family = (growMemViews(), HEAP16)[((sa) >> 1)];
  var port = _ntohs((growMemViews(), HEAPU16)[(((sa) + (2)) >> 1)]);
  var addr;
  switch (family) {
   case AF_INET:
    if (salen !== 16) {
      return {
        errno: EINVAL
      };
    }
    addr = (growMemViews(), HEAP32)[(((sa) + (4)) >> 2)];
    addr = inetNtop4(addr);
    break;

   case AF_INET6:
    if (salen !== 28) {
      return {
        errno: EINVAL
      };
    }
    addr = [ (growMemViews(), HEAP32)[(((sa) + (8)) >> 2)], (growMemViews(), HEAP32)[(((sa) + (12)) >> 2)], (growMemViews(), 
    HEAP32)[(((sa) + (16)) >> 2)], (growMemViews(), HEAP32)[(((sa) + (20)) >> 2)] ];
    addr = inetNtop6(addr);
    break;

   default:
    return {
      errno: EAFNOSUPPORT
    };
  }
  return {
    family,
    addr,
    port
  };
};

var getSocketAddress = (addrp, addrlen) => {
  var info = readSockaddr(addrp, addrlen);
  if (info.errno) throw new FS.ErrnoError(info.errno);
  info.addr = DNS.lookup_addr(info.addr) || info.addr;
  return info;
};

function ___syscall_sendmsg(fd, message, flags, u1, u2, u3) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(22, 0, 1, fd, message, flags, u1, u2, u3);
  try {
    var sock = getSocketFromFD(fd);
    var iov = (growMemViews(), HEAPU32)[(((message) + (8)) >> 2)];
    var num = (growMemViews(), HEAP32)[(((message) + (12)) >> 2)];
    // read the address and port to send to
    var addr, port;
    var name = (growMemViews(), HEAPU32)[((message) >> 2)];
    var namelen = (growMemViews(), HEAP32)[(((message) + (4)) >> 2)];
    if (name) {
      ({port, addr} = getSocketAddress(name, namelen));
    }
    // concatenate scatter-gather arrays into one message buffer
    var total = 0;
    for (var i = 0; i < num; i++) {
      total += (growMemViews(), HEAP32)[(((iov) + ((8 * i) + 4)) >> 2)];
    }
    var view = new Uint8Array(total);
    var offset = 0;
    for (var i = 0; i < num; i++) {
      var iovbase = (growMemViews(), HEAPU32)[(((iov) + ((8 * i) + 0)) >> 2)];
      var iovlen = (growMemViews(), HEAP32)[(((iov) + ((8 * i) + 4)) >> 2)];
      for (var j = 0; j < iovlen; j++) {
        view[offset++] = (growMemViews(), HEAP8)[(iovbase) + (j)];
      }
    }
    // write the buffer
    return sock.sock_ops.sendmsg(sock, view, 0, total, addr, port);
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_sendto(fd, buf, len, flags, addr, alen) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(23, 0, 1, fd, buf, len, flags, addr, alen);
  try {
    var sock = getSocketFromFD(fd);
    if (!addr) {
      // send, no address provided
      return FS.write(sock.stream, (growMemViews(), HEAP8), buf, len);
    }
    var dest = getSocketAddress(addr, alen);
    // sendto an address
    return sock.sock_ops.sendmsg(sock, (growMemViews(), HEAP8), buf, len, dest.addr, dest.port);
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_shutdown(fd, how, u1, u2, u3, u4) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(24, 0, 1, fd, how, u1, u2, u3, u4);
  try {
    var sock = getSocketFromFD(fd);
    return -ENOSYS;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function ___syscall_stat64(path, buf) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(25, 0, 1, path, buf);
  try {
    path = SYSCALLS.getStr(path);
    return SYSCALLS.writeStat(buf, FS.stat(path));
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const EFAULT = 21;

var ___syscall_uname = buf => {
  if (!buf) {
    return -EFAULT;
  }
  var copyString = (offset, value) => stringToUTF8(value, buf + offset, 65);
  copyString(0, "Emscripten");
  copyString(65, "emscripten");
  copyString(130, "7.0.5");
  copyString(195, "#1");
  copyString(260, "wasm32");
  return 0;
};

const AT_REMOVEDIR = 512;

function ___syscall_unlinkat(dirfd, path, flags) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(26, 0, 1, dirfd, path, flags);
  try {
    path = SYSCALLS.getStr(path);
    path = SYSCALLS.calculateAt(dirfd, path);
    if (!flags) {
      FS.unlink(path);
    } else if (flags === AT_REMOVEDIR) {
      FS.rmdir(path);
    } else {
      return -EINVAL;
    }
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

const UTIME_NOW = 1073741823;

const UTIME_OMIT = 1073741822;

var readI53FromI64 = ptr => (growMemViews(), HEAPU32)[((ptr) >> 2)] + (growMemViews(), 
HEAP32)[(((ptr) + (4)) >> 2)] * 4294967296;

function ___syscall_utimensat(dirfd, path, times, flags) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(27, 0, 1, dirfd, path, times, flags);
  try {
    var nofollow = flags & AT_SYMLINK_NOFOLLOW;
    path = SYSCALLS.getStr(path);
    path = SYSCALLS.calculateAt(dirfd, path, true);
    var now = Date.now(), atime, mtime;
    if (!times) {
      atime = now;
      mtime = now;
    } else {
      function readTimespec(ptr) {
        var tv_nsec = (growMemViews(), HEAP32)[(((ptr) + (8)) >> 2)];
        if (tv_nsec == UTIME_NOW) {
          return now;
        }
        if (tv_nsec == UTIME_OMIT) {
          return null;
        }
        var tv_sec = readI53FromI64(ptr);
        return (tv_sec * 1e3) + Math.floor(tv_nsec / (1e3 * 1e3));
      }
      atime = readTimespec(times);
      mtime = readTimespec(times + 16);
    }
    // null here means UTIME_OMIT was passed. If both were set to UTIME_OMIT then
    // we can skip the call completely.
    if ((mtime ?? atime) !== null) {
      FS.utime(path, atime, mtime, nofollow);
    }
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

var __abort_js = () => abort("");

var __emscripten_init_main_thread_js = tb => {
  var can_block = !ENVIRONMENT_IS_WEB;
  // Feature detect whether the main thread can block.
  try {
    Atomics.wait((growMemViews(), HEAP32), 0, 0, 0);
    can_block = true;
  } catch (e) {}
  // Pass the thread address to the native code where they are stored in wasm
  // globals which act as a form of TLS. Global constructors trying
  // to access this value will read the wrong value, but that is UB anyway.
  __emscripten_thread_init(tb, /*is_main=*/ !ENVIRONMENT_IS_WORKER, /*is_runtime=*/ 1, can_block, /*default_stacksize=*/ 4194304, /*start_profiling=*/ false);
  PThread.threadInitTLS();
};

var __emscripten_notify_mailbox_postmessage = (targetThread, currThreadId) => {
  if (targetThread == currThreadId) {
    setTimeout(checkMailbox);
  } else if (ENVIRONMENT_IS_PTHREAD) {
    postMessage({
      targetThread,
      cmd: CMD_CHECK_MAILBOX
    });
  } else {
    var worker = PThread.pthreads[targetThread];
    if (!worker) {
      return;
    }
    worker.postMessage({
      cmd: CMD_CHECK_MAILBOX
    });
  }
};

var proxiedJSCallArgs = [];

var __emscripten_receive_on_main_thread_js = (funcIndex, emAsmAddr, callingThread, bufSize, args, ctx, ctxArgs) => {
  // Sometimes we need to backproxy events to the calling thread (e.g.
  // HTML5 DOM events handlers such as
  // emscripten_set_mousemove_callback()), so keep track in a globally
  // accessible variable about the thread that initiated the proxying.
  proxiedJSCallArgs.length = 0;
  var b = ((args) >> 3);
  var end = ((args + bufSize) >> 3);
  while (b < end) {
    var arg;
    if ((growMemViews(), HEAP64)[b++]) {
      // It's a BigInt.
      arg = (growMemViews(), HEAP64)[b++];
    } else {
      // It's a Number.
      arg = (growMemViews(), HEAPF64)[b++];
    }
    proxiedJSCallArgs.push(arg);
  }
  // Proxied JS library funcs use funcIndex and EM_ASM functions use emAsmAddr
  var func = proxiedFunctionTable[funcIndex];
  PThread.currentProxiedOperationCallerThread = callingThread;
  var rtn = func(...proxiedJSCallArgs);
  PThread.currentProxiedOperationCallerThread = 0;
  var coerceRtn = rtn => rtn;
  if (ctx) {
    // A PROXY_SYNC_ASYNC / PROXY_PROMISE function may complete synchronously
    // with a plain value, so we cannot just do `rtn.then(..)` here.
    Promise.resolve(rtn).then(resolvedRtn => __emscripten_run_js_on_main_thread_done(ctx, ctxArgs, coerceRtn(resolvedRtn), true), () => __emscripten_run_js_on_main_thread_done(ctx, ctxArgs, 0, false));
    return;
  }
  rtn = coerceRtn(rtn);
  return rtn;
};

var __emscripten_runtime_keepalive_clear = () => {
  noExitRuntime = false;
  runtimeKeepaliveCounter = 0;
};

var __emscripten_thread_cleanup = thread => {
  // Called when a thread needs to be cleaned up so it can be reused.
  // A thread is considered reusable when it either returns from its
  // entry point, calls pthread_exit, or acts upon a cancellation.
  // Detached threads are responsible for calling this themselves,
  // otherwise pthread_join is responsible for calling this.
  if (!ENVIRONMENT_IS_PTHREAD) cleanupThread(thread); else postMessage({
    cmd: CMD_CLEANUP_THREAD,
    thread
  });
};

var __emscripten_thread_set_strongref = thread => {
  // Called when a thread needs to be strongly referenced.
  // Currently only used for:
  // - keeping the "main" thread alive in PROXY_TO_PTHREAD mode;
  // - crashed threads that need to propagate the uncaught exception
  //   back to the main thread.
  if (ENVIRONMENT_IS_NODE) {
    var worker = PThread.pthreads[thread];
    worker.ref();
    // Also, record that we called strongref, in case this function is called
    // bafore the 'loaded' callback from the thread (where we would normally
    // `unref` it.
    worker.strongref = 1;
  }
};

var __emscripten_throw_longjmp = () => {
  throw new EmscriptenSjLj;
};

function __gmtime_js(time, tmPtr) {
  time = bigintToI53Checked(time);
  var date = new Date(time * 1e3);
  if (isNaN(date.getTime())) {
    return 1;
  }
  (growMemViews(), HEAP32)[((tmPtr) >> 2)] = date.getUTCSeconds();
  (growMemViews(), HEAP32)[(((tmPtr) + (4)) >> 2)] = date.getUTCMinutes();
  (growMemViews(), HEAP32)[(((tmPtr) + (8)) >> 2)] = date.getUTCHours();
  (growMemViews(), HEAP32)[(((tmPtr) + (12)) >> 2)] = date.getUTCDate();
  (growMemViews(), HEAP32)[(((tmPtr) + (16)) >> 2)] = date.getUTCMonth();
  (growMemViews(), HEAP32)[(((tmPtr) + (20)) >> 2)] = date.getUTCFullYear() - 1900;
  (growMemViews(), HEAP32)[(((tmPtr) + (24)) >> 2)] = date.getUTCDay();
  var start = Date.UTC(date.getUTCFullYear(), 0, 1, 0, 0, 0, 0);
  var yday = ((date.getTime() - start) / (1e3 * 60 * 60 * 24)) | 0;
  (growMemViews(), HEAP32)[(((tmPtr) + (28)) >> 2)] = yday;
  return 0;
}

var MONTH_DAYS_LEAP_CUMULATIVE = [ 0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335 ];

var MONTH_DAYS_REGULAR_CUMULATIVE = [ 0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334 ];

var isLeapYear = year => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

var ydayFromDate = date => {
  var leap = isLeapYear(date.getFullYear());
  var monthDaysCumulative = (leap ? MONTH_DAYS_LEAP_CUMULATIVE : MONTH_DAYS_REGULAR_CUMULATIVE);
  var yday = monthDaysCumulative[date.getMonth()] + date.getDate() - 1;
  // -1 since it's days since Jan 1
  return yday;
};

function __localtime_js(time, tmPtr) {
  time = bigintToI53Checked(time);
  var date = new Date(time * 1e3);
  if (isNaN(date.getTime())) {
    return 1;
  }
  (growMemViews(), HEAP32)[((tmPtr) >> 2)] = date.getSeconds();
  (growMemViews(), HEAP32)[(((tmPtr) + (4)) >> 2)] = date.getMinutes();
  (growMemViews(), HEAP32)[(((tmPtr) + (8)) >> 2)] = date.getHours();
  (growMemViews(), HEAP32)[(((tmPtr) + (12)) >> 2)] = date.getDate();
  (growMemViews(), HEAP32)[(((tmPtr) + (16)) >> 2)] = date.getMonth();
  (growMemViews(), HEAP32)[(((tmPtr) + (20)) >> 2)] = date.getFullYear() - 1900;
  (growMemViews(), HEAP32)[(((tmPtr) + (24)) >> 2)] = date.getDay();
  var yday = ydayFromDate(date) | 0;
  (growMemViews(), HEAP32)[(((tmPtr) + (28)) >> 2)] = yday;
  (growMemViews(), HEAP32)[(((tmPtr) + (36)) >> 2)] = -(date.getTimezoneOffset() * 60);
  // Attention: DST is in December in South, and some regions don't have DST at all.
  var start = new Date(date.getFullYear(), 0, 1);
  var summerOffset = new Date(date.getFullYear(), 6, 1).getTimezoneOffset();
  var winterOffset = start.getTimezoneOffset();
  var dst = (summerOffset != winterOffset && date.getTimezoneOffset() == Math.min(winterOffset, summerOffset)) | 0;
  (growMemViews(), HEAP32)[(((tmPtr) + (32)) >> 2)] = dst;
  return 0;
}

function __mktime_js(tmPtr) {
  var ret = ((() => {
    var date = new Date((growMemViews(), HEAP32)[(((tmPtr) + (20)) >> 2)] + 1900, (growMemViews(), 
    HEAP32)[(((tmPtr) + (16)) >> 2)], (growMemViews(), HEAP32)[(((tmPtr) + (12)) >> 2)], (growMemViews(), 
    HEAP32)[(((tmPtr) + (8)) >> 2)], (growMemViews(), HEAP32)[(((tmPtr) + (4)) >> 2)], (growMemViews(), 
    HEAP32)[((tmPtr) >> 2)], 0);
    if (isNaN(date.getTime())) {
      return -1;
    }
    // There's an ambiguous hour when the time goes back; the tm_isdst field is
    // used to disambiguate it.  Date() basically guesses, so we fix it up if it
    // guessed wrong, or fill in tm_isdst with the guess if it's -1.
    var dst = (growMemViews(), HEAP32)[(((tmPtr) + (32)) >> 2)];
    var guessedOffset = date.getTimezoneOffset();
    var start = new Date(date.getFullYear(), 0, 1);
    var summerOffset = new Date(date.getFullYear(), 6, 1).getTimezoneOffset();
    var winterOffset = start.getTimezoneOffset();
    var dstOffset = Math.min(winterOffset, summerOffset);
    // DST is in December in South
    if (dst < 0) {
      // Attention: some regions don't have DST at all.
      dst = Number(summerOffset != winterOffset && dstOffset == guessedOffset);
    } else if ((dst > 0) != (dstOffset == guessedOffset)) {
      var nonDstOffset = Math.max(winterOffset, summerOffset);
      var trueOffset = dst > 0 ? dstOffset : nonDstOffset;
      // Don't try setMinutes(date.getMinutes() + ...) -- it's messed up.
      date.setTime(date.getTime() + (trueOffset - guessedOffset) * 6e4);
      if (isNaN(date.getTime())) {
        return -1;
      }
    }
    (growMemViews(), HEAP32)[(((tmPtr) + (32)) >> 2)] = dst;
    (growMemViews(), HEAP32)[(((tmPtr) + (24)) >> 2)] = date.getDay();
    var yday = ydayFromDate(date) | 0;
    (growMemViews(), HEAP32)[(((tmPtr) + (28)) >> 2)] = yday;
    // To match expected behavior, update fields from date
    (growMemViews(), HEAP32)[((tmPtr) >> 2)] = date.getSeconds();
    (growMemViews(), HEAP32)[(((tmPtr) + (4)) >> 2)] = date.getMinutes();
    (growMemViews(), HEAP32)[(((tmPtr) + (8)) >> 2)] = date.getHours();
    (growMemViews(), HEAP32)[(((tmPtr) + (12)) >> 2)] = date.getDate();
    (growMemViews(), HEAP32)[(((tmPtr) + (16)) >> 2)] = date.getMonth();
    (growMemViews(), HEAP32)[(((tmPtr) + (20)) >> 2)] = date.getYear();
    // Return time in seconds
    return date.getTime() / 1e3;
  }))();
  return BigInt(ret);
}

function __mmap_js(len, prot, flags, fd, offset, allocated, addr) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(28, 0, 1, len, prot, flags, fd, offset, allocated, addr);
  offset = bigintToI53Checked(offset);
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    var res = FS.mmap(stream, len, offset, prot, flags);
    var ptr = res.ptr;
    (growMemViews(), HEAP32)[((allocated) >> 2)] = res.allocated;
    (growMemViews(), HEAPU32)[((addr) >> 2)] = ptr;
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function __munmap_js(addr, len, prot, flags, fd, offset) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(29, 0, 1, addr, len, prot, flags, fd, offset);
  offset = bigintToI53Checked(offset);
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    if (prot & PROT_WRITE) {
      SYSCALLS.doMsync(addr, stream, len, flags, offset);
    }
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return -e.errno;
  }
}

function __timegm_js(tmPtr) {
  var ret = ((() => {
    var time = Date.UTC((growMemViews(), HEAP32)[(((tmPtr) + (20)) >> 2)] + 1900, (growMemViews(), 
    HEAP32)[(((tmPtr) + (16)) >> 2)], (growMemViews(), HEAP32)[(((tmPtr) + (12)) >> 2)], (growMemViews(), 
    HEAP32)[(((tmPtr) + (8)) >> 2)], (growMemViews(), HEAP32)[(((tmPtr) + (4)) >> 2)], (growMemViews(), 
    HEAP32)[((tmPtr) >> 2)], 0);
    var date = new Date(time);
    if (isNaN(date.getTime())) {
      return -1;
    }
    (growMemViews(), HEAP32)[(((tmPtr) + (24)) >> 2)] = date.getUTCDay();
    var start = Date.UTC(date.getUTCFullYear(), 0, 1, 0, 0, 0, 0);
    var yday = ((date.getTime() - start) / (1e3 * 60 * 60 * 24)) | 0;
    (growMemViews(), HEAP32)[(((tmPtr) + (28)) >> 2)] = yday;
    return date.getTime() / 1e3;
  }))();
  return BigInt(ret);
}

const TZNAME_MAX = 16;

var __tzset_js = (timezone, daylight, std_name, dst_name) => {
  // TODO: Use (malleable) environment variables instead of system settings.
  var currentYear = (new Date).getFullYear();
  var winter = new Date(currentYear, 0, 1);
  var summer = new Date(currentYear, 6, 1);
  var winterOffset = winter.getTimezoneOffset();
  var summerOffset = summer.getTimezoneOffset();
  // Local standard timezone offset. Local standard time is not adjusted for
  // daylight savings.  This code uses the fact that getTimezoneOffset returns
  // a greater value during Standard Time versus Daylight Saving Time (DST).
  // Thus it determines the expected output during Standard Time, and it
  // compares whether the output of the given date the same (Standard) or less
  // (DST).
  var stdTimezoneOffset = Math.max(winterOffset, summerOffset);
  // timezone is specified as seconds west of UTC ("The external variable
  // `timezone` shall be set to the difference, in seconds, between
  // Coordinated Universal Time (UTC) and local standard time."), the same
  // as returned by stdTimezoneOffset.
  // See http://pubs.opengroup.org/onlinepubs/009695399/functions/tzset.html
  (growMemViews(), HEAPU32)[((timezone) >> 2)] = stdTimezoneOffset * 60;
  (growMemViews(), HEAP32)[((daylight) >> 2)] = Number(winterOffset != summerOffset);
  var extractZone = timezoneOffset => {
    // Why inverse sign?
    // Read here https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/getTimezoneOffset
    var sign = timezoneOffset >= 0 ? "-" : "+";
    var absOffset = Math.abs(timezoneOffset);
    var hours = String(Math.floor(absOffset / 60)).padStart(2, "0");
    var minutes = String(absOffset % 60).padStart(2, "0");
    return `UTC${sign}${hours}${minutes}`;
  };
  var winterName = extractZone(winterOffset);
  var summerName = extractZone(summerOffset);
  if (summerOffset < winterOffset) {
    // Northern hemisphere
    stringToUTF8(winterName, std_name, TZNAME_MAX + 1);
    stringToUTF8(summerName, dst_name, TZNAME_MAX + 1);
  } else {
    stringToUTF8(winterName, dst_name, TZNAME_MAX + 1);
    stringToUTF8(summerName, std_name, TZNAME_MAX + 1);
  }
};

const __WASI_CLOCKID_REALTIME = 0;

const __WASI_CLOCKID_THREAD_CPUTIME_ID = 3;

var checkWasiClock = clock_id => clock_id >= __WASI_CLOCKID_REALTIME && clock_id <= __WASI_CLOCKID_THREAD_CPUTIME_ID;

const nowIsMonotonic = 1;

var _emscripten_date_now = () => Date.now();

var timeOrigin = performance.timeOrigin;

var _emscripten_get_now = () => timeOrigin + performance.now();

function _clock_time_get(clk_id, ignored_precision, ptime) {
  ignored_precision = bigintToI53Checked(ignored_precision);
  if (!checkWasiClock(clk_id)) {
    return EINVAL;
  }
  var now;
  // all wasi clocks but realtime are monotonic
  if (clk_id === __WASI_CLOCKID_REALTIME) {
    now = _emscripten_date_now();
  } else if (nowIsMonotonic) {
    now = _emscripten_get_now();
  } else {
    return ENOSYS;
  }
  // "now" is in ms, and wasi times are in ns.
  var nsec = Math.round(now * 1e6);
  (growMemViews(), HEAP64)[((ptime) >> 3)] = BigInt(nsec);
  return 0;
}

var _emscripten_check_blocking_allowed = () => {};

var _emscripten_errn = (str, len) => err(UTF8ToString(str, len));

var runtimeKeepalivePush = () => {
  runtimeKeepaliveCounter += 1;
};

var _emscripten_exit_with_live_runtime = () => {
  runtimeKeepalivePush();
  throw "unwind";
};

const EM_LOG_C_STACK = 8;

const EM_LOG_JS_STACK = 16;

const EM_LOG_NO_PATHS = 64;

var jsStackTrace = () => (new Error).stack.toString();

/** @param {number=} flags */ var getCallstack = flags => {
  var callstack = jsStackTrace();
  // Process all lines:
  var lines = callstack.split("\n");
  callstack = "";
  // Extract components of form:
  // '       Object._main@http://server.com:4324:12'
  var firefoxRe = new RegExp("\\s*(.*?)@(.*?):([0-9]+):([0-9]+)");
  // Extract components of form:
  // '    at Object._main (http://server.com/file.html:4324:12)'
  var chromeRe = new RegExp("\\s*at (.*?) \\((.*):(.*):(.*)\\)");
  for (var line of lines) {
    var symbolName = "";
    var file = "";
    var lineno = 0;
    var column = 0;
    var parts = chromeRe.exec(line);
    if (parts?.length == 5) {
      symbolName = parts[1];
      file = parts[2];
      lineno = parts[3];
      column = parts[4];
    } else {
      parts = firefoxRe.exec(line);
      if (parts?.length >= 4) {
        symbolName = parts[1];
        file = parts[2];
        lineno = parts[3];
        // Old Firefox doesn't carry column information, but in new FF30, it
        // is present. See https://bugzil.la/762556
        column = parts[4] | 0;
      } else {
        // Was not able to extract this line for demangling/sourcemapping
        // purposes. Output it as-is.
        callstack += line + "\n";
        continue;
      }
    }
    // Find the symbols in the callstack that corresponds to the functions that
    // report callstack information, and remove everything up to these from the
    // output.
    if (symbolName == "_emscripten_log" || symbolName == "_emscripten_get_callstack") {
      callstack = "";
      continue;
    }
    if ((flags & (EM_LOG_C_STACK | EM_LOG_JS_STACK))) {
      if (flags & EM_LOG_NO_PATHS) {
        file = file.substring(file.replace(/\\/g, "/").lastIndexOf("/") + 1);
      }
      callstack += `    at ${symbolName} (${file}:${lineno}:${column})\n`;
    }
  }
  // Trim extra whitespace at the end of the output.
  callstack = callstack.replace(/\s+$/, "");
  return callstack;
};

var _emscripten_get_callstack = (flags, str, maxbytes) => {
  var callstack = getCallstack(flags);
  // User can query the required amount of bytes to hold the callstack.
  if (!str || maxbytes <= 0) {
    return lengthBytesUTF8(callstack) + 1;
  }
  // Output callstack string as C string to HEAP.
  var bytesWrittenExcludingNull = stringToUTF8(callstack, str, maxbytes);
  // Return number of bytes written, including null.
  return bytesWrittenExcludingNull + 1;
};

var getHeapMax = () => // Stay one Wasm page short of 4GB: while e.g. Chrome is able to allocate
// full 4GB Wasm memories, the size will wrap back to 0 bytes in Wasm side
// for any code that deals with heap sizes, which would require special
// casing all heap size related code to treat 0 specially.
2147483648;

var _emscripten_get_heap_max = () => getHeapMax();

const GL_INVALID_OPERATION = 1282;

var getEmscriptenSupportedExtensions = ctx => {
  // Restrict the list of advertised extensions to those that we actually
  // support.
  var supportedExtensions = [ // WebGL 1 extensions
  "ANGLE_instanced_arrays", "EXT_blend_minmax", "EXT_disjoint_timer_query", "EXT_frag_depth", "EXT_shader_texture_lod", "EXT_sRGB", "OES_element_index_uint", "OES_fbo_render_mipmap", "OES_standard_derivatives", "OES_texture_float", "OES_texture_half_float", "OES_texture_half_float_linear", "OES_vertex_array_object", "WEBGL_color_buffer_float", "WEBGL_depth_texture", "WEBGL_draw_buffers", // WebGL 2 extensions
  "EXT_color_buffer_float", "EXT_conservative_depth", "EXT_disjoint_timer_query_webgl2", "EXT_render_snorm", "EXT_texture_norm16", "NV_shader_noperspective_interpolation", "OES_sample_variables", "OES_shader_multisample_interpolation", "WEBGL_clip_cull_distance", "WEBGL_draw_instanced_base_vertex_base_instance", "WEBGL_multi_draw_instanced_base_vertex_base_instance", "WEBGL_render_shared_exponent", "WEBGL_stencil_texturing", // WebGL 1 and WebGL 2 extensions
  "EXT_clip_control", "EXT_color_buffer_half_float", "EXT_depth_clamp", "EXT_float_blend", "EXT_polygon_offset_clamp", "EXT_texture_compression_bptc", "EXT_texture_compression_rgtc", "EXT_texture_filter_anisotropic", "EXT_texture_mirror_clamp_to_edge", "KHR_parallel_shader_compile", "OES_texture_float_linear", "WEBGL_blend_func_extended", "WEBGL_compressed_texture_astc", "WEBGL_compressed_texture_etc", "WEBGL_compressed_texture_etc1", "WEBGL_compressed_texture_pvrtc", "WEBGL_compressed_texture_s3tc", "WEBGL_compressed_texture_s3tc_srgb", "WEBGL_debug_renderer_info", "WEBGL_debug_shaders", "WEBGL_lose_context", "WEBGL_multi_draw", "WEBGL_polygon_mode" ];
  // .getSupportedExtensions() can return null if context is lost, so coerce to empty array.
  return ctx.getSupportedExtensions()?.filter(ext => supportedExtensions.includes(ext)) ?? [];
};

var webgl_enable_ANGLE_instanced_arrays = ctx => {
  // Extension available in WebGL 1 from Firefox 26 and Google Chrome 30 onwards. Core feature in WebGL 2.
  var ext = ctx.getExtension("ANGLE_instanced_arrays");
  // Because this extension is a core function in WebGL 2, assign the extension entry points in place of
  // where the core functions will reside in WebGL 2. This way the calling code can call these without
  // having to dynamically branch depending if running against WebGL 1 or WebGL 2.
  if (ext) {
    ctx["vertexAttribDivisor"] = (index, divisor) => ext["vertexAttribDivisorANGLE"](index, divisor);
    ctx["drawArraysInstanced"] = (mode, first, count, primcount) => ext["drawArraysInstancedANGLE"](mode, first, count, primcount);
    ctx["drawElementsInstanced"] = (mode, count, type, indices, primcount) => ext["drawElementsInstancedANGLE"](mode, count, type, indices, primcount);
    return 1;
  }
};

var webgl_enable_EXT_clip_control = ctx => !!(ctx.extClipControl = ctx.getExtension("EXT_clip_control"));

var webgl_enable_EXT_polygon_offset_clamp = ctx => !!(ctx.extPolygonOffsetClamp = ctx.getExtension("EXT_polygon_offset_clamp"));

var webgl_enable_OES_vertex_array_object = ctx => {
  // Extension available in WebGL 1 from Firefox 25 and WebKit 536.28/desktop Safari 6.0.3 onwards. Core feature in WebGL 2.
  var ext = ctx.getExtension("OES_vertex_array_object");
  if (ext) {
    ctx["createVertexArray"] = () => ext["createVertexArrayOES"]();
    ctx["deleteVertexArray"] = vao => ext["deleteVertexArrayOES"](vao);
    ctx["bindVertexArray"] = vao => ext["bindVertexArrayOES"](vao);
    ctx["isVertexArray"] = vao => ext["isVertexArrayOES"](vao);
    return 1;
  }
};

var webgl_enable_WEBGL_draw_buffers = ctx => {
  // Extension available in WebGL 1 from Firefox 28 onwards. Core feature in WebGL 2.
  var ext = ctx.getExtension("WEBGL_draw_buffers");
  if (ext) {
    ctx["drawBuffers"] = (n, bufs) => ext["drawBuffersWEBGL"](n, bufs);
    return 1;
  }
};

var webgl_enable_WEBGL_draw_instanced_base_vertex_base_instance = ctx => // Closure is expected to be allowed to minify the '.dibvbi' property, so not accessing it quoted.
!!(ctx.dibvbi = ctx.getExtension("WEBGL_draw_instanced_base_vertex_base_instance"));

var webgl_enable_WEBGL_multi_draw = ctx => // Closure is expected to be allowed to minify the '.multiDrawWebgl' property, so not accessing it quoted.
!!(ctx.multiDrawWebgl = ctx.getExtension("WEBGL_multi_draw"));

var webgl_enable_WEBGL_multi_draw_instanced_base_vertex_base_instance = ctx => !!(ctx.mdibvbi = ctx.getExtension("WEBGL_multi_draw_instanced_base_vertex_base_instance"));

var webgl_enable_WEBGL_polygon_mode = ctx => !!(ctx.webglPolygonMode = ctx.getExtension("WEBGL_polygon_mode"));

var GL = {
  counter: 1,
  buffers: [],
  programs: [],
  framebuffers: [],
  renderbuffers: [],
  textures: [],
  shaders: [],
  vaos: [],
  contexts: {},
  offscreenCanvases: {},
  queries: [],
  samplers: [],
  transformFeedbacks: [],
  syncs: [],
  stringCache: {},
  stringiCache: {},
  unpackAlignment: 4,
  unpackRowLength: 0,
  packRowLength: 0,
  recordError: errorCode => {
    if (!GL.lastError) {
      GL.lastError = errorCode;
    }
  },
  getNewId: table => {
    var ret = GL.counter++;
    for (var i = table.length; i < ret; i++) {
      table[i] = null;
    }
    return ret;
  },
  genObject: (n, buffers, createFunction, objectTable) => {
    for (var i = 0; i < n; i++) {
      var buffer = GLctx[createFunction]();
      var id = buffer && GL.getNewId(objectTable);
      if (buffer) {
        buffer.name = id;
        objectTable[id] = buffer;
      } else {
        GL.recordError(GL_INVALID_OPERATION);
      }
      (growMemViews(), HEAP32)[(((buffers) + (i * 4)) >> 2)] = id;
    }
  },
  getSource: (shader, count, string, length) => {
    var source = "";
    for (var i = 0; i < count; ++i) {
      var len = length ? (growMemViews(), HEAPU32)[(((length) + (i * 4)) >> 2)] : undefined;
      source += UTF8ToString((growMemViews(), HEAPU32)[(((string) + (i * 4)) >> 2)], len);
    }
    return source;
  },
  createContext: (/** @type {HTMLCanvasElement} */ canvas, webGLContextAttributes) => {
    // BUG: Workaround Safari WebGL issue: After successfully acquiring WebGL
    // context on a canvas, calling .getContext() will always return that
    // context independent of which 'webgl' or 'webgl2'
    // context version was passed. See:
    //   https://webkit.org/b/222758
    // and:
    //   https://github.com/emscripten-core/emscripten/issues/13295.
    // TODO: Once the bug is fixed and shipped in Safari, adjust the Safari
    // version field in above check.
    if (!canvas.getContextSafariWebGL2Fixed) {
      canvas.getContextSafariWebGL2Fixed = canvas.getContext;
      /** @type {function(this:HTMLCanvasElement, string, (Object|null)=): (RenderingContext|null)} */ function fixedGetContext(ver, attrs) {
        var gl = canvas.getContextSafariWebGL2Fixed(ver, attrs);
        return ((ver == "webgl") == (gl instanceof WebGLRenderingContext)) ? gl : null;
      }
      canvas.getContext = fixedGetContext;
    }
    var ctx = (webGLContextAttributes.majorVersion > 1) ? canvas.getContext("webgl2", webGLContextAttributes) : canvas.getContext("webgl", webGLContextAttributes);
    if (!ctx) return 0;
    var handle = GL.registerContext(ctx, webGLContextAttributes);
    return handle;
  },
  registerContext: (ctx, webGLContextAttributes) => {
    // with pthreads a context is a location in memory with some synchronized
    // data between threads
    var handle = _malloc(8);
    (growMemViews(), HEAPU32)[(((handle) + (4)) >> 2)] = _pthread_self();
    // the thread pointer of the thread that owns the control of the context
    var context = {
      handle,
      attributes: webGLContextAttributes,
      version: webGLContextAttributes.majorVersion,
      GLctx: ctx
    };
    // Store the created context object so that we can access the context
    // given a canvas without having to pass the parameters again.
    if (ctx.canvas) ctx.canvas.GLctxObject = context;
    GL.contexts[handle] = context;
    if (typeof webGLContextAttributes.enableExtensionsByDefault === "undefined" || webGLContextAttributes.enableExtensionsByDefault) {
      GL.initExtensions(context);
    }
    return handle;
  },
  makeContextCurrent: contextHandle => {
    // Active Emscripten GL layer context object.
    GL.currentContext = GL.contexts[contextHandle];
    // Active WebGL context object.
    Module["ctx"] = GLctx = GL.currentContext?.GLctx;
    return !(contextHandle && !GLctx);
  },
  getContext: contextHandle => GL.contexts[contextHandle],
  deleteContext: contextHandle => {
    if (GL.currentContext === GL.contexts[contextHandle]) {
      GL.currentContext = null;
    }
    if (typeof JSEvents === "object") {
      // Release all JS event handlers on the DOM element that the GL context is
      // associated with since the context is now deleted.
      JSEvents.removeAllHandlersOnTarget(GL.contexts[contextHandle].GLctx.canvas);
    }
    // Make sure the canvas object no longer refers to the context object so
    // there are no GC surprises.
    if (GL.contexts[contextHandle]?.GLctx.canvas) {
      GL.contexts[contextHandle].GLctx.canvas.GLctxObject = undefined;
    }
    _free(GL.contexts[contextHandle].handle);
    GL.contexts[contextHandle] = null;
  },
  initExtensions: context => {
    // If this function is called without a specific context object, init the
    // extensions of the currently active context.
    context ||= GL.currentContext;
    if (context.initExtensionsDone) return;
    context.initExtensionsDone = true;
    var gl = context.GLctx;
    // Detect the presence of a few extensions manually, since the GL interop
    // layer itself will need to know if they exist.
    // Extensions that are available in both WebGL 1 and WebGL 2
    webgl_enable_WEBGL_multi_draw(gl);
    webgl_enable_EXT_polygon_offset_clamp(gl);
    webgl_enable_EXT_clip_control(gl);
    webgl_enable_WEBGL_polygon_mode(gl);
    // Extensions that are only available in WebGL 1 (the calls will be no-ops
    // if called on a WebGL 2 context active)
    webgl_enable_ANGLE_instanced_arrays(gl);
    webgl_enable_OES_vertex_array_object(gl);
    webgl_enable_WEBGL_draw_buffers(gl);
    // Extensions that are available from WebGL >= 2 (no-op if called on a WebGL 1 context active)
    webgl_enable_WEBGL_draw_instanced_base_vertex_base_instance(gl);
    webgl_enable_WEBGL_multi_draw_instanced_base_vertex_base_instance(gl);
    // On WebGL 2, EXT_disjoint_timer_query is replaced with an alternative
    // that's based on core APIs, and exposes only the queryCounterEXT()
    // entrypoint.
    if (context.version >= 2) {
      gl.disjointTimerQueryExt = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    }
    // However, Firefox exposes the WebGL 1 version on WebGL 2 as well and
    // thus we look for the WebGL 1 version again if the WebGL 2 version
    // isn't present. https://bugzil.la/1328882
    if (context.version < 2 || !gl.disjointTimerQueryExt) {
      gl.disjointTimerQueryExt = gl.getExtension("EXT_disjoint_timer_query");
    }
    for (var ext of getEmscriptenSupportedExtensions(gl)) {
      // WEBGL_lose_context, WEBGL_debug_renderer_info and WEBGL_debug_shaders
      // are not enabled by default.
      if (!ext.includes("lose_context") && !ext.includes("debug")) {
        // Call .getExtension() to enable that extension permanently.
        gl.getExtension(ext);
      }
    }
  }
};

var GLctx;

var _emscripten_glActiveTexture = x0 => GLctx.activeTexture(x0);

var _emscripten_glAttachShader = (program, shader) => {
  GLctx.attachShader(GL.programs[program], GL.shaders[shader]);
};

var _emscripten_glBeginQuery = (target, id) => {
  GLctx.beginQuery(target, GL.queries[id]);
};

var _emscripten_glBeginTransformFeedback = x0 => GLctx.beginTransformFeedback(x0);

var _emscripten_glBindAttribLocation = (program, index, name) => {
  GLctx.bindAttribLocation(GL.programs[program], index, UTF8ToString(name));
};

const GL_PIXEL_PACK_BUFFER = 35051;

const GL_PIXEL_UNPACK_BUFFER = 35052;

var _emscripten_glBindBuffer = (target, buffer) => {
  if (target == GL_PIXEL_PACK_BUFFER) {
    // In WebGL 2 glReadPixels entry point, we need to use a different WebGL 2
    // API function call when a buffer is bound to
    // GL_PIXEL_PACK_BUFFER_BINDING point, so must keep track whether that
    // binding point is non-null to know what is the proper API function to
    // call.
    GLctx.currentPixelPackBufferBinding = buffer;
  } else if (target == GL_PIXEL_UNPACK_BUFFER) {
    // In WebGL 2 gl(Compressed)Tex(Sub)Image[23]D entry points, we need to
    // use a different WebGL 2 API function call when a buffer is bound to
    // GL_PIXEL_UNPACK_BUFFER_BINDING point, so must keep track whether that
    // binding point is non-null to know what is the proper API function to
    // call.
    GLctx.currentPixelUnpackBufferBinding = buffer;
  }
  GLctx.bindBuffer(target, GL.buffers[buffer]);
};

var _emscripten_glBindBufferBase = (target, index, buffer) => {
  GLctx.bindBufferBase(target, index, GL.buffers[buffer]);
};

var _emscripten_glBindBufferRange = (target, index, buffer, offset, ptrsize) => {
  GLctx.bindBufferRange(target, index, GL.buffers[buffer], offset, ptrsize);
};

var _emscripten_glBindFramebuffer = (target, framebuffer) => {
  GLctx.bindFramebuffer(target, GL.framebuffers[framebuffer]);
};

var _emscripten_glBindRenderbuffer = (target, renderbuffer) => {
  GLctx.bindRenderbuffer(target, GL.renderbuffers[renderbuffer]);
};

var _emscripten_glBindSampler = (unit, sampler) => {
  GLctx.bindSampler(unit, GL.samplers[sampler]);
};

var _emscripten_glBindTexture = (target, texture) => {
  GLctx.bindTexture(target, GL.textures[texture]);
};

var _emscripten_glBindTransformFeedback = (target, id) => {
  GLctx.bindTransformFeedback(target, GL.transformFeedbacks[id]);
};

var _emscripten_glBindVertexArray = vao => {
  GLctx.bindVertexArray(GL.vaos[vao]);
};

var _emscripten_glBlendColor = (x0, x1, x2, x3) => GLctx.blendColor(x0, x1, x2, x3);

var _emscripten_glBlendEquation = x0 => GLctx.blendEquation(x0);

var _emscripten_glBlendEquationSeparate = (x0, x1) => GLctx.blendEquationSeparate(x0, x1);

var _emscripten_glBlendFunc = (x0, x1) => GLctx.blendFunc(x0, x1);

var _emscripten_glBlendFuncSeparate = (x0, x1, x2, x3) => GLctx.blendFuncSeparate(x0, x1, x2, x3);

var _emscripten_glBlitFramebuffer = (x0, x1, x2, x3, x4, x5, x6, x7, x8, x9) => GLctx.blitFramebuffer(x0, x1, x2, x3, x4, x5, x6, x7, x8, x9);

var _emscripten_glBufferData = (target, size, data, usage) => {
  if (GL.currentContext.version >= 2) {
    // If size is zero, WebGL would interpret uploading the whole input
    // arraybuffer (starting from given offset), which would not make sense in
    // WebAssembly, so avoid uploading if size is zero. However we must still
    // call bufferData to establish a backing storage of zero bytes.
    if (data && size) {
      GLctx.bufferData(target, (growMemViews(), HEAPU8), usage, data, size);
    } else {
      GLctx.bufferData(target, size, usage);
    }
    return;
  }
  // N.b. here first form specifies a heap subarray, second form an integer
  // size, so the ?: code here is polymorphic. It is advised to avoid
  // randomly mixing both uses in calling code, to avoid any potential JS
  // engine JIT issues.
  GLctx.bufferData(target, data ? (growMemViews(), HEAPU8).subarray(data, data + size) : size, usage);
};

var webglBufferSubData = (target, offset, size, data, src = (growMemViews(), HEAPU8)) => {
  if (GL.currentContext.version >= 2) {
    size && GLctx.bufferSubData(target, offset, src, data, size);
    return;
  }
  GLctx.bufferSubData(target, offset, src.subarray(data, data + size));
};

var _emscripten_glBufferSubData = (target, offset, size, data) => webglBufferSubData(target, offset, size, data);

var _emscripten_glCheckFramebufferStatus = x0 => GLctx.checkFramebufferStatus(x0);

var _emscripten_glClear = x0 => GLctx.clear(x0);

var _emscripten_glClearBufferfi = (x0, x1, x2, x3) => GLctx.clearBufferfi(x0, x1, x2, x3);

/** @type {!Float32Array} */ var HEAPF32;

var _emscripten_glClearBufferfv = (buffer, drawbuffer, value) => {
  GLctx.clearBufferfv(buffer, drawbuffer, (growMemViews(), HEAPF32), ((value) >> 2));
};

var _emscripten_glClearBufferiv = (buffer, drawbuffer, value) => {
  GLctx.clearBufferiv(buffer, drawbuffer, (growMemViews(), HEAP32), ((value) >> 2));
};

var _emscripten_glClearBufferuiv = (buffer, drawbuffer, value) => {
  GLctx.clearBufferuiv(buffer, drawbuffer, (growMemViews(), HEAPU32), ((value) >> 2));
};

var _emscripten_glClearColor = (x0, x1, x2, x3) => GLctx.clearColor(x0, x1, x2, x3);

var _emscripten_glClearDepthf = x0 => GLctx.clearDepth(x0);

var _emscripten_glClearStencil = x0 => GLctx.clearStencil(x0);

var _emscripten_glClientWaitSync = (sync, flags, timeout) => {
  // WebGL2 vs GLES3 differences: in GLES3, the timeout parameter is a uint64, where 0xFFFFFFFFFFFFFFFFULL means GL_TIMEOUT_IGNORED.
  // In JS, there's no 64-bit value types, so instead timeout is taken to be signed, and GL_TIMEOUT_IGNORED is given value -1.
  // Inherently the value accepted in the timeout is lossy, and can't take in arbitrary u64 bit pattern (but most likely doesn't matter)
  // See https://registry.khronos.org/webgl/specs/latest/2.0/#5.15
  timeout = Number(timeout);
  return GLctx.clientWaitSync(GL.syncs[sync], flags, timeout);
};

var _emscripten_glColorMask = (red, green, blue, alpha) => {
  GLctx.colorMask(!!red, !!green, !!blue, !!alpha);
};

var _emscripten_glCompileShader = shader => {
  GLctx.compileShader(GL.shaders[shader]);
};

var _emscripten_glCompressedTexImage2D = (target, level, internalFormat, width, height, border, imageSize, data) => {
  // `data` may be null here, which means "allocate uninitialized space but
  // don't upload" in GLES parlance, but `compressedTexImage2D` requires the
  // final data parameter, so we simply pass a heap view starting at zero
  // effectively uploading whatever happens to be near address zero.  See
  // https://github.com/emscripten-core/emscripten/issues/19300.
  if (GL.currentContext.version >= 2) {
    if (GLctx.currentPixelUnpackBufferBinding || !imageSize) {
      GLctx.compressedTexImage2D(target, level, internalFormat, width, height, border, imageSize, data);
      return;
    }
    GLctx.compressedTexImage2D(target, level, internalFormat, width, height, border, (growMemViews(), 
    HEAPU8), data, imageSize);
    return;
  }
  GLctx.compressedTexImage2D(target, level, internalFormat, width, height, border, (growMemViews(), 
  HEAPU8).subarray(data, data + imageSize));
};

var _emscripten_glCompressedTexImage3D = (target, level, internalFormat, width, height, depth, border, imageSize, data) => {
  if (GLctx.currentPixelUnpackBufferBinding) {
    GLctx.compressedTexImage3D(target, level, internalFormat, width, height, depth, border, imageSize, data);
  } else {
    GLctx.compressedTexImage3D(target, level, internalFormat, width, height, depth, border, (growMemViews(), 
    HEAPU8), data, imageSize);
  }
};

var _emscripten_glCompressedTexSubImage2D = (target, level, xoffset, yoffset, width, height, format, imageSize, data) => {
  if (GL.currentContext.version >= 2) {
    if (GLctx.currentPixelUnpackBufferBinding || !imageSize) {
      GLctx.compressedTexSubImage2D(target, level, xoffset, yoffset, width, height, format, imageSize, data);
      return;
    }
    GLctx.compressedTexSubImage2D(target, level, xoffset, yoffset, width, height, format, (growMemViews(), 
    HEAPU8), data, imageSize);
    return;
  }
  GLctx.compressedTexSubImage2D(target, level, xoffset, yoffset, width, height, format, (growMemViews(), 
  HEAPU8).subarray(data, data + imageSize));
};

var _emscripten_glCompressedTexSubImage3D = (target, level, xoffset, yoffset, zoffset, width, height, depth, format, imageSize, data) => {
  if (GLctx.currentPixelUnpackBufferBinding) {
    GLctx.compressedTexSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, imageSize, data);
  } else {
    GLctx.compressedTexSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, (growMemViews(), 
    HEAPU8), data, imageSize);
  }
};

var _emscripten_glCopyBufferSubData = (x0, x1, x2, x3, x4) => GLctx.copyBufferSubData(x0, x1, x2, x3, x4);

var _emscripten_glCopyTexImage2D = (x0, x1, x2, x3, x4, x5, x6, x7) => GLctx.copyTexImage2D(x0, x1, x2, x3, x4, x5, x6, x7);

var _emscripten_glCopyTexSubImage2D = (x0, x1, x2, x3, x4, x5, x6, x7) => GLctx.copyTexSubImage2D(x0, x1, x2, x3, x4, x5, x6, x7);

var _emscripten_glCopyTexSubImage3D = (x0, x1, x2, x3, x4, x5, x6, x7, x8) => GLctx.copyTexSubImage3D(x0, x1, x2, x3, x4, x5, x6, x7, x8);

var _emscripten_glCreateProgram = () => {
  var id = GL.getNewId(GL.programs);
  var program = GLctx.createProgram();
  // Store additional information needed for each shader program:
  program.name = id;
  // Lazy cache results of
  // glGetProgramiv(GL_ACTIVE_UNIFORM_MAX_LENGTH/GL_ACTIVE_ATTRIBUTE_MAX_LENGTH/GL_ACTIVE_UNIFORM_BLOCK_MAX_NAME_LENGTH)
  program.maxUniformLength = program.maxAttributeLength = program.maxUniformBlockNameLength = 0;
  program.uniformIdCounter = 1;
  GL.programs[id] = program;
  return id;
};

var _emscripten_glCreateShader = shaderType => {
  var id = GL.getNewId(GL.shaders);
  GL.shaders[id] = GLctx.createShader(shaderType);
  return id;
};

var _emscripten_glCullFace = x0 => GLctx.cullFace(x0);

var _emscripten_glDeleteBuffers = (n, buffers) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((buffers) + (i * 4)) >> 2)];
    var buffer = GL.buffers[id];
    // From spec: "glDeleteBuffers silently ignores 0's and names that do not
    // correspond to existing buffer objects."
    if (!buffer) continue;
    GLctx.deleteBuffer(buffer);
    buffer.name = 0;
    GL.buffers[id] = null;
    if (id == GLctx.currentPixelPackBufferBinding) GLctx.currentPixelPackBufferBinding = 0;
    if (id == GLctx.currentPixelUnpackBufferBinding) GLctx.currentPixelUnpackBufferBinding = 0;
  }
};

var _emscripten_glDeleteFramebuffers = (n, framebuffers) => {
  for (var i = 0; i < n; ++i) {
    var id = (growMemViews(), HEAP32)[(((framebuffers) + (i * 4)) >> 2)];
    var framebuffer = GL.framebuffers[id];
    if (!framebuffer) continue;
    // GL spec: "glDeleteFramebuffers silently ignores 0s and names that do not correspond to existing framebuffer objects".
    GLctx.deleteFramebuffer(framebuffer);
    framebuffer.name = 0;
    GL.framebuffers[id] = null;
  }
};

const GL_INVALID_VALUE = 1281;

var _emscripten_glDeleteProgram = id => {
  if (!id) return;
  var program = GL.programs[id];
  if (!program) {
    // glDeleteProgram actually signals an error when deleting a nonexisting
    // object, unlike some other GL delete functions.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  GLctx.deleteProgram(program);
  program.name = 0;
  GL.programs[id] = null;
};

var _emscripten_glDeleteQueries = (n, ids) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((ids) + (i * 4)) >> 2)];
    var query = GL.queries[id];
    if (!query) continue;
    // GL spec: "unused names in ids are ignored, as is the name zero."
    GLctx.deleteQuery(query);
    GL.queries[id] = null;
  }
};

var _emscripten_glDeleteRenderbuffers = (n, renderbuffers) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((renderbuffers) + (i * 4)) >> 2)];
    var renderbuffer = GL.renderbuffers[id];
    if (!renderbuffer) continue;
    // GL spec: "glDeleteRenderbuffers silently ignores 0s and names that do not correspond to existing renderbuffer objects".
    GLctx.deleteRenderbuffer(renderbuffer);
    renderbuffer.name = 0;
    GL.renderbuffers[id] = null;
  }
};

var _emscripten_glDeleteSamplers = (n, samplers) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((samplers) + (i * 4)) >> 2)];
    var sampler = GL.samplers[id];
    if (!sampler) continue;
    GLctx.deleteSampler(sampler);
    sampler.name = 0;
    GL.samplers[id] = null;
  }
};

var _emscripten_glDeleteShader = id => {
  if (!id) return;
  var shader = GL.shaders[id];
  if (!shader) {
    // glDeleteShader actually signals an error when deleting a nonexisting
    // object, unlike some other GL delete functions.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  GLctx.deleteShader(shader);
  GL.shaders[id] = null;
};

var _emscripten_glDeleteSync = id => {
  if (!id) return;
  var sync = GL.syncs[id];
  if (!sync) {
    // glDeleteSync signals an error when deleting a nonexisting object, unlike some other GL delete functions.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  GLctx.deleteSync(sync);
  sync.name = 0;
  GL.syncs[id] = null;
};

var _emscripten_glDeleteTextures = (n, textures) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((textures) + (i * 4)) >> 2)];
    var texture = GL.textures[id];
    // GL spec: "glDeleteTextures silently ignores 0s and names that do not
    // correspond to existing textures".
    if (!texture) continue;
    GLctx.deleteTexture(texture);
    texture.name = 0;
    GL.textures[id] = null;
  }
};

var _emscripten_glDeleteTransformFeedbacks = (n, ids) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((ids) + (i * 4)) >> 2)];
    var transformFeedback = GL.transformFeedbacks[id];
    if (!transformFeedback) continue;
    // GL spec: "unused names in ids are ignored, as is the name zero."
    GLctx.deleteTransformFeedback(transformFeedback);
    transformFeedback.name = 0;
    GL.transformFeedbacks[id] = null;
  }
};

var _emscripten_glDeleteVertexArrays = (n, vaos) => {
  for (var i = 0; i < n; i++) {
    var id = (growMemViews(), HEAP32)[(((vaos) + (i * 4)) >> 2)];
    GLctx.deleteVertexArray(GL.vaos[id]);
    GL.vaos[id] = null;
  }
};

var _emscripten_glDepthFunc = x0 => GLctx.depthFunc(x0);

var _emscripten_glDepthMask = flag => {
  GLctx.depthMask(!!flag);
};

var _emscripten_glDepthRangef = (x0, x1) => GLctx.depthRange(x0, x1);

var _emscripten_glDetachShader = (program, shader) => {
  GLctx.detachShader(GL.programs[program], GL.shaders[shader]);
};

var _emscripten_glDisable = x0 => GLctx.disable(x0);

var _emscripten_glDisableVertexAttribArray = index => {
  GLctx.disableVertexAttribArray(index);
};

var _emscripten_glDrawArrays = (mode, first, count) => {
  GLctx.drawArrays(mode, first, count);
};

var _emscripten_glDrawArraysInstanced = (mode, first, count, primcount) => {
  GLctx.drawArraysInstanced(mode, first, count, primcount);
};

var tempFixedLengthArray = [];

var _emscripten_glDrawBuffers = (n, bufs) => {
  var bufArray = tempFixedLengthArray[n];
  for (var i = 0; i < n; i++) {
    bufArray[i] = (growMemViews(), HEAP32)[(((bufs) + (i * 4)) >> 2)];
  }
  GLctx.drawBuffers(bufArray);
};

var _emscripten_glDrawElements = (mode, count, type, indices) => {
  GLctx.drawElements(mode, count, type, indices);
};

var _emscripten_glDrawElementsInstanced = (mode, count, type, indices, primcount) => {
  GLctx.drawElementsInstanced(mode, count, type, indices, primcount);
};

var _emscripten_glDrawRangeElements = (mode, start, end, count, type, indices) => {
  // TODO: This should be a trivial pass-through function registered at the bottom of this page as
  // glFuncs[6][1] += ' drawRangeElements';
  // but due to https://bugzil.la/1202427,
  // we work around by ignoring the range.
  _glDrawElements(mode, count, type, indices);
};

var _emscripten_glEnable = x0 => GLctx.enable(x0);

var _emscripten_glEnableVertexAttribArray = index => {
  GLctx.enableVertexAttribArray(index);
};

var _emscripten_glEndQuery = x0 => GLctx.endQuery(x0);

var _emscripten_glEndTransformFeedback = () => GLctx.endTransformFeedback();

var _emscripten_glFenceSync = (condition, flags) => {
  var sync = GLctx.fenceSync(condition, flags);
  if (sync) {
    var id = GL.getNewId(GL.syncs);
    sync.name = id;
    GL.syncs[id] = sync;
    return id;
  }
  return 0;
};

var _emscripten_glFinish = () => GLctx.finish();

var _emscripten_glFlush = () => GLctx.flush();

var _emscripten_glFramebufferRenderbuffer = (target, attachment, renderbuffertarget, renderbuffer) => {
  GLctx.framebufferRenderbuffer(target, attachment, renderbuffertarget, GL.renderbuffers[renderbuffer]);
};

var _emscripten_glFramebufferTexture2D = (target, attachment, textarget, texture, level) => {
  GLctx.framebufferTexture2D(target, attachment, textarget, GL.textures[texture], level);
};

var _emscripten_glFramebufferTextureLayer = (target, attachment, texture, level, layer) => {
  GLctx.framebufferTextureLayer(target, attachment, GL.textures[texture], level, layer);
};

var _emscripten_glFrontFace = x0 => GLctx.frontFace(x0);

var _emscripten_glGenBuffers = (n, buffers) => {
  GL.genObject(n, buffers, "createBuffer", GL.buffers);
};

var _emscripten_glGenFramebuffers = (n, ids) => {
  GL.genObject(n, ids, "createFramebuffer", GL.framebuffers);
};

var _emscripten_glGenQueries = (n, ids) => {
  GL.genObject(n, ids, "createQuery", GL.queries);
};

var _emscripten_glGenRenderbuffers = (n, renderbuffers) => {
  GL.genObject(n, renderbuffers, "createRenderbuffer", GL.renderbuffers);
};

var _emscripten_glGenSamplers = (n, samplers) => {
  GL.genObject(n, samplers, "createSampler", GL.samplers);
};

var _emscripten_glGenTextures = (n, textures) => {
  GL.genObject(n, textures, "createTexture", GL.textures);
};

var _emscripten_glGenTransformFeedbacks = (n, ids) => {
  GL.genObject(n, ids, "createTransformFeedback", GL.transformFeedbacks);
};

var _emscripten_glGenVertexArrays = (n, arrays) => {
  GL.genObject(n, arrays, "createVertexArray", GL.vaos);
};

var _emscripten_glGenerateMipmap = x0 => GLctx.generateMipmap(x0);

var __glGetActiveAttribOrUniform = (funcName, program, index, bufSize, length, size, type, name) => {
  program = GL.programs[program];
  var info = GLctx[funcName](program, index);
  if (info) {
    // If an error occurs, nothing will be written to length, size and type and name.
    var numBytesWrittenExclNull = name && stringToUTF8(info.name, name, bufSize);
    if (length) (growMemViews(), HEAP32)[((length) >> 2)] = numBytesWrittenExclNull;
    if (size) (growMemViews(), HEAP32)[((size) >> 2)] = info.size;
    if (type) (growMemViews(), HEAP32)[((type) >> 2)] = info.type;
  }
};

var _emscripten_glGetActiveAttrib = (program, index, bufSize, length, size, type, name) => __glGetActiveAttribOrUniform("getActiveAttrib", program, index, bufSize, length, size, type, name);

var _emscripten_glGetActiveUniform = (program, index, bufSize, length, size, type, name) => __glGetActiveAttribOrUniform("getActiveUniform", program, index, bufSize, length, size, type, name);

var _emscripten_glGetActiveUniformBlockName = (program, uniformBlockIndex, bufSize, length, uniformBlockName) => {
  program = GL.programs[program];
  var result = GLctx.getActiveUniformBlockName(program, uniformBlockIndex);
  if (!result) return;
  // If an error occurs, nothing will be written to uniformBlockName or length.
  if (uniformBlockName && bufSize > 0) {
    var numBytesWrittenExclNull = stringToUTF8(result, uniformBlockName, bufSize);
    if (length) (growMemViews(), HEAP32)[((length) >> 2)] = numBytesWrittenExclNull;
  } else {
    if (length) (growMemViews(), HEAP32)[((length) >> 2)] = 0;
  }
};

const GL_UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES = 35395;

const GL_UNIFORM_BLOCK_NAME_LENGTH = 35393;

var _emscripten_glGetActiveUniformBlockiv = (program, uniformBlockIndex, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if params == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  program = GL.programs[program];
  if (pname == GL_UNIFORM_BLOCK_NAME_LENGTH) {
    var name = GLctx.getActiveUniformBlockName(program, uniformBlockIndex);
    (growMemViews(), HEAP32)[((params) >> 2)] = name.length + 1;
    return;
  }
  var result = GLctx.getActiveUniformBlockParameter(program, uniformBlockIndex, pname);
  if (result === null) return;
  // If an error occurs, nothing should be written to params.
  if (pname == GL_UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES) {
    for (var i = 0; i < result.length; i++) {
      (growMemViews(), HEAP32)[(((params) + (i * 4)) >> 2)] = result[i];
    }
  } else {
    (growMemViews(), HEAP32)[((params) >> 2)] = result;
  }
};

var _emscripten_glGetActiveUniformsiv = (program, uniformCount, uniformIndices, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if params == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  if (uniformCount > 0 && uniformIndices == 0) {
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  program = GL.programs[program];
  var ids = [];
  for (var i = 0; i < uniformCount; i++) {
    ids.push((growMemViews(), HEAP32)[(((uniformIndices) + (i * 4)) >> 2)]);
  }
  var result = GLctx.getActiveUniforms(program, ids, pname);
  if (!result) return;
  // GL spec: If an error is generated, nothing is written out to params.
  var len = result.length;
  for (var i = 0; i < len; i++) {
    (growMemViews(), HEAP32)[(((params) + (i * 4)) >> 2)] = result[i];
  }
};

var _emscripten_glGetAttachedShaders = (program, maxCount, count, shaders) => {
  var result = GLctx.getAttachedShaders(GL.programs[program]);
  var len = result.length;
  if (len > maxCount) {
    len = maxCount;
  }
  (growMemViews(), HEAP32)[((count) >> 2)] = len;
  for (var i = 0; i < len; ++i) {
    var id = GL.shaders.indexOf(result[i]);
    (growMemViews(), HEAP32)[(((shaders) + (i * 4)) >> 2)] = id;
  }
};

var _emscripten_glGetAttribLocation = (program, name) => GLctx.getAttribLocation(GL.programs[program], UTF8ToString(name));

const EM_FUNC_SIG_PARAM_B = 4;

const EM_FUNC_SIG_PARAM_F = 2;

const EM_FUNC_SIG_PARAM_I = 0;

const EM_FUNC_SIG_PARAM_J = 1;

const GL_ARRAY_BUFFER_BINDING = 34964;

const GL_COMPRESSED_TEXTURE_FORMATS = 34467;

const GL_COPY_READ_BUFFER_BINDING = 36662;

const GL_COPY_WRITE_BUFFER_BINDING = 36663;

const GL_CURRENT_PROGRAM = 35725;

const GL_ELEMENT_ARRAY_BUFFER_BINDING = 34965;

const GL_FRAMEBUFFER_BINDING = 36006;

const GL_INVALID_ENUM = 1280;

const GL_MAJOR_VERSION = 33307;

const GL_MINOR_VERSION = 33308;

const GL_NUM_COMPRESSED_TEXTURE_FORMATS = 34466;

const GL_NUM_EXTENSIONS = 33309;

const GL_NUM_PROGRAM_BINARY_FORMATS = 34814;

const GL_NUM_SHADER_BINARY_FORMATS = 36345;

const GL_PIXEL_PACK_BUFFER_BINDING = 35053;

const GL_PIXEL_UNPACK_BUFFER_BINDING = 35055;

const GL_READ_FRAMEBUFFER_BINDING = 36010;

const GL_RENDERBUFFER_BINDING = 36007;

const GL_SAMPLER_BINDING = 35097;

const GL_SHADER_BINARY_FORMATS = 36344;

const GL_SHADER_COMPILER = 36346;

const GL_TEXTURE_BINDING_2D = 32873;

const GL_TEXTURE_BINDING_2D_ARRAY = 35869;

const GL_TEXTURE_BINDING_3D = 32874;

const GL_TEXTURE_BINDING_CUBE_MAP = 34068;

const GL_TRANSFORM_FEEDBACK_BINDING = 36389;

const GL_TRANSFORM_FEEDBACK_BUFFER_BINDING = 35983;

const GL_UNIFORM_BUFFER_BINDING = 35368;

const GL_VERTEX_ARRAY_BINDING = 34229;

var webglGetExtensions = () => {
  var exts = getEmscriptenSupportedExtensions(GLctx);
  exts = exts.concat(exts.map(e => "GL_" + e));
  return exts;
};

var writeI53ToI64 = (ptr, num) => {
  (growMemViews(), HEAPU32)[((ptr) >> 2)] = num;
  var lower = (growMemViews(), HEAPU32)[((ptr) >> 2)];
  (growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)] = (num - lower) / 4294967296;
};

var emscriptenWebGLGet = (name_, p, type) => {
  // Guard against user passing a null pointer.
  // Note that GLES2 spec does not say anything about how passing a null
  // pointer should be treated.  Testing on desktop core GL 3, the application
  // crashes on glGetIntegerv to a null pointer, but better to report an error
  // instead of doing anything random.
  if (!p) {
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  var ret = undefined;
  switch (name_) {
   // Handle a few trivial GLES values
    case GL_SHADER_COMPILER:
    ret = 1;
    break;

   case GL_SHADER_BINARY_FORMATS:
    if (type != EM_FUNC_SIG_PARAM_I && type != EM_FUNC_SIG_PARAM_J) {
      GL.recordError(GL_INVALID_ENUM);
    }
    // Do not write anything to the out pointer, since no binary formats are
    // supported.
    return;

   case GL_NUM_PROGRAM_BINARY_FORMATS:
   case GL_NUM_SHADER_BINARY_FORMATS:
    ret = 0;
    break;

   case GL_NUM_COMPRESSED_TEXTURE_FORMATS:
    // WebGL doesn't have GL_NUM_COMPRESSED_TEXTURE_FORMATS (it's obsolete
    // since GL_COMPRESSED_TEXTURE_FORMATS returns a JS array that can be
    // queried for length), so implement it ourselves to allow C++ GLES2
    // code to get the length.
    var formats = GLctx.getParameter(GL_COMPRESSED_TEXTURE_FORMATS);
    ret = formats ? formats.length : 0;
    break;

   case GL_NUM_EXTENSIONS:
    if (GL.currentContext.version < 2) {
      // Calling GLES3/WebGL2 function with a GLES2/WebGL1 context
      GL.recordError(GL_INVALID_OPERATION);
      return;
    }
    ret = webglGetExtensions().length;
    break;

   case GL_MAJOR_VERSION:
   case GL_MINOR_VERSION:
    if (GL.currentContext.version < 2) {
      GL.recordError(GL_INVALID_ENUM);
      return;
    }
    ret = name_ == GL_MAJOR_VERSION ? 3 : 0;
    // return version 3.0
    break;
  }
  if (ret === undefined) {
    var result = GLctx.getParameter(name_);
    switch (typeof result) {
     case "number":
      ret = result;
      break;

     case "boolean":
      ret = result ? 1 : 0;
      break;

     case "string":
      GL.recordError(GL_INVALID_ENUM);
      return;

     case "object":
      if (result === null) {
        // null is a valid result for some (e.g., which buffer is bound -
        // perhaps nothing is bound), but otherwise can mean an invalid
        // name_, which we need to report as an error
        switch (name_) {
         case GL_ARRAY_BUFFER_BINDING:
         case GL_CURRENT_PROGRAM:
         case GL_ELEMENT_ARRAY_BUFFER_BINDING:
         case GL_FRAMEBUFFER_BINDING:
         // or GL_DRAW_FRAMEBUFFER_BINDING
          case GL_RENDERBUFFER_BINDING:
         case GL_TEXTURE_BINDING_2D:
         case GL_VERTEX_ARRAY_BINDING:
         // or WebGL 1 extension OES_vertex_array_object GL_VERTEX_ARRAY_BINDING_OES
          case GL_COPY_READ_BUFFER_BINDING:
         // or GL_COPY_READ_BUFFER
          case GL_COPY_WRITE_BUFFER_BINDING:
         // or GL_COPY_WRITE_BUFFER
          case GL_PIXEL_PACK_BUFFER_BINDING:
         case GL_PIXEL_UNPACK_BUFFER_BINDING:
         case GL_READ_FRAMEBUFFER_BINDING:
         case GL_SAMPLER_BINDING:
         case GL_TEXTURE_BINDING_2D_ARRAY:
         case GL_TEXTURE_BINDING_3D:
         case GL_TRANSFORM_FEEDBACK_BINDING:
         case GL_TRANSFORM_FEEDBACK_BUFFER_BINDING:
         case GL_UNIFORM_BUFFER_BINDING:
         case GL_TEXTURE_BINDING_CUBE_MAP:
          {
            ret = 0;
            break;
          }

         default:
          {
            GL.recordError(GL_INVALID_ENUM);
            return;
          }
        }
      } else if (result instanceof Float32Array || result instanceof Uint32Array || result instanceof Int32Array || result instanceof Array) {
        for (var i = 0; i < result.length; ++i) {
          switch (type) {
           case EM_FUNC_SIG_PARAM_I:
            (growMemViews(), HEAP32)[(((p) + (i * 4)) >> 2)] = result[i];
            break;

           case EM_FUNC_SIG_PARAM_F:
            (growMemViews(), HEAPF32)[(((p) + (i * 4)) >> 2)] = result[i];
            break;

           case EM_FUNC_SIG_PARAM_B:
            (growMemViews(), HEAP8)[(p) + (i)] = result[i] ? 1 : 0;
            break;
          }
        }
        return;
      } else {
        try {
          ret = result.name | 0;
        } catch (e) {
          GL.recordError(GL_INVALID_ENUM);
          err(`GL_INVALID_ENUM in glGet${type}v: Unknown object returned from WebGL getParameter(${name_})! (error: ${e})`);
          return;
        }
      }
      break;

     default:
      GL.recordError(GL_INVALID_ENUM);
      err(`GL_INVALID_ENUM in glGet${type}v: Native code calling glGet${type}v(${name_}) and it returns ${result} of type ${typeof (result)}!`);
      return;
    }
  }
  switch (type) {
   case EM_FUNC_SIG_PARAM_J:
    writeI53ToI64(p, ret);
    break;

   case EM_FUNC_SIG_PARAM_I:
    (growMemViews(), HEAP32)[((p) >> 2)] = ret;
    break;

   case EM_FUNC_SIG_PARAM_F:
    (growMemViews(), HEAPF32)[((p) >> 2)] = ret;
    break;

   case EM_FUNC_SIG_PARAM_B:
    (growMemViews(), HEAP8)[p] = ret ? 1 : 0;
    break;
  }
};

var _emscripten_glGetBooleanv = (name_, p) => emscriptenWebGLGet(name_, p, EM_FUNC_SIG_PARAM_B);

var _emscripten_glGetBufferParameteri64v = (target, value, data) => {
  if (!data) {
    // GLES2 specification does not specify how to behave if data is a null pointer. Since calling this function does not make sense
    // if data == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  writeI53ToI64(data, GLctx.getBufferParameter(target, value));
};

var _emscripten_glGetBufferParameteriv = (target, value, data) => {
  if (!data) {
    // GLES2 specification does not specify how to behave if data is a null
    // pointer. Since calling this function does not make sense if data ==
    // null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAP32)[((data) >> 2)] = GLctx.getBufferParameter(target, value);
};

const GL_NO_ERROR = 0;

var _emscripten_glGetError = () => {
  var error = GLctx.getError() || GL.lastError;
  GL.lastError = GL_NO_ERROR;
  return error;
};

var _emscripten_glGetFloatv = (name_, p) => emscriptenWebGLGet(name_, p, EM_FUNC_SIG_PARAM_F);

var _emscripten_glGetFragDataLocation = (program, name) => GLctx.getFragDataLocation(GL.programs[program], UTF8ToString(name));

var _emscripten_glGetFramebufferAttachmentParameteriv = (target, attachment, pname, params) => {
  var result = GLctx.getFramebufferAttachmentParameter(target, attachment, pname);
  if (result instanceof WebGLRenderbuffer || result instanceof WebGLTexture) {
    result = result.name | 0;
  }
  (growMemViews(), HEAP32)[((params) >> 2)] = result;
};

var emscriptenWebGLGetIndexed = (target, index, data, type) => {
  if (!data) {
    // GLES2 specification does not specify how to behave if data is a null pointer. Since calling this function does not make sense
    // if data == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  var result = GLctx.getIndexedParameter(target, index);
  var ret;
  switch (typeof result) {
   case "boolean":
    ret = result ? 1 : 0;
    break;

   case "number":
    ret = result;
    break;

   case "object":
    if (result === null) {
      switch (target) {
       case GL_TRANSFORM_FEEDBACK_BUFFER_BINDING:
       case GL_UNIFORM_BUFFER_BINDING:
        ret = 0;
        break;

       default:
        {
          GL.recordError(GL_INVALID_ENUM);
          return;
        }
      }
    } else if (result instanceof WebGLBuffer) {
      ret = result.name | 0;
    } else {
      GL.recordError(GL_INVALID_ENUM);
      return;
    }
    break;

   default:
    GL.recordError(GL_INVALID_ENUM);
    return;
  }
  switch (type) {
   case EM_FUNC_SIG_PARAM_J:
    writeI53ToI64(data, ret);
    break;

   case EM_FUNC_SIG_PARAM_I:
    (growMemViews(), HEAP32)[((data) >> 2)] = ret;
    break;

   case EM_FUNC_SIG_PARAM_F:
    (growMemViews(), HEAPF32)[((data) >> 2)] = ret;
    break;

   case EM_FUNC_SIG_PARAM_B:
    (growMemViews(), HEAP8)[data] = ret ? 1 : 0;
    break;

   default:
    abort("internal emscriptenWebGLGetIndexed() error, bad type: " + type);
  }
};

var _emscripten_glGetInteger64i_v = (target, index, data) => emscriptenWebGLGetIndexed(target, index, data, EM_FUNC_SIG_PARAM_J);

var _emscripten_glGetInteger64v = (name_, p) => {
  emscriptenWebGLGet(name_, p, EM_FUNC_SIG_PARAM_J);
};

var _emscripten_glGetIntegeri_v = (target, index, data) => emscriptenWebGLGetIndexed(target, index, data, EM_FUNC_SIG_PARAM_I);

var _emscripten_glGetIntegerv = (name_, p) => emscriptenWebGLGet(name_, p, EM_FUNC_SIG_PARAM_I);

var _emscripten_glGetInternalformativ = (target, internalformat, pname, bufSize, params) => {
  if (bufSize < 0) {
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  if (!params) {
    // GLES3 specification does not specify how to behave if values is a null pointer. Since calling this function does not make sense
    // if values == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  var ret = GLctx.getInternalformatParameter(target, internalformat, pname);
  if (ret === null) return;
  for (var i = 0; i < ret.length && i < bufSize; ++i) {
    (growMemViews(), HEAP32)[(((params) + (i * 4)) >> 2)] = ret[i];
  }
};

var _emscripten_glGetProgramInfoLog = (program, maxLength, length, infoLog) => {
  var log = GLctx.getProgramInfoLog(GL.programs[program]);
  if (log === null) log = "(unknown error)";
  var numBytesWrittenExclNull = (maxLength > 0 && infoLog) ? stringToUTF8(log, infoLog, maxLength) : 0;
  if (length) (growMemViews(), HEAP32)[((length) >> 2)] = numBytesWrittenExclNull;
};

const GL_ACTIVE_ATTRIBUTES = 35721;

const GL_ACTIVE_ATTRIBUTE_MAX_LENGTH = 35722;

const GL_ACTIVE_UNIFORMS = 35718;

const GL_ACTIVE_UNIFORM_BLOCKS = 35382;

const GL_ACTIVE_UNIFORM_BLOCK_MAX_NAME_LENGTH = 35381;

const GL_ACTIVE_UNIFORM_MAX_LENGTH = 35719;

const GL_INFO_LOG_LENGTH = 35716;

var _emscripten_glGetProgramiv = (program, pname, p) => {
  if (!p) {
    // GLES2 specification does not specify how to behave if p is a null
    // pointer. Since calling this function does not make sense if p == null,
    // issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  if (program >= GL.counter) {
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  program = GL.programs[program];
  if (pname == GL_INFO_LOG_LENGTH) {
    var log = GLctx.getProgramInfoLog(program);
    if (log === null) log = "(unknown error)";
    (growMemViews(), HEAP32)[((p) >> 2)] = log.length + 1;
  } else if (pname == GL_ACTIVE_UNIFORM_MAX_LENGTH) {
    if (!program.maxUniformLength) {
      var numActiveUniforms = GLctx.getProgramParameter(program, GL_ACTIVE_UNIFORMS);
      for (var i = 0; i < numActiveUniforms; ++i) {
        program.maxUniformLength = Math.max(program.maxUniformLength, GLctx.getActiveUniform(program, i).name.length + 1);
      }
    }
    (growMemViews(), HEAP32)[((p) >> 2)] = program.maxUniformLength;
  } else if (pname == GL_ACTIVE_ATTRIBUTE_MAX_LENGTH) {
    if (!program.maxAttributeLength) {
      var numActiveAttributes = GLctx.getProgramParameter(program, GL_ACTIVE_ATTRIBUTES);
      for (var i = 0; i < numActiveAttributes; ++i) {
        program.maxAttributeLength = Math.max(program.maxAttributeLength, GLctx.getActiveAttrib(program, i).name.length + 1);
      }
    }
    (growMemViews(), HEAP32)[((p) >> 2)] = program.maxAttributeLength;
  } else if (pname == GL_ACTIVE_UNIFORM_BLOCK_MAX_NAME_LENGTH) {
    if (!program.maxUniformBlockNameLength) {
      var numActiveUniformBlocks = GLctx.getProgramParameter(program, GL_ACTIVE_UNIFORM_BLOCKS);
      for (var i = 0; i < numActiveUniformBlocks; ++i) {
        program.maxUniformBlockNameLength = Math.max(program.maxUniformBlockNameLength, GLctx.getActiveUniformBlockName(program, i).length + 1);
      }
    }
    (growMemViews(), HEAP32)[((p) >> 2)] = program.maxUniformBlockNameLength;
  } else {
    (growMemViews(), HEAP32)[((p) >> 2)] = GLctx.getProgramParameter(program, pname);
  }
};

var _emscripten_glGetQueryObjectuiv = (id, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if p == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  var query = GL.queries[id];
  var param = GLctx.getQueryParameter(query, pname);
  var ret;
  if (typeof param === "boolean") {
    ret = param ? 1 : 0;
  } else {
    ret = param;
  }
  (growMemViews(), HEAP32)[((params) >> 2)] = ret;
};

var _emscripten_glGetQueryiv = (target, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if p == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAP32)[((params) >> 2)] = GLctx.getQuery(target, pname);
};

var _emscripten_glGetRenderbufferParameteriv = (target, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if params == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAP32)[((params) >> 2)] = GLctx.getRenderbufferParameter(target, pname);
};

var _emscripten_glGetSamplerParameterfv = (sampler, pname, params) => {
  if (!params) {
    // GLES3 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if p == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAPF32)[((params) >> 2)] = GLctx.getSamplerParameter(GL.samplers[sampler], pname);
};

var _emscripten_glGetSamplerParameteriv = (sampler, pname, params) => {
  if (!params) {
    // GLES3 specification does not specify how to behave if params is a null pointer. Since calling this function does not make sense
    // if p == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAP32)[((params) >> 2)] = GLctx.getSamplerParameter(GL.samplers[sampler], pname);
};

var _emscripten_glGetShaderInfoLog = (shader, maxLength, length, infoLog) => {
  var log = GLctx.getShaderInfoLog(GL.shaders[shader]);
  if (log === null) log = "(unknown error)";
  var numBytesWrittenExclNull = (maxLength > 0 && infoLog) ? stringToUTF8(log, infoLog, maxLength) : 0;
  if (length) (growMemViews(), HEAP32)[((length) >> 2)] = numBytesWrittenExclNull;
};

var _emscripten_glGetShaderPrecisionFormat = (shaderType, precisionType, range, precision) => {
  var result = GLctx.getShaderPrecisionFormat(shaderType, precisionType);
  (growMemViews(), HEAP32)[((range) >> 2)] = result.rangeMin;
  (growMemViews(), HEAP32)[(((range) + (4)) >> 2)] = result.rangeMax;
  (growMemViews(), HEAP32)[((precision) >> 2)] = result.precision;
};

var _emscripten_glGetShaderSource = (shader, bufSize, length, source) => {
  var result = GLctx.getShaderSource(GL.shaders[shader]);
  if (!result) return;
  // If an error occurs, nothing will be written to length or source.
  var numBytesWrittenExclNull = (bufSize > 0 && source) ? stringToUTF8(result, source, bufSize) : 0;
  if (length) (growMemViews(), HEAP32)[((length) >> 2)] = numBytesWrittenExclNull;
};

const GL_SHADER_SOURCE_LENGTH = 35720;

var _emscripten_glGetShaderiv = (shader, pname, p) => {
  if (!p) {
    // GLES2 specification does not specify how to behave if p is a null
    // pointer. Since calling this function does not make sense if p == null,
    // issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  if (pname == GL_INFO_LOG_LENGTH) {
    var log = GLctx.getShaderInfoLog(GL.shaders[shader]);
    if (log === null) log = "(unknown error)";
    // The GLES2 specification says that if the shader has an empty info log,
    // a value of 0 is returned. Otherwise the log has a null char appended.
    // (An empty string is falsey, so we can just check that instead of
    // looking at log.length.)
    var logLength = log ? log.length + 1 : 0;
    (growMemViews(), HEAP32)[((p) >> 2)] = logLength;
  } else if (pname == GL_SHADER_SOURCE_LENGTH) {
    var source = GLctx.getShaderSource(GL.shaders[shader]);
    // source may be a null, or the empty string, both of which are falsey
    // values that we report a 0 length for.
    var sourceLength = source ? source.length + 1 : 0;
    (growMemViews(), HEAP32)[((p) >> 2)] = sourceLength;
  } else {
    (growMemViews(), HEAP32)[((p) >> 2)] = GLctx.getShaderParameter(GL.shaders[shader], pname);
  }
};

const GL_EXTENSIONS = 7939;

const GL_RENDERER = 7937;

const GL_SHADING_LANGUAGE_VERSION = 35724;

const GL_UNMASKED_RENDERER_WEBGL = 37446;

const GL_UNMASKED_VENDOR_WEBGL = 37445;

const GL_VENDOR = 7936;

const GL_VERSION = 7938;

var stringToNewUTF8 = str => {
  var size = lengthBytesUTF8(str) + 1;
  var ret = _malloc(size);
  if (ret) stringToUTF8(str, ret, size);
  return ret;
};

var _emscripten_glGetString = name_ => {
  var ret = GL.stringCache[name_];
  if (!ret) {
    switch (name_) {
     case GL_EXTENSIONS:
      ret = stringToNewUTF8(webglGetExtensions().join(" "));
      break;

     case GL_VENDOR:
     case GL_RENDERER:
     case GL_UNMASKED_VENDOR_WEBGL:
     case GL_UNMASKED_RENDERER_WEBGL:
      var s = GLctx.getParameter(name_);
      if (!s) {
        GL.recordError(GL_INVALID_ENUM);
      }
      ret = s ? stringToNewUTF8(s) : 0;
      break;

     case GL_VERSION:
      var webGLVersion = GLctx.getParameter(GL_VERSION);
      // return GLES version string corresponding to the version of the WebGL context
      var glVersion = `OpenGL ES 2.0 (${webGLVersion})`;
      if (GL.currentContext.version >= 2) glVersion = `OpenGL ES 3.0 (${webGLVersion})`;
      ret = stringToNewUTF8(glVersion);
      break;

     case GL_SHADING_LANGUAGE_VERSION:
      var glslVersion = GLctx.getParameter(GL_SHADING_LANGUAGE_VERSION);
      // extract the version number 'N.M' from the string 'WebGL GLSL ES N.M ...'
      var ver_re = /^WebGL GLSL ES ([0-9]\.[0-9][0-9]?)(?:$| .*)/;
      var ver_num = glslVersion.match(ver_re);
      if (ver_num !== null) {
        if (ver_num[1].length == 3) ver_num[1] = ver_num[1] + "0";
        // ensure minor version has 2 digits
        glslVersion = `OpenGL ES GLSL ES ${ver_num[1]} (${glslVersion})`;
      }
      ret = stringToNewUTF8(glslVersion);
      break;

     default:
      GL.recordError(GL_INVALID_ENUM);
    }
    GL.stringCache[name_] = ret;
  }
  return ret;
};

var _emscripten_glGetStringi = (name, index) => {
  if (GL.currentContext.version < 2) {
    GL.recordError(GL_INVALID_OPERATION);
    // Calling GLES3/WebGL2 function with a GLES2/WebGL1 context
    return 0;
  }
  var stringiCache = GL.stringiCache[name];
  if (stringiCache) {
    if (index < 0 || index >= stringiCache.length) {
      GL.recordError(GL_INVALID_VALUE);
      return 0;
    }
    return stringiCache[index];
  }
  switch (name) {
   case GL_EXTENSIONS:
    var exts = webglGetExtensions().map(stringToNewUTF8);
    stringiCache = GL.stringiCache[name] = exts;
    if (index < 0 || index >= stringiCache.length) {
      GL.recordError(GL_INVALID_VALUE);
      return 0;
    }
    return stringiCache[index];

   default:
    GL.recordError(GL_INVALID_ENUM);
    return 0;
  }
};

var _emscripten_glGetSynciv = (sync, pname, bufSize, length, values) => {
  if (bufSize < 0) {
    // GLES3 specification does not specify how to behave if bufSize < 0, however in the spec wording for glGetInternalformativ, it does say that GL_INVALID_VALUE should be raised,
    // so raise GL_INVALID_VALUE here as well.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  if (!values) {
    // GLES3 specification does not specify how to behave if values is a null pointer. Since calling this function does not make sense
    // if values == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  var ret = GLctx.getSyncParameter(GL.syncs[sync], pname);
  if (ret !== null) {
    (growMemViews(), HEAP32)[((values) >> 2)] = ret;
    if (length) (growMemViews(), HEAP32)[((length) >> 2)] = 1;
  }
};

var _emscripten_glGetTexParameterfv = (target, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null
    // pointer. Since calling this function does not make sense if p == null,
    // issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAPF32)[((params) >> 2)] = GLctx.getTexParameter(target, pname);
};

var _emscripten_glGetTexParameteriv = (target, pname, params) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null
    // pointer. Since calling this function does not make sense if p == null,
    // issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAP32)[((params) >> 2)] = GLctx.getTexParameter(target, pname);
};

var _emscripten_glGetTransformFeedbackVarying = (program, index, bufSize, length, size, type, name) => {
  program = GL.programs[program];
  var info = GLctx.getTransformFeedbackVarying(program, index);
  if (!info) return;
  // If an error occurred, the return parameters length, size, type and name will be unmodified.
  if (name && bufSize > 0) {
    var numBytesWrittenExclNull = stringToUTF8(info.name, name, bufSize);
    if (length) (growMemViews(), HEAP32)[((length) >> 2)] = numBytesWrittenExclNull;
  } else {
    if (length) (growMemViews(), HEAP32)[((length) >> 2)] = 0;
  }
  if (size) (growMemViews(), HEAP32)[((size) >> 2)] = info.size;
  if (type) (growMemViews(), HEAP32)[((type) >> 2)] = info.type;
};

var _emscripten_glGetUniformBlockIndex = (program, uniformBlockName) => GLctx.getUniformBlockIndex(GL.programs[program], UTF8ToString(uniformBlockName));

var _emscripten_glGetUniformIndices = (program, uniformCount, uniformNames, uniformIndices) => {
  if (!uniformIndices) {
    // GLES2 specification does not specify how to behave if uniformIndices is a null pointer. Since calling this function does not make sense
    // if uniformIndices == null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  if (uniformCount > 0 && (uniformNames == 0 || uniformIndices == 0)) {
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  program = GL.programs[program];
  var names = [];
  for (var i = 0; i < uniformCount; i++) names.push(UTF8ToString((growMemViews(), 
  HEAPU32)[(((uniformNames) + (i * 4)) >> 2)]));
  var result = GLctx.getUniformIndices(program, names);
  if (!result) return;
  // GL spec: If an error is generated, nothing is written out to uniformIndices.
  var len = result.length;
  for (var i = 0; i < len; i++) {
    (growMemViews(), HEAP32)[(((uniformIndices) + (i * 4)) >> 2)] = result[i];
  }
};

/** @suppress {checkTypes} */ var jstoi_q = str => parseInt(str);

/** @noinline */ var webglGetLeftBracePos = name => name.slice(-1) == "]" && name.lastIndexOf("[");

var webglPrepareUniformLocationsBeforeFirstUse = program => {
  var uniformLocsById = program.uniformLocsById, // Maps GLuint -> WebGLUniformLocation
  uniformSizeAndIdsByName = program.uniformSizeAndIdsByName, // Maps name -> [uniform array length, GLuint]
  i, j;
  // On the first time invocation of glGetUniformLocation on this shader program:
  // initialize cache data structures and discover which uniforms are arrays.
  if (!uniformLocsById) {
    // maps GLint integer locations to WebGLUniformLocations
    program.uniformLocsById = uniformLocsById = {};
    // maps integer locations back to uniform name strings, so that we can lazily fetch uniform array locations
    program.uniformArrayNamesById = {};
    var numActiveUniforms = GLctx.getProgramParameter(program, GL_ACTIVE_UNIFORMS);
    for (i = 0; i < numActiveUniforms; ++i) {
      var u = GLctx.getActiveUniform(program, i);
      var nm = u.name;
      var sz = u.size;
      var lb = webglGetLeftBracePos(nm);
      var arrayName = lb > 0 ? nm.slice(0, lb) : nm;
      // Assign a new location.
      var id = program.uniformIdCounter;
      program.uniformIdCounter += sz;
      // Eagerly get the location of the uniformArray[0] base element.
      // The remaining indices >0 will be left for lazy evaluation to
      // improve performance. Those may never be needed to fetch, if the
      // application fills arrays always in full starting from the first
      // element of the array.
      uniformSizeAndIdsByName[arrayName] = [ sz, id ];
      // Store placeholder integers in place that highlight that these
      // >0 index locations are array indices pending population.
      for (j = 0; j < sz; ++j) {
        uniformLocsById[id] = j;
        program.uniformArrayNamesById[id++] = arrayName;
      }
    }
  }
};

var _emscripten_glGetUniformLocation = (program, name) => {
  name = UTF8ToString(name);
  if (program = GL.programs[program]) {
    webglPrepareUniformLocationsBeforeFirstUse(program);
    var uniformLocsById = program.uniformLocsById;
    // Maps GLuint -> WebGLUniformLocation
    var arrayIndex = 0;
    var uniformBaseName = name;
    // Invariant: when populating integer IDs for uniform locations, we must
    // maintain the precondition that arrays reside in contiguous addresses,
    // i.e. for a 'vec4 colors[10];', colors[4] must be at location
    // colors[0]+4.  However, user might call glGetUniformLocation(program,
    // "colors") for an array, so we cannot discover based on the user input
    // arguments whether the uniform we are dealing with is an array. The only
    // way to discover which uniforms are arrays is to enumerate over all the
    // active uniforms in the program.
    var leftBrace = webglGetLeftBracePos(name);
    // If user passed an array accessor "[index]", parse the array index off the accessor.
    if (leftBrace > 0) {
      arrayIndex = jstoi_q(name.slice(leftBrace + 1)) >>> 0;
      // "index]", coerce parseInt(']') with >>>0 to treat "foo[]" as "foo[0]" and foo[-1] as unsigned out-of-bounds.
      uniformBaseName = name.slice(0, leftBrace);
    }
    // Have we cached the location of this uniform before?
    // A pair [array length, GLint of the uniform location]
    var sizeAndId = program.uniformSizeAndIdsByName[uniformBaseName];
    // If a uniform with this name exists, and if its index is within the
    // array limits (if it's even an array), query the WebGLlocation, or
    // return an existing cached location.
    if (sizeAndId && arrayIndex < sizeAndId[0]) {
      arrayIndex += sizeAndId[1];
      // Add the base location of the uniform to the array index offset.
      if ((uniformLocsById[arrayIndex] = uniformLocsById[arrayIndex] || GLctx.getUniformLocation(program, name))) {
        return arrayIndex;
      }
    }
  } else {
    // N.b. we are currently unable to distinguish between GL program IDs that
    // never existed vs GL program IDs that have been deleted, so report
    // GL_INVALID_VALUE in both cases.
    GL.recordError(GL_INVALID_VALUE);
  }
  return -1;
};

var webglGetProgramUniformLocation = (program, location) => {
  if (program) {
    var webglLoc = program.uniformLocsById[location];
    // program.uniformLocsById[location] stores either an integer, or a
    // WebGLUniformLocation.
    // If an integer, we have not yet bound the location, so do it now. The
    // integer value specifies the array index we should bind to.
    if (typeof webglLoc === "number") {
      program.uniformLocsById[location] = webglLoc = GLctx.getUniformLocation(program, program.uniformArrayNamesById[location] + (webglLoc > 0 ? `[${webglLoc}]` : ""));
    }
    // Else an already cached WebGLUniformLocation, return it.
    // In GLES, calling glUniform*() with a location that is neither -1 nor a
    // valid uniform location of the program generates GL_INVALID_OPERATION.
    // WebGL API would silently ignore null/undefined locations (those would
    // be the same scenario as -1 in native GLES), so we must manually raise
    // the error here. 
    // However, we cannot enable this when -sGL_EXPLICIT_UNIFORM_LOCATION is used,
    // since explicit locations of a uniform that the linker deemed inactive must
    // be silently ignored, and the locations taken up by inactive uniforms are
    // currently not being tracked.
    if (!webglLoc && location != -1) GL.recordError(GL_INVALID_OPERATION);
    return webglLoc;
  } else {
    GL.recordError(GL_INVALID_OPERATION);
  }
};

/** @suppress{checkTypes} */ var emscriptenWebGLGetUniform = (program, location, params, type) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null
    // pointer. Since calling this function does not make sense if params ==
    // null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  program = GL.programs[program];
  webglPrepareUniformLocationsBeforeFirstUse(program);
  var data = GLctx.getUniform(program, webglGetProgramUniformLocation(program, location));
  if (typeof data === "number" || typeof data === "boolean") {
    switch (type) {
     case EM_FUNC_SIG_PARAM_I:
      (growMemViews(), HEAP32)[((params) >> 2)] = data;
      break;

     case EM_FUNC_SIG_PARAM_F:
      (growMemViews(), HEAPF32)[((params) >> 2)] = data;
      break;
    }
  } else {
    for (var i = 0; i < data.length; i++) {
      switch (type) {
       case EM_FUNC_SIG_PARAM_I:
        (growMemViews(), HEAP32)[(((params) + (i * 4)) >> 2)] = data[i];
        break;

       case EM_FUNC_SIG_PARAM_F:
        (growMemViews(), HEAPF32)[(((params) + (i * 4)) >> 2)] = data[i];
        break;
      }
    }
  }
};

var _emscripten_glGetUniformfv = (program, location, params) => {
  emscriptenWebGLGetUniform(program, location, params, EM_FUNC_SIG_PARAM_F);
};

var _emscripten_glGetUniformiv = (program, location, params) => {
  emscriptenWebGLGetUniform(program, location, params, EM_FUNC_SIG_PARAM_I);
};

var _emscripten_glGetUniformuiv = (program, location, params) => emscriptenWebGLGetUniform(program, location, params, EM_FUNC_SIG_PARAM_I);

const EM_FUNC_SIG_PARAM_F2I = 5;

const GL_VERTEX_ATTRIB_ARRAY_BUFFER_BINDING = 34975;

/** @suppress{checkTypes} */ var emscriptenWebGLGetVertexAttrib = (index, pname, params, type) => {
  if (!params) {
    // GLES2 specification does not specify how to behave if params is a null
    // pointer. Since calling this function does not make sense if params ==
    // null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  var data = GLctx.getVertexAttrib(index, pname);
  if (pname == GL_VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) {
    (growMemViews(), HEAP32)[((params) >> 2)] = data && data["name"];
  } else if (typeof data === "number" || typeof data === "boolean") {
    switch (type) {
     case EM_FUNC_SIG_PARAM_I:
      (growMemViews(), HEAP32)[((params) >> 2)] = data;
      break;

     case EM_FUNC_SIG_PARAM_F:
      (growMemViews(), HEAPF32)[((params) >> 2)] = data;
      break;

     case EM_FUNC_SIG_PARAM_F2I:
      (growMemViews(), HEAP32)[((params) >> 2)] = Math.fround(data);
      break;
    }
  } else {
    for (var i = 0; i < data.length; i++) {
      switch (type) {
       case EM_FUNC_SIG_PARAM_I:
        (growMemViews(), HEAP32)[(((params) + (i * 4)) >> 2)] = data[i];
        break;

       case EM_FUNC_SIG_PARAM_F:
        (growMemViews(), HEAPF32)[(((params) + (i * 4)) >> 2)] = data[i];
        break;

       case EM_FUNC_SIG_PARAM_F2I:
        (growMemViews(), HEAP32)[(((params) + (i * 4)) >> 2)] = Math.fround(data[i]);
        break;
      }
    }
  }
};

var _emscripten_glGetVertexAttribIiv = (index, pname, params) => {
  // N.B. This function may only be called if the vertex attribute was specified using the function glVertexAttribI4iv(),
  // otherwise the results are undefined. (GLES3 spec 6.1.12)
  emscriptenWebGLGetVertexAttrib(index, pname, params, EM_FUNC_SIG_PARAM_I);
};

var _emscripten_glGetVertexAttribPointerv = (index, pname, pointer) => {
  if (!pointer) {
    // GLES2 specification does not specify how to behave if pointer is a null
    // pointer. Since calling this function does not make sense if pointer ==
    // null, issue a GL error to notify user about it.
    GL.recordError(GL_INVALID_VALUE);
    return;
  }
  (growMemViews(), HEAP32)[((pointer) >> 2)] = GLctx.getVertexAttribOffset(index, pname);
};

var _emscripten_glGetVertexAttribfv = (index, pname, params) => {
  // N.B. This function may only be called if the vertex attribute was
  // specified using the function glVertexAttrib*f(), otherwise the results
  // are undefined. (GLES3 spec 6.1.12)
  emscriptenWebGLGetVertexAttrib(index, pname, params, EM_FUNC_SIG_PARAM_F);
};

var _emscripten_glGetVertexAttribiv = (index, pname, params) => {
  // N.B. This function may only be called if the vertex attribute was
  // specified using the function glVertexAttrib*f(), otherwise the results
  // are undefined. (GLES3 spec 6.1.12)
  emscriptenWebGLGetVertexAttrib(index, pname, params, EM_FUNC_SIG_PARAM_F2I);
};

var _emscripten_glHint = (x0, x1) => GLctx.hint(x0, x1);

var _emscripten_glInvalidateFramebuffer = (target, numAttachments, attachments) => {
  var list = tempFixedLengthArray[numAttachments];
  for (var i = 0; i < numAttachments; i++) {
    list[i] = (growMemViews(), HEAP32)[(((attachments) + (i * 4)) >> 2)];
  }
  GLctx.invalidateFramebuffer(target, list);
};

var _emscripten_glInvalidateSubFramebuffer = (target, numAttachments, attachments, x, y, width, height) => {
  var list = tempFixedLengthArray[numAttachments];
  for (var i = 0; i < numAttachments; i++) {
    list[i] = (growMemViews(), HEAP32)[(((attachments) + (i * 4)) >> 2)];
  }
  GLctx.invalidateSubFramebuffer(target, list, x, y, width, height);
};

var _emscripten_glIsBuffer = buffer => {
  var b = GL.buffers[buffer];
  if (!b) return 0;
  return GLctx.isBuffer(b);
};

var _emscripten_glIsEnabled = x0 => GLctx.isEnabled(x0);

var _emscripten_glIsFramebuffer = framebuffer => {
  var fb = GL.framebuffers[framebuffer];
  if (!fb) return 0;
  return GLctx.isFramebuffer(fb);
};

var _emscripten_glIsProgram = program => {
  program = GL.programs[program];
  if (!program) return 0;
  return GLctx.isProgram(program);
};

var _emscripten_glIsQuery = id => {
  var query = GL.queries[id];
  if (!query) return 0;
  return GLctx.isQuery(query);
};

var _emscripten_glIsRenderbuffer = renderbuffer => {
  var rb = GL.renderbuffers[renderbuffer];
  if (!rb) return 0;
  return GLctx.isRenderbuffer(rb);
};

var _emscripten_glIsSampler = id => {
  var sampler = GL.samplers[id];
  if (!sampler) return 0;
  return GLctx.isSampler(sampler);
};

var _emscripten_glIsShader = shader => {
  var s = GL.shaders[shader];
  if (!s) return 0;
  return GLctx.isShader(s);
};

var _emscripten_glIsSync = sync => GLctx.isSync(GL.syncs[sync]);

var _emscripten_glIsTexture = id => {
  var texture = GL.textures[id];
  if (!texture) return 0;
  return GLctx.isTexture(texture);
};

var _emscripten_glIsTransformFeedback = id => GLctx.isTransformFeedback(GL.transformFeedbacks[id]);

var _emscripten_glIsVertexArray = array => {
  var vao = GL.vaos[array];
  if (!vao) return 0;
  return GLctx.isVertexArray(vao);
};

var _emscripten_glLineWidth = x0 => GLctx.lineWidth(x0);

var _emscripten_glLinkProgram = program => {
  program = GL.programs[program];
  GLctx.linkProgram(program);
  // Invalidate earlier computed uniform->ID mappings, those have now become stale
  program.uniformLocsById = 0;
  // Mark as null-like so that glGetUniformLocation() knows to populate this again.
  program.uniformSizeAndIdsByName = {};
};

var _emscripten_glPauseTransformFeedback = () => GLctx.pauseTransformFeedback();

const GL_PACK_ROW_LENGTH = 3330;

const GL_UNPACK_ALIGNMENT = 3317;

const GL_UNPACK_ROW_LENGTH = 3314;

var _emscripten_glPixelStorei = (pname, param) => {
  if (pname == GL_UNPACK_ALIGNMENT) {
    GL.unpackAlignment = param;
  } else if (pname == GL_UNPACK_ROW_LENGTH) {
    GL.unpackRowLength = param;
  } else if (pname == GL_PACK_ROW_LENGTH) {
    GL.packRowLength = param;
  }
  GLctx.pixelStorei(pname, param);
};

var _emscripten_glPolygonOffset = (x0, x1) => GLctx.polygonOffset(x0, x1);

var _emscripten_glReadBuffer = x0 => GLctx.readBuffer(x0);

const GL_DEPTH_COMPONENT = 6402;

var colorChannelsInGlTextureFormat = format => {
  // Micro-optimizations for size: map format to size by subtracting smallest
  // enum value (0x1902) from all values first.  Also omit the most common
  // size value (1) from the list, which is assumed by formats not on the
  // list.
  var colorChannels = {
    // [GL_DEPTH_COMPONENT - GL_DEPTH_COMPONENT]: 1,
    // [GL_ALPHA - GL_DEPTH_COMPONENT]: 1,
    5: 3,
    6: 4,
    // [GL_LUMINANCE - GL_DEPTH_COMPONENT]: 1,
    8: 2,
    29502: 3,
    29504: 4,
    // [GL_RED - GL_DEPTH_COMPONENT]: 1,
    26917: 2,
    26918: 2,
    // [GL_RED_INTEGER - GL_DEPTH_COMPONENT]: 1,
    29846: 3,
    29847: 4
  };
  return colorChannels[format - GL_DEPTH_COMPONENT] || 1;
};

var computeUnpackAlignedImageSize = (width, height, sizePerPixel) => {
  function roundedToNextMultipleOf(x, y) {
    return (x + y - 1) & -y;
  }
  var plainRowSize = (GL.unpackRowLength || width) * sizePerPixel;
  var alignedRowSize = roundedToNextMultipleOf(plainRowSize, GL.unpackAlignment);
  return height * alignedRowSize;
};

const GL_BYTE = 5120;

const GL_FLOAT = 5126;

const GL_INT = 5124;

const GL_SHORT = 5122;

const GL_UNSIGNED_BYTE = 5121;

const GL_UNSIGNED_INT = 5125;

const GL_UNSIGNED_INT_10F_11F_11F_REV = 35899;

const GL_UNSIGNED_INT_24_8 = 34042;

const GL_UNSIGNED_INT_2_10_10_10_REV = 33640;

const GL_UNSIGNED_INT_5_9_9_9_REV = 35902;

var heapObjectForWebGLType = type => {
  // Micro-optimization for size: Subtract lowest GL enum number (0x1400/* GL_BYTE */) from type to compare
  // smaller values for the heap, for shorter generated code size.
  // Also the type HEAPU16 is not tested for explicitly, but any unrecognized type will return out HEAPU16.
  // (since most types are HEAPU16)
  type -= GL_BYTE;
  if (type == GL_BYTE - GL_BYTE) return growMemViews(), HEAP8;
  if (type == GL_UNSIGNED_BYTE - GL_BYTE) return growMemViews(), HEAPU8;
  if (type == GL_SHORT - GL_BYTE) return growMemViews(), HEAP16;
  if (type == GL_INT - GL_BYTE) return growMemViews(), HEAP32;
  if (type == GL_FLOAT - GL_BYTE) return growMemViews(), HEAPF32;
  if (type == GL_UNSIGNED_INT - GL_BYTE || type == GL_UNSIGNED_INT_24_8 - GL_BYTE || type == GL_UNSIGNED_INT_2_10_10_10_REV - GL_BYTE || type == GL_UNSIGNED_INT_10F_11F_11F_REV - GL_BYTE || type == GL_UNSIGNED_INT_5_9_9_9_REV - GL_BYTE) return growMemViews(), 
  HEAPU32;
  return growMemViews(), HEAPU16;
};

var toTypedArrayIndex = (pointer, heap) => pointer >>> (31 - Math.clz32(heap.BYTES_PER_ELEMENT));

var emscriptenWebGLGetTexPixelData = (type, format, width, height, pixels) => {
  var heap = heapObjectForWebGLType(type);
  var sizePerPixel = colorChannelsInGlTextureFormat(format) * heap.BYTES_PER_ELEMENT;
  var bytes = computeUnpackAlignedImageSize(width, height, sizePerPixel);
  return heap.subarray(toTypedArrayIndex(pixels, heap), toTypedArrayIndex(pixels + bytes, heap));
};

var _emscripten_glReadPixels = (x, y, width, height, format, type, pixels) => {
  if (GL.currentContext.version >= 2) {
    if (GLctx.currentPixelPackBufferBinding) {
      GLctx.readPixels(x, y, width, height, format, type, pixels);
      return;
    }
    var heap = heapObjectForWebGLType(type);
    var target = toTypedArrayIndex(pixels, heap);
    GLctx.readPixels(x, y, width, height, format, type, heap, target);
    return;
  }
  var stride = Math.max(width, GL.packRowLength);
  var pixelData = emscriptenWebGLGetTexPixelData(type, format, stride, height, pixels);
  if (!pixelData) {
    GL.recordError(GL_INVALID_ENUM);
    return;
  }
  GLctx.readPixels(x, y, width, height, format, type, pixelData);
};

var _emscripten_glReleaseShaderCompiler = () => {};

var _emscripten_glRenderbufferStorage = (x0, x1, x2, x3) => GLctx.renderbufferStorage(x0, x1, x2, x3);

var _emscripten_glRenderbufferStorageMultisample = (x0, x1, x2, x3, x4) => GLctx.renderbufferStorageMultisample(x0, x1, x2, x3, x4);

var _emscripten_glResumeTransformFeedback = () => GLctx.resumeTransformFeedback();

var _emscripten_glSampleCoverage = (value, invert) => {
  GLctx.sampleCoverage(value, !!invert);
};

var _emscripten_glSamplerParameterf = (sampler, pname, param) => {
  GLctx.samplerParameterf(GL.samplers[sampler], pname, param);
};

var _emscripten_glSamplerParameterfv = (sampler, pname, params) => {
  var param = (growMemViews(), HEAPF32)[((params) >> 2)];
  GLctx.samplerParameterf(GL.samplers[sampler], pname, param);
};

var _emscripten_glSamplerParameteri = (sampler, pname, param) => {
  GLctx.samplerParameteri(GL.samplers[sampler], pname, param);
};

var _emscripten_glSamplerParameteriv = (sampler, pname, params) => {
  var param = (growMemViews(), HEAP32)[((params) >> 2)];
  GLctx.samplerParameteri(GL.samplers[sampler], pname, param);
};

var _emscripten_glScissor = (x0, x1, x2, x3) => GLctx.scissor(x0, x1, x2, x3);

var _emscripten_glShaderBinary = (count, shaders, binaryformat, binary, length) => {
  GL.recordError(GL_INVALID_ENUM);
};

var _emscripten_glShaderSource = (shader, count, string, length) => {
  var source = GL.getSource(shader, count, string, length);
  GLctx.shaderSource(GL.shaders[shader], source);
};

var _emscripten_glStencilFunc = (x0, x1, x2) => GLctx.stencilFunc(x0, x1, x2);

var _emscripten_glStencilFuncSeparate = (x0, x1, x2, x3) => GLctx.stencilFuncSeparate(x0, x1, x2, x3);

var _emscripten_glStencilMask = x0 => GLctx.stencilMask(x0);

var _emscripten_glStencilMaskSeparate = (x0, x1) => GLctx.stencilMaskSeparate(x0, x1);

var _emscripten_glStencilOp = (x0, x1, x2) => GLctx.stencilOp(x0, x1, x2);

var _emscripten_glStencilOpSeparate = (x0, x1, x2, x3) => GLctx.stencilOpSeparate(x0, x1, x2, x3);

var _emscripten_glTexImage2D = (target, level, internalFormat, width, height, border, format, type, pixels) => {
  if (GL.currentContext.version >= 2) {
    if (GLctx.currentPixelUnpackBufferBinding) {
      GLctx.texImage2D(target, level, internalFormat, width, height, border, format, type, pixels);
      return;
    }
    if (pixels) {
      var heap = heapObjectForWebGLType(type);
      var index = toTypedArrayIndex(pixels, heap);
      GLctx.texImage2D(target, level, internalFormat, width, height, border, format, type, heap, index);
      return;
    }
  }
  var pixelData = pixels ? emscriptenWebGLGetTexPixelData(type, format, width, height, pixels) : null;
  GLctx.texImage2D(target, level, internalFormat, width, height, border, format, type, pixelData);
};

var _emscripten_glTexImage3D = (target, level, internalFormat, width, height, depth, border, format, type, pixels) => {
  if (GLctx.currentPixelUnpackBufferBinding) {
    GLctx.texImage3D(target, level, internalFormat, width, height, depth, border, format, type, pixels);
  } else if (pixels) {
    var heap = heapObjectForWebGLType(type);
    GLctx.texImage3D(target, level, internalFormat, width, height, depth, border, format, type, heap, toTypedArrayIndex(pixels, heap));
  } else {
    GLctx.texImage3D(target, level, internalFormat, width, height, depth, border, format, type, null);
  }
};

var _emscripten_glTexParameterf = (x0, x1, x2) => GLctx.texParameterf(x0, x1, x2);

var _emscripten_glTexParameterfv = (target, pname, params) => {
  var param = (growMemViews(), HEAPF32)[((params) >> 2)];
  GLctx.texParameterf(target, pname, param);
};

var _emscripten_glTexParameteri = (x0, x1, x2) => GLctx.texParameteri(x0, x1, x2);

var _emscripten_glTexParameteriv = (target, pname, params) => {
  var param = (growMemViews(), HEAP32)[((params) >> 2)];
  GLctx.texParameteri(target, pname, param);
};

var _emscripten_glTexStorage2D = (x0, x1, x2, x3, x4) => GLctx.texStorage2D(x0, x1, x2, x3, x4);

var _emscripten_glTexStorage3D = (x0, x1, x2, x3, x4, x5) => GLctx.texStorage3D(x0, x1, x2, x3, x4, x5);

var _emscripten_glTexSubImage2D = (target, level, xoffset, yoffset, width, height, format, type, pixels) => {
  if (GL.currentContext.version >= 2) {
    if (GLctx.currentPixelUnpackBufferBinding) {
      GLctx.texSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixels);
      return;
    }
    if (pixels) {
      var heap = heapObjectForWebGLType(type);
      GLctx.texSubImage2D(target, level, xoffset, yoffset, width, height, format, type, heap, toTypedArrayIndex(pixels, heap));
      return;
    }
  }
  var pixelData = pixels ? emscriptenWebGLGetTexPixelData(type, format, width, height, pixels) : null;
  GLctx.texSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixelData);
};

var _emscripten_glTexSubImage3D = (target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, pixels) => {
  if (GLctx.currentPixelUnpackBufferBinding) {
    GLctx.texSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, pixels);
  } else if (pixels) {
    var heap = heapObjectForWebGLType(type);
    GLctx.texSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, heap, toTypedArrayIndex(pixels, heap));
  } else {
    GLctx.texSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, null);
  }
};

var _emscripten_glTransformFeedbackVaryings = (program, count, varyings, bufferMode) => {
  program = GL.programs[program];
  var vars = [];
  for (var i = 0; i < count; i++) vars.push(UTF8ToString((growMemViews(), HEAPU32)[(((varyings) + (i * 4)) >> 2)]));
  GLctx.transformFeedbackVaryings(program, vars, bufferMode);
};

var webglGetUniformLocation = location => webglGetProgramUniformLocation(GLctx.currentProgram, location);

var _emscripten_glUniform1f = (location, v0) => {
  GLctx.uniform1f(webglGetUniformLocation(location), v0);
};

const GL_POOL_TEMP_BUFFERS_SIZE = 288;

var miniTempWebGLFloatBuffers = [];

var _emscripten_glUniform1fv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform1fv(webglGetUniformLocation(location), (growMemViews(), HEAPF32), ((value) >> 2), count);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE) {
    // avoid allocation when uploading few enough uniforms
    var view = miniTempWebGLFloatBuffers[count];
    for (var i = 0; i < count; ++i) {
      view[i] = (growMemViews(), HEAPF32)[(((value) + (4 * i)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 4) >> 2));
  }
  GLctx.uniform1fv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform1i = (location, v0) => {
  GLctx.uniform1i(webglGetUniformLocation(location), v0);
};

var miniTempWebGLIntBuffers = [];

var _emscripten_glUniform1iv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform1iv(webglGetUniformLocation(location), (growMemViews(), HEAP32), ((value) >> 2), count);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE) {
    // avoid allocation when uploading few enough uniforms
    var view = miniTempWebGLIntBuffers[count];
    for (var i = 0; i < count; ++i) {
      view[i] = (growMemViews(), HEAP32)[(((value) + (4 * i)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAP32).subarray(((value) >> 2), ((value + count * 4) >> 2));
  }
  GLctx.uniform1iv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform1ui = (location, v0) => {
  GLctx.uniform1ui(webglGetUniformLocation(location), v0);
};

var _emscripten_glUniform1uiv = (location, count, value) => {
  count && GLctx.uniform1uiv(webglGetUniformLocation(location), (growMemViews(), HEAPU32), ((value) >> 2), count);
};

var _emscripten_glUniform2f = (location, v0, v1) => {
  GLctx.uniform2f(webglGetUniformLocation(location), v0, v1);
};

var _emscripten_glUniform2fv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform2fv(webglGetUniformLocation(location), (growMemViews(), HEAPF32), ((value) >> 2), count * 2);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 2) {
    // avoid allocation when uploading few enough uniforms
    count *= 2;
    var view = miniTempWebGLFloatBuffers[count];
    for (var i = 0; i < count; i += 2) {
      view[i] = (growMemViews(), HEAPF32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 4)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 8) >> 2));
  }
  GLctx.uniform2fv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform2i = (location, v0, v1) => {
  GLctx.uniform2i(webglGetUniformLocation(location), v0, v1);
};

var _emscripten_glUniform2iv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform2iv(webglGetUniformLocation(location), (growMemViews(), HEAP32), ((value) >> 2), count * 2);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 2) {
    // avoid allocation when uploading few enough uniforms
    count *= 2;
    var view = miniTempWebGLIntBuffers[count];
    for (var i = 0; i < count; i += 2) {
      view[i] = (growMemViews(), HEAP32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAP32)[(((value) + (4 * i + 4)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAP32).subarray(((value) >> 2), ((value + count * 8) >> 2));
  }
  GLctx.uniform2iv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform2ui = (location, v0, v1) => {
  GLctx.uniform2ui(webglGetUniformLocation(location), v0, v1);
};

var _emscripten_glUniform2uiv = (location, count, value) => {
  count && GLctx.uniform2uiv(webglGetUniformLocation(location), (growMemViews(), HEAPU32), ((value) >> 2), count * 2);
};

var _emscripten_glUniform3f = (location, v0, v1, v2) => {
  GLctx.uniform3f(webglGetUniformLocation(location), v0, v1, v2);
};

var _emscripten_glUniform3fv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform3fv(webglGetUniformLocation(location), (growMemViews(), HEAPF32), ((value) >> 2), count * 3);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 3) {
    // avoid allocation when uploading few enough uniforms
    count *= 3;
    var view = miniTempWebGLFloatBuffers[count];
    for (var i = 0; i < count; i += 3) {
      view[i] = (growMemViews(), HEAPF32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 4)) >> 2)];
      view[i + 2] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 8)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 12) >> 2));
  }
  GLctx.uniform3fv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform3i = (location, v0, v1, v2) => {
  GLctx.uniform3i(webglGetUniformLocation(location), v0, v1, v2);
};

var _emscripten_glUniform3iv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform3iv(webglGetUniformLocation(location), (growMemViews(), HEAP32), ((value) >> 2), count * 3);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 3) {
    // avoid allocation when uploading few enough uniforms
    count *= 3;
    var view = miniTempWebGLIntBuffers[count];
    for (var i = 0; i < count; i += 3) {
      view[i] = (growMemViews(), HEAP32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAP32)[(((value) + (4 * i + 4)) >> 2)];
      view[i + 2] = (growMemViews(), HEAP32)[(((value) + (4 * i + 8)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAP32).subarray(((value) >> 2), ((value + count * 12) >> 2));
  }
  GLctx.uniform3iv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform3ui = (location, v0, v1, v2) => {
  GLctx.uniform3ui(webglGetUniformLocation(location), v0, v1, v2);
};

var _emscripten_glUniform3uiv = (location, count, value) => {
  count && GLctx.uniform3uiv(webglGetUniformLocation(location), (growMemViews(), HEAPU32), ((value) >> 2), count * 3);
};

var _emscripten_glUniform4f = (location, v0, v1, v2, v3) => {
  GLctx.uniform4f(webglGetUniformLocation(location), v0, v1, v2, v3);
};

var _emscripten_glUniform4fv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform4fv(webglGetUniformLocation(location), (growMemViews(), HEAPF32), ((value) >> 2), count * 4);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 4) {
    // avoid allocation when uploading few enough uniforms
    var view = miniTempWebGLFloatBuffers[4 * count];
    // hoist the heap out of the loop for size and for pthreads+growth.
    var heap = (growMemViews(), HEAPF32);
    value = ((value) >> 2);
    count *= 4;
    for (var i = 0; i < count; i += 4) {
      var dst = value + i;
      view[i] = heap[dst];
      view[i + 1] = heap[dst + 1];
      view[i + 2] = heap[dst + 2];
      view[i + 3] = heap[dst + 3];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 16) >> 2));
  }
  GLctx.uniform4fv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform4i = (location, v0, v1, v2, v3) => {
  GLctx.uniform4i(webglGetUniformLocation(location), v0, v1, v2, v3);
};

var _emscripten_glUniform4iv = (location, count, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniform4iv(webglGetUniformLocation(location), (growMemViews(), HEAP32), ((value) >> 2), count * 4);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 4) {
    // avoid allocation when uploading few enough uniforms
    count *= 4;
    var view = miniTempWebGLIntBuffers[count];
    for (var i = 0; i < count; i += 4) {
      view[i] = (growMemViews(), HEAP32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAP32)[(((value) + (4 * i + 4)) >> 2)];
      view[i + 2] = (growMemViews(), HEAP32)[(((value) + (4 * i + 8)) >> 2)];
      view[i + 3] = (growMemViews(), HEAP32)[(((value) + (4 * i + 12)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAP32).subarray(((value) >> 2), ((value + count * 16) >> 2));
  }
  GLctx.uniform4iv(webglGetUniformLocation(location), view);
};

var _emscripten_glUniform4ui = (location, v0, v1, v2, v3) => {
  GLctx.uniform4ui(webglGetUniformLocation(location), v0, v1, v2, v3);
};

var _emscripten_glUniform4uiv = (location, count, value) => {
  count && GLctx.uniform4uiv(webglGetUniformLocation(location), (growMemViews(), HEAPU32), ((value) >> 2), count * 4);
};

var _emscripten_glUniformBlockBinding = (program, uniformBlockIndex, uniformBlockBinding) => {
  program = GL.programs[program];
  GLctx.uniformBlockBinding(program, uniformBlockIndex, uniformBlockBinding);
};

var _emscripten_glUniformMatrix2fv = (location, count, transpose, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniformMatrix2fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
    HEAPF32), ((value) >> 2), count * 4);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 4) {
    // avoid allocation when uploading few enough uniforms
    count *= 4;
    var view = miniTempWebGLFloatBuffers[count];
    for (var i = 0; i < count; i += 4) {
      view[i] = (growMemViews(), HEAPF32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 4)) >> 2)];
      view[i + 2] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 8)) >> 2)];
      view[i + 3] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 12)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 16) >> 2));
  }
  GLctx.uniformMatrix2fv(webglGetUniformLocation(location), !!transpose, view);
};

var _emscripten_glUniformMatrix2x3fv = (location, count, transpose, value) => {
  count && GLctx.uniformMatrix2x3fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
  HEAPF32), ((value) >> 2), count * 6);
};

var _emscripten_glUniformMatrix2x4fv = (location, count, transpose, value) => {
  count && GLctx.uniformMatrix2x4fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
  HEAPF32), ((value) >> 2), count * 8);
};

var _emscripten_glUniformMatrix3fv = (location, count, transpose, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniformMatrix3fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
    HEAPF32), ((value) >> 2), count * 9);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 9) {
    // avoid allocation when uploading few enough uniforms
    count *= 9;
    var view = miniTempWebGLFloatBuffers[count];
    for (var i = 0; i < count; i += 9) {
      view[i] = (growMemViews(), HEAPF32)[(((value) + (4 * i)) >> 2)];
      view[i + 1] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 4)) >> 2)];
      view[i + 2] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 8)) >> 2)];
      view[i + 3] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 12)) >> 2)];
      view[i + 4] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 16)) >> 2)];
      view[i + 5] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 20)) >> 2)];
      view[i + 6] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 24)) >> 2)];
      view[i + 7] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 28)) >> 2)];
      view[i + 8] = (growMemViews(), HEAPF32)[(((value) + (4 * i + 32)) >> 2)];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 36) >> 2));
  }
  GLctx.uniformMatrix3fv(webglGetUniformLocation(location), !!transpose, view);
};

var _emscripten_glUniformMatrix3x2fv = (location, count, transpose, value) => {
  count && GLctx.uniformMatrix3x2fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
  HEAPF32), ((value) >> 2), count * 6);
};

var _emscripten_glUniformMatrix3x4fv = (location, count, transpose, value) => {
  count && GLctx.uniformMatrix3x4fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
  HEAPF32), ((value) >> 2), count * 12);
};

var _emscripten_glUniformMatrix4fv = (location, count, transpose, value) => {
  if (GL.currentContext.version >= 2) {
    count && GLctx.uniformMatrix4fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
    HEAPF32), ((value) >> 2), count * 16);
    return;
  }
  if (count <= GL_POOL_TEMP_BUFFERS_SIZE / 16) {
    // avoid allocation when uploading few enough uniforms
    var view = miniTempWebGLFloatBuffers[16 * count];
    // hoist the heap out of the loop for size and for pthreads+growth.
    var heap = (growMemViews(), HEAPF32);
    value = ((value) >> 2);
    count *= 16;
    for (var i = 0; i < count; i += 16) {
      var dst = value + i;
      view[i] = heap[dst];
      view[i + 1] = heap[dst + 1];
      view[i + 2] = heap[dst + 2];
      view[i + 3] = heap[dst + 3];
      view[i + 4] = heap[dst + 4];
      view[i + 5] = heap[dst + 5];
      view[i + 6] = heap[dst + 6];
      view[i + 7] = heap[dst + 7];
      view[i + 8] = heap[dst + 8];
      view[i + 9] = heap[dst + 9];
      view[i + 10] = heap[dst + 10];
      view[i + 11] = heap[dst + 11];
      view[i + 12] = heap[dst + 12];
      view[i + 13] = heap[dst + 13];
      view[i + 14] = heap[dst + 14];
      view[i + 15] = heap[dst + 15];
    }
  } else {
    var view = (growMemViews(), HEAPF32).subarray(((value) >> 2), ((value + count * 64) >> 2));
  }
  GLctx.uniformMatrix4fv(webglGetUniformLocation(location), !!transpose, view);
};

var _emscripten_glUniformMatrix4x2fv = (location, count, transpose, value) => {
  count && GLctx.uniformMatrix4x2fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
  HEAPF32), ((value) >> 2), count * 8);
};

var _emscripten_glUniformMatrix4x3fv = (location, count, transpose, value) => {
  count && GLctx.uniformMatrix4x3fv(webglGetUniformLocation(location), !!transpose, (growMemViews(), 
  HEAPF32), ((value) >> 2), count * 12);
};

var _emscripten_glUseProgram = program => {
  program = GL.programs[program];
  GLctx.useProgram(program);
  // Record the currently active program so that we can access the uniform
  // mapping table of that program.
  GLctx.currentProgram = program;
};

var _emscripten_glValidateProgram = program => {
  GLctx.validateProgram(GL.programs[program]);
};

var _emscripten_glVertexAttrib1f = (x0, x1) => GLctx.vertexAttrib1f(x0, x1);

var _emscripten_glVertexAttrib1fv = (index, v) => {
  GLctx.vertexAttrib1f(index, (growMemViews(), HEAPF32)[v >> 2]);
};

var _emscripten_glVertexAttrib2f = (x0, x1, x2) => GLctx.vertexAttrib2f(x0, x1, x2);

var _emscripten_glVertexAttrib2fv = (index, v) => {
  GLctx.vertexAttrib2f(index, (growMemViews(), HEAPF32)[v >> 2], (growMemViews(), 
  HEAPF32)[v + 4 >> 2]);
};

var _emscripten_glVertexAttrib3f = (x0, x1, x2, x3) => GLctx.vertexAttrib3f(x0, x1, x2, x3);

var _emscripten_glVertexAttrib3fv = (index, v) => {
  GLctx.vertexAttrib3f(index, (growMemViews(), HEAPF32)[v >> 2], (growMemViews(), 
  HEAPF32)[v + 4 >> 2], (growMemViews(), HEAPF32)[v + 8 >> 2]);
};

var _emscripten_glVertexAttrib4f = (x0, x1, x2, x3, x4) => GLctx.vertexAttrib4f(x0, x1, x2, x3, x4);

var _emscripten_glVertexAttrib4fv = (index, v) => {
  GLctx.vertexAttrib4f(index, (growMemViews(), HEAPF32)[v >> 2], (growMemViews(), 
  HEAPF32)[v + 4 >> 2], (growMemViews(), HEAPF32)[v + 8 >> 2], (growMemViews(), HEAPF32)[v + 12 >> 2]);
};

var _emscripten_glVertexAttribDivisor = (index, divisor) => {
  GLctx.vertexAttribDivisor(index, divisor);
};

var _emscripten_glVertexAttribI4i = (x0, x1, x2, x3, x4) => GLctx.vertexAttribI4i(x0, x1, x2, x3, x4);

var _emscripten_glVertexAttribI4iv = (index, v) => {
  GLctx.vertexAttribI4i(index, (growMemViews(), HEAP32)[v >> 2], (growMemViews(), 
  HEAP32)[v + 4 >> 2], (growMemViews(), HEAP32)[v + 8 >> 2], (growMemViews(), HEAP32)[v + 12 >> 2]);
};

var _emscripten_glVertexAttribI4ui = (x0, x1, x2, x3, x4) => GLctx.vertexAttribI4ui(x0, x1, x2, x3, x4);

var _emscripten_glVertexAttribI4uiv = (index, v) => {
  GLctx.vertexAttribI4ui(index, (growMemViews(), HEAPU32)[v >> 2], (growMemViews(), 
  HEAPU32)[v + 4 >> 2], (growMemViews(), HEAPU32)[v + 8 >> 2], (growMemViews(), HEAPU32)[v + 12 >> 2]);
};

var _emscripten_glVertexAttribIPointer = (index, size, type, stride, ptr) => {
  GLctx.vertexAttribIPointer(index, size, type, stride, ptr);
};

var _emscripten_glVertexAttribPointer = (index, size, type, normalized, stride, ptr) => {
  GLctx.vertexAttribPointer(index, size, type, !!normalized, stride, ptr);
};

var _emscripten_glViewport = (x0, x1, x2, x3) => GLctx.viewport(x0, x1, x2, x3);

var _emscripten_glWaitSync = (sync, flags, timeout) => {
  // See WebGL2 vs GLES3 difference on GL_TIMEOUT_IGNORED above (https://registry.khronos.org/webgl/specs/latest/2.0/#5.15)
  timeout = Number(timeout);
  GLctx.waitSync(GL.syncs[sync], flags, timeout);
};

var _emscripten_has_asyncify = () => 0;

var _emscripten_num_logical_cores = () => ENVIRONMENT_IS_NODE ? require("node:os").cpus().length : navigator["hardwareConcurrency"];

var UNWIND_CACHE = {};

/** @returns {number} */ var convertFrameToPC = frame => {
  var match;
  if (match = /\bwasm-function\[\d+\]:(0x[0-9a-f]+)/.exec(frame)) {
    // Wasm engines give the binary offset directly, so we use that as return address
    return +match[1];
  } else if (match = /:(\d+):\d+(?:\)|$)/.exec(frame)) {
    // If we are in js, we can use the js line number as the "return address".
    // This should work for wasm2js.  We tag the high bit to distinguish this
    // from wasm addresses.
    return 2147483648 | +match[1];
  }
  // return 0 if we can't find any
  return 0;
};

var saveInUnwindCache = callstack => {
  for (var line of callstack) {
    var pc = convertFrameToPC(line);
    if (pc) {
      UNWIND_CACHE[pc] = line;
    }
  }
};

var _emscripten_stack_snapshot = () => {
  var callstack = jsStackTrace().split("\n");
  if (callstack[0] == "Error") {
    callstack.shift();
  }
  saveInUnwindCache(callstack);
  // Caches the stack snapshot so that emscripten_stack_unwind_buffer() can
  // unwind from this spot.
  UNWIND_CACHE.last_addr = convertFrameToPC(callstack[3]);
  UNWIND_CACHE.last_stack = callstack;
  return UNWIND_CACHE.last_addr;
};

var _emscripten_pc_get_function = pc => {
  var frame = UNWIND_CACHE[pc];
  if (!frame) return 0;
  var name;
  var match;
  // First try to match foo.wasm.sym files explcitly. e.g.
  //   at test_return_address.wasm.main (wasm://wasm/test_return_address.wasm-0012cc2a:wasm-function[26]:0x9f3
  // Then match JS symbols which don't include that module name:
  //   at invokeEntryPoint (.../test_return_address.js:1500:42)
  // Finally match firefox format:
  //   Object._main@http://server.com:4324:12'
  if (match = /^\s+at .*\.wasm\.(.*) \(.*\)$/.exec(frame)) {
    name = match[1];
  } else if (match = /^\s+at (.*) \(.*\)$/.exec(frame)) {
    name = match[1];
  } else if (match = /^(.+?)@/.exec(frame)) {
    name = match[1];
  } else {
    return 0;
  }
  _free(_emscripten_pc_get_function.ret ?? 0);
  _emscripten_pc_get_function.ret = stringToNewUTF8(name);
  return _emscripten_pc_get_function.ret;
};

var growMemory = size => {
  var oldHeapSize = wasmMemory.buffer.byteLength;
  var pages = ((size - oldHeapSize + 65535) / 65536) | 0;
  try {
    // round size grow request up to wasm page size (fixed 64KB per spec)
    wasmMemory.grow(pages);
    // .grow() takes a delta compared to the previous size
    updateMemoryViews();
    return 1;
  } catch (e) {}
};

var _emscripten_resize_heap = requestedSize => {
  var oldSize = (growMemViews(), HEAPU8).length;
  // With CAN_ADDRESS_2GB or MEMORY64, pointers are already unsigned.
  requestedSize >>>= 0;
  // With multithreaded builds, races can happen (another thread might increase the size
  // in between), so return a failure, and let the caller retry.
  if (requestedSize <= oldSize) {
    return false;
  }
  // Memory resize rules:
  // 1.  Always increase heap size to at least the requested size, rounded up
  //     to next page multiple.
  // 2a. If MEMORY_GROWTH_LINEAR_STEP == -1, excessively resize the heap
  //     geometrically: increase the heap size according to
  //     MEMORY_GROWTH_GEOMETRIC_STEP factor (default +20%), At most
  //     overreserve by MEMORY_GROWTH_GEOMETRIC_CAP bytes (default 96MB).
  // 2b. If MEMORY_GROWTH_LINEAR_STEP != -1, excessively resize the heap
  //     linearly: increase the heap size by at least
  //     MEMORY_GROWTH_LINEAR_STEP bytes.
  // 3.  Max size for the heap is capped at 2048MB-WASM_PAGE_SIZE, or by
  //     MAXIMUM_MEMORY, or by ASAN limit, depending on which is smallest
  // 4.  If we were unable to allocate as much memory, it may be due to
  //     over-eager decision to excessively reserve due to (3) above.
  //     Hence if an allocation fails, cut down on the amount of excess
  //     growth, in an attempt to succeed to perform a smaller allocation.
  // A limit is set for how much we can grow. We should not exceed that
  // (the wasm binary specifies it, so if we tried, we'd fail anyhow).
  var maxHeapSize = getHeapMax();
  if (requestedSize > maxHeapSize) {
    return false;
  }
  // Loop through potential heap size increases. If we attempt a too eager
  // reservation that fails, cut down on the attempted size and reserve a
  // smaller bump instead. (max 3 times, chosen somewhat arbitrarily)
  for (var cutDown = 1; cutDown <= 4; cutDown *= 2) {
    var overGrownHeapSize = oldSize + 33554432 / cutDown;
    // ensure linear growth
    var newSize = Math.min(maxHeapSize, alignMemory(Math.max(requestedSize, overGrownHeapSize), 65536));
    var replacement = growMemory(newSize);
    if (replacement) {
      return true;
    }
  }
  return false;
};

var _emscripten_stack_unwind_buffer = (addr, buffer, count) => {
  var stack;
  if (UNWIND_CACHE.last_addr == addr) {
    stack = UNWIND_CACHE.last_stack;
  } else {
    stack = jsStackTrace().split("\n");
    if (stack[0] == "Error") {
      stack.shift();
    }
    saveInUnwindCache(stack);
  }
  var offset = 3;
  while (stack[offset] && convertFrameToPC(stack[offset]) != addr) {
    ++offset;
  }
  for (var i = 0; i < count && stack[i + offset]; ++i) {
    (growMemViews(), HEAPU32)[(((buffer) + (i * 4)) >> 2)] = convertFrameToPC(stack[i + offset]);
  }
  return i;
};

const EMSCRIPTEN_RESULT_INVALID_PARAM = -5;

const EMSCRIPTEN_RESULT_SUCCESS = 0;

var _emscripten_webgl_make_context_current = contextHandle => {
  var success = GL.makeContextCurrent(contextHandle);
  return success ? EMSCRIPTEN_RESULT_SUCCESS : EMSCRIPTEN_RESULT_INVALID_PARAM;
};

var stringToUTF8OnStack = str => {
  var size = lengthBytesUTF8(str) + 1;
  var ret = stackAlloc(size);
  stringToUTF8(str, ret, size);
  return ret;
};

var WebGPU = {
  Internals: {
    jsObjects: [],
    jsObjectInsert: (ptr, jsObject) => {
      ptr >>>= 0;
      WebGPU.Internals.jsObjects[ptr] = jsObject;
    },
    bufferOnUnmaps: [],
    futures: [],
    futureInsert: (futureId, promise) => {}
  },
  getJsObject: ptr => {
    if (!ptr) return undefined;
    ptr >>>= 0;
    return WebGPU.Internals.jsObjects[ptr];
  },
  importJsAdapter: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateAdapter(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsBindGroup: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateBindGroup(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsBindGroupLayout: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateBindGroupLayout(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsBuffer: (buffer, parentPtr = 0) => {
    // At the moment, we do not allow importing pending buffers.
    assert(buffer.mapState === "unmapped");
    var bufferPtr = _emwgpuImportBuffer(parentPtr);
    WebGPU.Internals.jsObjectInsert(bufferPtr, buffer);
    return bufferPtr;
  },
  importJsCommandBuffer: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateCommandBuffer(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsCommandEncoder: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateCommandEncoder(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsComputePassEncoder: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateComputePassEncoder(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsComputePipeline: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateComputePipeline(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsDevice: (device, parentPtr = 0) => {
    var queuePtr = _emwgpuCreateQueue(parentPtr);
    var devicePtr = _emwgpuCreateDevice(parentPtr, queuePtr);
    WebGPU.Internals.jsObjectInsert(queuePtr, device.queue);
    WebGPU.Internals.jsObjectInsert(devicePtr, device);
    return devicePtr;
  },
  importJsExternalTexture: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateExternalTexture(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsPipelineLayout: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreatePipelineLayout(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsQuerySet: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateQuerySet(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsQueue: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateQueue(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsRenderBundle: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateRenderBundle(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsRenderBundleEncoder: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateRenderBundleEncoder(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsRenderPassEncoder: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateRenderPassEncoder(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsRenderPipeline: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateRenderPipeline(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsSampler: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateSampler(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsShaderModule: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateShaderModule(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsSurface: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateSurface(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsTexture: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateTexture(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  importJsTextureView: (obj, parentPtr = 0) => {
    var ptr = _emwgpuCreateTextureView(parentPtr);
    WebGPU.Internals.jsObjects[ptr] = obj;
    return ptr;
  },
  errorCallback: (callback, type, message, userdata) => {
    var sp = stackSave();
    var messagePtr = stringToUTF8OnStack(message);
    getWasmTableEntry(callback)(type, messagePtr, userdata);
    stackRestore(sp);
  },
  iterateExtensions: (root, handlers) => {
    for (var ptr = (growMemViews(), HEAPU32)[((root) >> 2)]; ptr; ptr = (growMemViews(), 
    HEAPU32)[((ptr) >> 2)]) {
      var sType = (growMemViews(), HEAP32)[(((ptr) + (4)) >> 2)];
      // This will crash if there's no handler indicating either a bogus
      // sType, or one we haven't implemented yet.
      var handler = handlers[sType](ptr);
    }
  },
  setStringView: (ptr, data, length) => {
    (growMemViews(), HEAPU32)[((ptr) >> 2)] = data;
    (growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)] = length;
  },
  makeStringFromStringView: stringViewPtr => {
    var ptr = (growMemViews(), HEAPU32)[((stringViewPtr) >> 2)];
    var length = (growMemViews(), HEAPU32)[(((stringViewPtr) + (4)) >> 2)];
    // UTF8ToString stops at the first null terminator character in the
    // string regardless of the length.
    return UTF8ToString(ptr, length);
  },
  makeStringFromOptionalStringView: stringViewPtr => {
    var ptr = (growMemViews(), HEAPU32)[((stringViewPtr) >> 2)];
    var length = (growMemViews(), HEAPU32)[(((stringViewPtr) + (4)) >> 2)];
    // If we don't have a valid string pointer, just return undefined when
    // optional.
    if (!ptr) {
      if (length === 0) {
        return "";
      }
      return undefined;
    }
    // UTF8ToString stops at the first null terminator character in the
    // string regardless of the length.
    return UTF8ToString(ptr, length);
  },
  makeColor: ptr => ({
    "r": (growMemViews(), HEAPF64)[((ptr) >> 3)],
    "g": (growMemViews(), HEAPF64)[(((ptr) + (8)) >> 3)],
    "b": (growMemViews(), HEAPF64)[(((ptr) + (16)) >> 3)],
    "a": (growMemViews(), HEAPF64)[(((ptr) + (24)) >> 3)]
  }),
  makeExtent3D: ptr => ({
    "width": (growMemViews(), HEAPU32)[((ptr) >> 2)],
    "height": (growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)],
    "depthOrArrayLayers": (growMemViews(), HEAPU32)[(((ptr) + (8)) >> 2)]
  }),
  makeOrigin3D: ptr => ({
    "x": (growMemViews(), HEAPU32)[((ptr) >> 2)],
    "y": (growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)],
    "z": (growMemViews(), HEAPU32)[(((ptr) + (8)) >> 2)]
  }),
  makeTexelCopyTextureInfo: ptr => ({
    "texture": WebGPU.getJsObject((growMemViews(), HEAPU32)[((ptr) >> 2)]),
    "mipLevel": (growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)],
    "origin": WebGPU.makeOrigin3D(ptr + 8),
    "aspect": WebGPU.TextureAspect[(growMemViews(), HEAP32)[(((ptr) + (20)) >> 2)]]
  }),
  makeTexelCopyBufferLayout: ptr => {
    var bytesPerRow = (growMemViews(), HEAPU32)[(((ptr) + (8)) >> 2)];
    var rowsPerImage = (growMemViews(), HEAPU32)[(((ptr) + (12)) >> 2)];
    return {
      "offset": readI53FromI64(ptr),
      "bytesPerRow": bytesPerRow === 4294967295 ? undefined : bytesPerRow,
      "rowsPerImage": rowsPerImage === 4294967295 ? undefined : rowsPerImage
    };
  },
  makeTexelCopyBufferInfo: ptr => {
    var layoutPtr = ptr + 0;
    var bufferCopyView = WebGPU.makeTexelCopyBufferLayout(layoutPtr);
    bufferCopyView["buffer"] = WebGPU.getJsObject((growMemViews(), HEAPU32)[(((ptr) + (16)) >> 2)]);
    return bufferCopyView;
  },
  makePassTimestampWrites: ptr => {
    if (ptr === 0) return undefined;
    return {
      "querySet": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)]),
      "beginningOfPassWriteIndex": (growMemViews(), HEAPU32)[(((ptr) + (8)) >> 2)],
      "endOfPassWriteIndex": (growMemViews(), HEAPU32)[(((ptr) + (12)) >> 2)]
    };
  },
  makePipelineConstants: (constantCount, constantsPtr) => {
    if (!constantCount) return;
    var constants = {};
    for (var i = 0; i < constantCount; ++i) {
      var entryPtr = constantsPtr + 24 * i;
      var key = WebGPU.makeStringFromStringView(entryPtr + 4);
      constants[key] = (growMemViews(), HEAPF64)[(((entryPtr) + (16)) >> 3)];
    }
    return constants;
  },
  makePipelineLayout: layoutPtr => {
    if (!layoutPtr) return "auto";
    return WebGPU.getJsObject(layoutPtr);
  },
  makeComputeState: ptr => {
    if (!ptr) return undefined;
    var desc = {
      "module": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)]),
      "constants": WebGPU.makePipelineConstants((growMemViews(), HEAPU32)[(((ptr) + (16)) >> 2)], (growMemViews(), 
      HEAPU32)[(((ptr) + (20)) >> 2)]),
      "entryPoint": WebGPU.makeStringFromOptionalStringView(ptr + 8)
    };
    return desc;
  },
  makeComputePipelineDesc: descriptor => {
    var desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "layout": WebGPU.makePipelineLayout((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)]),
      "compute": WebGPU.makeComputeState(descriptor + 16)
    };
    return desc;
  },
  makeRenderPipelineDesc: descriptor => {
    function makePrimitiveState(psPtr) {
      if (!psPtr) return undefined;
      return {
        "topology": WebGPU.PrimitiveTopology[(growMemViews(), HEAP32)[(((psPtr) + (4)) >> 2)]],
        "stripIndexFormat": WebGPU.IndexFormat[(growMemViews(), HEAP32)[(((psPtr) + (8)) >> 2)]],
        "frontFace": WebGPU.FrontFace[(growMemViews(), HEAP32)[(((psPtr) + (12)) >> 2)]],
        "cullMode": WebGPU.CullMode[(growMemViews(), HEAP32)[(((psPtr) + (16)) >> 2)]],
        "unclippedDepth": !!((growMemViews(), HEAPU32)[(((psPtr) + (20)) >> 2)])
      };
    }
    function makeBlendComponent(bdPtr) {
      if (!bdPtr) return undefined;
      return {
        "operation": WebGPU.BlendOperation[(growMemViews(), HEAP32)[((bdPtr) >> 2)]],
        "srcFactor": WebGPU.BlendFactor[(growMemViews(), HEAP32)[(((bdPtr) + (4)) >> 2)]],
        "dstFactor": WebGPU.BlendFactor[(growMemViews(), HEAP32)[(((bdPtr) + (8)) >> 2)]]
      };
    }
    function makeBlendState(bsPtr) {
      if (!bsPtr) return undefined;
      return {
        "alpha": makeBlendComponent(bsPtr + 12),
        "color": makeBlendComponent(bsPtr + 0)
      };
    }
    function makeColorState(csPtr) {
      var format = WebGPU.TextureFormat[(growMemViews(), HEAP32)[(((csPtr) + (4)) >> 2)]];
      return format ? {
        "format": format,
        "blend": makeBlendState((growMemViews(), HEAPU32)[(((csPtr) + (8)) >> 2)]),
        "writeMask": (growMemViews(), HEAPU32)[(((csPtr) + (16)) >> 2)]
      } : undefined;
    }
    function makeColorStates(count, csArrayPtr) {
      var states = [];
      for (var i = 0; i < count; ++i) {
        states.push(makeColorState(csArrayPtr + 24 * i));
      }
      return states;
    }
    function makeStencilStateFace(ssfPtr) {
      return {
        "compare": WebGPU.CompareFunction[(growMemViews(), HEAP32)[((ssfPtr) >> 2)]],
        "failOp": WebGPU.StencilOperation[(growMemViews(), HEAP32)[(((ssfPtr) + (4)) >> 2)]],
        "depthFailOp": WebGPU.StencilOperation[(growMemViews(), HEAP32)[(((ssfPtr) + (8)) >> 2)]],
        "passOp": WebGPU.StencilOperation[(growMemViews(), HEAP32)[(((ssfPtr) + (12)) >> 2)]]
      };
    }
    function makeDepthStencilState(dssPtr) {
      if (!dssPtr) return undefined;
      return {
        "format": WebGPU.TextureFormat[(growMemViews(), HEAP32)[(((dssPtr) + (4)) >> 2)]],
        "depthWriteEnabled": !!((growMemViews(), HEAPU32)[(((dssPtr) + (8)) >> 2)]),
        "depthCompare": WebGPU.CompareFunction[(growMemViews(), HEAP32)[(((dssPtr) + (12)) >> 2)]],
        "stencilFront": makeStencilStateFace(dssPtr + 16),
        "stencilBack": makeStencilStateFace(dssPtr + 32),
        "stencilReadMask": (growMemViews(), HEAPU32)[(((dssPtr) + (48)) >> 2)],
        "stencilWriteMask": (growMemViews(), HEAPU32)[(((dssPtr) + (52)) >> 2)],
        "depthBias": (growMemViews(), HEAP32)[(((dssPtr) + (56)) >> 2)],
        "depthBiasSlopeScale": (growMemViews(), HEAPF32)[(((dssPtr) + (60)) >> 2)],
        "depthBiasClamp": (growMemViews(), HEAPF32)[(((dssPtr) + (64)) >> 2)]
      };
    }
    function makeVertexAttribute(vaPtr) {
      return {
        "format": WebGPU.VertexFormat[(growMemViews(), HEAP32)[(((vaPtr) + (4)) >> 2)]],
        "offset": readI53FromI64((vaPtr) + (8)),
        "shaderLocation": (growMemViews(), HEAPU32)[(((vaPtr) + (16)) >> 2)]
      };
    }
    function makeVertexAttributes(count, vaArrayPtr) {
      var vas = [];
      for (var i = 0; i < count; ++i) {
        vas.push(makeVertexAttribute(vaArrayPtr + i * 24));
      }
      return vas;
    }
    function makeVertexBuffer(vbPtr) {
      if (!vbPtr) return undefined;
      var stepMode = WebGPU.VertexStepMode[(growMemViews(), HEAP32)[(((vbPtr) + (4)) >> 2)]];
      var attributeCount = (growMemViews(), HEAPU32)[(((vbPtr) + (16)) >> 2)];
      if (!stepMode && !attributeCount) {
        return null;
      }
      return {
        "arrayStride": readI53FromI64((vbPtr) + (8)),
        "stepMode": stepMode,
        "attributes": makeVertexAttributes(attributeCount, (growMemViews(), HEAPU32)[(((vbPtr) + (20)) >> 2)])
      };
    }
    function makeVertexBuffers(count, vbArrayPtr) {
      if (!count) return undefined;
      var vbs = [];
      for (var i = 0; i < count; ++i) {
        vbs.push(makeVertexBuffer(vbArrayPtr + i * 24));
      }
      return vbs;
    }
    function makeVertexState(viPtr) {
      if (!viPtr) return undefined;
      var desc = {
        "module": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((viPtr) + (4)) >> 2)]),
        "constants": WebGPU.makePipelineConstants((growMemViews(), HEAPU32)[(((viPtr) + (16)) >> 2)], (growMemViews(), 
        HEAPU32)[(((viPtr) + (20)) >> 2)]),
        "buffers": makeVertexBuffers((growMemViews(), HEAPU32)[(((viPtr) + (24)) >> 2)], (growMemViews(), 
        HEAPU32)[(((viPtr) + (28)) >> 2)]),
        "entryPoint": WebGPU.makeStringFromOptionalStringView(viPtr + 8)
      };
      return desc;
    }
    function makeMultisampleState(msPtr) {
      if (!msPtr) return undefined;
      return {
        "count": (growMemViews(), HEAPU32)[(((msPtr) + (4)) >> 2)],
        "mask": (growMemViews(), HEAPU32)[(((msPtr) + (8)) >> 2)],
        "alphaToCoverageEnabled": !!((growMemViews(), HEAPU32)[(((msPtr) + (12)) >> 2)])
      };
    }
    function makeFragmentState(fsPtr) {
      if (!fsPtr) return undefined;
      var desc = {
        "module": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((fsPtr) + (4)) >> 2)]),
        "constants": WebGPU.makePipelineConstants((growMemViews(), HEAPU32)[(((fsPtr) + (16)) >> 2)], (growMemViews(), 
        HEAPU32)[(((fsPtr) + (20)) >> 2)]),
        "targets": makeColorStates((growMemViews(), HEAPU32)[(((fsPtr) + (24)) >> 2)], (growMemViews(), 
        HEAPU32)[(((fsPtr) + (28)) >> 2)]),
        "entryPoint": WebGPU.makeStringFromOptionalStringView(fsPtr + 8)
      };
      return desc;
    }
    var desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "layout": WebGPU.makePipelineLayout((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)]),
      "vertex": makeVertexState(descriptor + 16),
      "primitive": makePrimitiveState(descriptor + 48),
      "depthStencil": makeDepthStencilState((growMemViews(), HEAPU32)[(((descriptor) + (72)) >> 2)]),
      "multisample": makeMultisampleState(descriptor + 76),
      "fragment": makeFragmentState((growMemViews(), HEAPU32)[(((descriptor) + (92)) >> 2)])
    };
    return desc;
  },
  fillLimitStruct: (limits, limitsOutPtr) => {
    var nextInChainPtr = (growMemViews(), HEAPU32)[((limitsOutPtr) >> 2)];
    function setLimitValueU32(name, basePtr, limitOffset, fallbackValue = 0) {
      var limitValue = limits[name] ?? fallbackValue;
      (growMemViews(), HEAPU32)[(((basePtr) + (limitOffset)) >> 2)] = limitValue;
    }
    function setLimitValueU64(name, basePtr, limitOffset, fallbackValue = 0) {
      var limitValue = limits[name] ?? fallbackValue;
      // Limits are integer-valued JS `Number`s, so they fit in 'i53'.
      writeI53ToI64((basePtr) + (limitOffset), limitValue);
    }
    setLimitValueU32("maxTextureDimension1D", limitsOutPtr, 4);
    setLimitValueU32("maxTextureDimension2D", limitsOutPtr, 8);
    setLimitValueU32("maxTextureDimension3D", limitsOutPtr, 12);
    setLimitValueU32("maxTextureArrayLayers", limitsOutPtr, 16);
    setLimitValueU32("maxBindGroups", limitsOutPtr, 20);
    setLimitValueU32("maxBindGroupsPlusVertexBuffers", limitsOutPtr, 24);
    setLimitValueU32("maxBindingsPerBindGroup", limitsOutPtr, 28);
    setLimitValueU32("maxDynamicUniformBuffersPerPipelineLayout", limitsOutPtr, 32);
    setLimitValueU32("maxDynamicStorageBuffersPerPipelineLayout", limitsOutPtr, 36);
    setLimitValueU32("maxSampledTexturesPerShaderStage", limitsOutPtr, 40);
    setLimitValueU32("maxSamplersPerShaderStage", limitsOutPtr, 44);
    setLimitValueU32("maxStorageBuffersPerShaderStage", limitsOutPtr, 48);
    setLimitValueU32("maxStorageTexturesPerShaderStage", limitsOutPtr, 52);
    setLimitValueU32("maxUniformBuffersPerShaderStage", limitsOutPtr, 56);
    setLimitValueU32("minUniformBufferOffsetAlignment", limitsOutPtr, 80);
    setLimitValueU32("minStorageBufferOffsetAlignment", limitsOutPtr, 84);
    setLimitValueU64("maxUniformBufferBindingSize", limitsOutPtr, 64);
    setLimitValueU64("maxStorageBufferBindingSize", limitsOutPtr, 72);
    setLimitValueU32("maxVertexBuffers", limitsOutPtr, 88);
    setLimitValueU64("maxBufferSize", limitsOutPtr, 96);
    setLimitValueU32("maxVertexAttributes", limitsOutPtr, 104);
    setLimitValueU32("maxVertexBufferArrayStride", limitsOutPtr, 108);
    setLimitValueU32("maxInterStageShaderVariables", limitsOutPtr, 112);
    setLimitValueU32("maxColorAttachments", limitsOutPtr, 116);
    setLimitValueU32("maxColorAttachmentBytesPerSample", limitsOutPtr, 120);
    setLimitValueU32("maxComputeWorkgroupStorageSize", limitsOutPtr, 124);
    setLimitValueU32("maxComputeInvocationsPerWorkgroup", limitsOutPtr, 128);
    setLimitValueU32("maxComputeWorkgroupSizeX", limitsOutPtr, 132);
    setLimitValueU32("maxComputeWorkgroupSizeY", limitsOutPtr, 136);
    setLimitValueU32("maxComputeWorkgroupSizeZ", limitsOutPtr, 140);
    setLimitValueU32("maxComputeWorkgroupsPerDimension", limitsOutPtr, 144);
    // Note this limit is new and won't be present in all browsers for a while. Fall back to 0.
    setLimitValueU32("maxImmediateSize", limitsOutPtr, 148);
    if (nextInChainPtr !== 0) {
      var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
      var compatibilityModeLimitsPtr = nextInChainPtr;
      // Note these limits are new and won't be present in all browsers for a while. Fall back to exposing the PerShaderStage limit.
      setLimitValueU32("maxStorageBuffersInVertexStage", compatibilityModeLimitsPtr, 8, limits.maxStorageBuffersPerShaderStage);
      setLimitValueU32("maxStorageBuffersInFragmentStage", compatibilityModeLimitsPtr, 16, limits.maxStorageBuffersPerShaderStage);
      setLimitValueU32("maxStorageTexturesInVertexStage", compatibilityModeLimitsPtr, 12, limits.maxStorageTexturesPerShaderStage);
      setLimitValueU32("maxStorageTexturesInFragmentStage", compatibilityModeLimitsPtr, 20, limits.maxStorageTexturesPerShaderStage);
    }
  },
  fillAdapterInfoStruct: (info, infoStruct) => {
    // Populate subgroup limits.
    (growMemViews(), HEAPU32)[(((infoStruct) + (52)) >> 2)] = info.subgroupMinSize;
    (growMemViews(), HEAPU32)[(((infoStruct) + (56)) >> 2)] = info.subgroupMaxSize;
    // Append all the strings together to condense into a single malloc.
    var strs = info.vendor + info.architecture + info.device + info.description;
    var strPtr = stringToNewUTF8(strs);
    var vendorLen = lengthBytesUTF8(info.vendor);
    WebGPU.setStringView(infoStruct + 4, strPtr, vendorLen);
    strPtr += vendorLen;
    var architectureLen = lengthBytesUTF8(info.architecture);
    WebGPU.setStringView(infoStruct + 12, strPtr, architectureLen);
    strPtr += architectureLen;
    var deviceLen = lengthBytesUTF8(info.device);
    WebGPU.setStringView(infoStruct + 20, strPtr, deviceLen);
    strPtr += deviceLen;
    var descriptionLen = lengthBytesUTF8(info.description);
    WebGPU.setStringView(infoStruct + 28, strPtr, descriptionLen);
    strPtr += descriptionLen;
    (growMemViews(), HEAP32)[(((infoStruct) + (36)) >> 2)] = 2;
    var adapterType = info.isFallbackAdapter ? 3 : 4;
    (growMemViews(), HEAP32)[(((infoStruct) + (40)) >> 2)] = adapterType;
    (growMemViews(), HEAPU32)[(((infoStruct) + (44)) >> 2)] = 0;
    (growMemViews(), HEAPU32)[(((infoStruct) + (48)) >> 2)] = 0;
    WebGPU.iterateExtensions(infoStruct, {
      327739: ext => {
        let configCount = 0;
        let configsPtr = 0;
        if (info.subgroupMatrixConfigs) {
          configCount = info.subgroupMatrixConfigs.length;
          configsPtr = _malloc(configCount * 20);
          for (const [i, cfg] of info.subgroupMatrixConfigs.entries()) {
            const ptr = configsPtr + i * 20;
            const componentType = WebGPU.SubgroupMatrixComponentType.indexOf(cfg.componentType);
            const resultComponentType = WebGPU.SubgroupMatrixComponentType.indexOf(cfg.resultComponentType);
            (growMemViews(), HEAP32)[((ptr) >> 2)] = componentType;
            (growMemViews(), HEAP32)[(((ptr) + (4)) >> 2)] = resultComponentType;
            (growMemViews(), HEAPU32)[(((ptr) + (8)) >> 2)] = cfg.M;
            (growMemViews(), HEAPU32)[(((ptr) + (12)) >> 2)] = cfg.N;
            (growMemViews(), HEAPU32)[(((ptr) + (16)) >> 2)] = cfg.K;
          }
        }
        (growMemViews(), HEAPU32)[(((ext) + (12)) >> 2)] = configsPtr;
        (growMemViews(), HEAPU32)[(((ext) + (8)) >> 2)] = configCount;
      }
    });
  },
  AddressMode: [ , "clamp-to-edge", "repeat", "mirror-repeat" ],
  BlendFactor: [ , "zero", "one", "src", "one-minus-src", "src-alpha", "one-minus-src-alpha", "dst", "one-minus-dst", "dst-alpha", "one-minus-dst-alpha", "src-alpha-saturated", "constant", "one-minus-constant", "src1", "one-minus-src1", "src1-alpha", "one-minus-src1-alpha" ],
  BlendOperation: [ , "add", "subtract", "reverse-subtract", "min", "max" ],
  BufferBindingType: [ , , "uniform", "storage", "read-only-storage" ],
  BufferMapState: [ , "unmapped", "pending", "mapped" ],
  CompareFunction: [ , "never", "less", "equal", "less-equal", "greater", "not-equal", "greater-equal", "always" ],
  CompilationInfoRequestStatus: [ , "success", "callback-cancelled" ],
  ComponentSwizzle: [ , "0", "1", "r", "g", "b", "a" ],
  CompositeAlphaMode: [ , "opaque", "premultiplied", "unpremultiplied", "inherit" ],
  CullMode: [ , "none", "front", "back" ],
  ErrorFilter: [ , "validation", "out-of-memory", "internal" ],
  FeatureLevel: [ , "compatibility", "core" ],
  FeatureName: {
    1: "core-features-and-limits",
    2: "depth-clip-control",
    3: "depth32float-stencil8",
    4: "texture-compression-bc",
    5: "texture-compression-bc-sliced-3d",
    6: "texture-compression-etc2",
    7: "texture-compression-astc",
    8: "texture-compression-astc-sliced-3d",
    9: "timestamp-query",
    10: "indirect-first-instance",
    11: "shader-f16",
    12: "rg11b10ufloat-renderable",
    13: "bgra8unorm-storage",
    14: "float32-filterable",
    15: "float32-blendable",
    16: "clip-distances",
    17: "dual-source-blending",
    18: "subgroups",
    19: "texture-formats-tier1",
    20: "texture-formats-tier2",
    21: "primitive-index",
    22: "texture-component-swizzle",
    23: "subgroup-size-control",
    327692: "chromium-experimental-unorm16-texture-formats",
    327729: "chromium-experimental-multi-draw-indirect",
    327732: "chromium-experimental-subgroup-matrix"
  },
  FilterMode: [ , "nearest", "linear" ],
  FrontFace: [ , "ccw", "cw" ],
  IndexFormat: [ , "uint16", "uint32" ],
  InstanceFeatureName: [ , "timed-wait-any", "shader-source-spirv", "multiple-devices-per-adapter" ],
  LoadOp: [ , "load", "clear" ],
  MipmapFilterMode: [ , "nearest", "linear" ],
  OptionalBool: [ "false", "true" ],
  PowerPreference: [ , "low-power", "high-performance" ],
  PredefinedColorSpace: [ , "srgb", "display-p3" ],
  PrimitiveTopology: [ , "point-list", "line-list", "line-strip", "triangle-list", "triangle-strip" ],
  QueryType: [ , "occlusion", "timestamp" ],
  SamplerBindingType: [ , , "filtering", "non-filtering", "comparison" ],
  Status: [ , "success", "error" ],
  StencilOperation: [ , "keep", "zero", "replace", "invert", "increment-clamp", "decrement-clamp", "increment-wrap", "decrement-wrap" ],
  StorageTextureAccess: [ , , "write-only", "read-only", "read-write" ],
  StoreOp: [ , "store", "discard" ],
  SubgroupMatrixComponentType: [ , "f32", "f16", "u32", "i32", "u8", "i8" ],
  SurfaceGetCurrentTextureStatus: [ , "success-optimal", "success-suboptimal", "timeout", "outdated", "lost", "error" ],
  TextureAspect: [ , "all", "stencil-only", "depth-only" ],
  TextureDimension: [ , "1d", "2d", "3d" ],
  TextureFormat: [ , "r8unorm", "r8snorm", "r8uint", "r8sint", "r16unorm", "r16snorm", "r16uint", "r16sint", "r16float", "rg8unorm", "rg8snorm", "rg8uint", "rg8sint", "r32float", "r32uint", "r32sint", "rg16unorm", "rg16snorm", "rg16uint", "rg16sint", "rg16float", "rgba8unorm", "rgba8unorm-srgb", "rgba8snorm", "rgba8uint", "rgba8sint", "bgra8unorm", "bgra8unorm-srgb", "rgb10a2uint", "rgb10a2unorm", "rg11b10ufloat", "rgb9e5ufloat", "rg32float", "rg32uint", "rg32sint", "rgba16unorm", "rgba16snorm", "rgba16uint", "rgba16sint", "rgba16float", "rgba32float", "rgba32uint", "rgba32sint", "stencil8", "depth16unorm", "depth24plus", "depth24plus-stencil8", "depth32float", "depth32float-stencil8", "bc1-rgba-unorm", "bc1-rgba-unorm-srgb", "bc2-rgba-unorm", "bc2-rgba-unorm-srgb", "bc3-rgba-unorm", "bc3-rgba-unorm-srgb", "bc4-r-unorm", "bc4-r-snorm", "bc5-rg-unorm", "bc5-rg-snorm", "bc6h-rgb-ufloat", "bc6h-rgb-float", "bc7-rgba-unorm", "bc7-rgba-unorm-srgb", "etc2-rgb8unorm", "etc2-rgb8unorm-srgb", "etc2-rgb8a1unorm", "etc2-rgb8a1unorm-srgb", "etc2-rgba8unorm", "etc2-rgba8unorm-srgb", "eac-r11unorm", "eac-r11snorm", "eac-rg11unorm", "eac-rg11snorm", "astc-4x4-unorm", "astc-4x4-unorm-srgb", "astc-5x4-unorm", "astc-5x4-unorm-srgb", "astc-5x5-unorm", "astc-5x5-unorm-srgb", "astc-6x5-unorm", "astc-6x5-unorm-srgb", "astc-6x6-unorm", "astc-6x6-unorm-srgb", "astc-8x5-unorm", "astc-8x5-unorm-srgb", "astc-8x6-unorm", "astc-8x6-unorm-srgb", "astc-8x8-unorm", "astc-8x8-unorm-srgb", "astc-10x5-unorm", "astc-10x5-unorm-srgb", "astc-10x6-unorm", "astc-10x6-unorm-srgb", "astc-10x8-unorm", "astc-10x8-unorm-srgb", "astc-10x10-unorm", "astc-10x10-unorm-srgb", "astc-12x10-unorm", "astc-12x10-unorm-srgb", "astc-12x12-unorm", "astc-12x12-unorm-srgb" ],
  TextureSampleType: [ , , "float", "unfilterable-float", "depth", "sint", "uint" ],
  TextureViewDimension: [ , "1d", "2d", "2d-array", "cube", "cube-array", "3d" ],
  ToneMappingMode: [ , "standard", "extended" ],
  VertexFormat: [ , "uint8", "uint8x2", "uint8x4", "sint8", "sint8x2", "sint8x4", "unorm8", "unorm8x2", "unorm8x4", "snorm8", "snorm8x2", "snorm8x4", "uint16", "uint16x2", "uint16x4", "sint16", "sint16x2", "sint16x4", "unorm16", "unorm16x2", "unorm16x4", "snorm16", "snorm16x2", "snorm16x4", "float16", "float16x2", "float16x4", "float32", "float32x2", "float32x3", "float32x4", "uint32", "uint32x2", "uint32x3", "uint32x4", "sint32", "sint32x2", "sint32x3", "sint32x4", "unorm10-10-10-2", "unorm8x4-bgra", "snorm10-10-10-2" ],
  VertexStepMode: [ , "vertex", "instance" ],
  WGSLLanguageFeatureName: [ , "readonly_and_readwrite_storage_textures", "packed_4x8_integer_dot_product", "unrestricted_pointer_parameters", "pointer_composite_access", "uniform_buffer_standard_layout", "subgroup_id", "texture_and_sampler_let", "subgroup_uniformity", "texture_formats_tier1", "linear_indexing", "immediate_address_space", "buffer_view", "swizzle_assignment", "fragment_depth" ]
};

var _emscripten_webgpu_get_device = () => {
  if (WebGPU.preinitializedDeviceId === undefined) {
    WebGPU.preinitializedDeviceId = WebGPU.importJsDevice(Module["preinitializedWebGPUDevice"]);
    // Some users depend on this keeping the device alive, so we add an
    // additional reference when we first initialize it.
    _wgpuDeviceAddRef(WebGPU.preinitializedDeviceId);
  }
  _wgpuDeviceAddRef(WebGPU.preinitializedDeviceId);
  return WebGPU.preinitializedDeviceId;
};

var emwgpuStringToInt_DeviceLostReason = {
  "undefined": 1,
  // For older browsers
  "unknown": 1,
  "destroyed": 2
};

var runtimeKeepalivePop = () => {
  runtimeKeepaliveCounter -= 1;
};

function _emwgpuAdapterRequestDevice(adapterPtr, futureId, deviceLostFutureId, devicePtr, queuePtr, descriptor) {
  futureId = bigintToI53Checked(futureId);
  deviceLostFutureId = bigintToI53Checked(deviceLostFutureId);
  var adapter = WebGPU.getJsObject(adapterPtr);
  var desc = {};
  if (descriptor) {
    var requiredFeatureCount = (growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)];
    if (requiredFeatureCount) {
      var requiredFeaturesPtr = (growMemViews(), HEAPU32)[(((descriptor) + (16)) >> 2)];
      // requiredFeaturesPtr is a pointer to an array of FeatureName which is an enum of size uint32_t
      desc["requiredFeatures"] = Array.from((growMemViews(), HEAPU32).subarray(((requiredFeaturesPtr) >> 2), ((requiredFeaturesPtr + requiredFeatureCount * 4) >> 2)), feature => WebGPU.FeatureName[feature]);
    }
    var limitsPtr = (growMemViews(), HEAPU32)[(((descriptor) + (20)) >> 2)];
    if (limitsPtr) {
      var nextInChainPtr = (growMemViews(), HEAPU32)[((limitsPtr) >> 2)];
      var requiredLimits = {};
      function setLimitU32IfDefined(name, basePtr, limitOffset, ignoreIfZero = false) {
        var ptr = basePtr + limitOffset;
        var value = (growMemViews(), HEAPU32)[((ptr) >> 2)];
        if (value != 4294967295 && (!ignoreIfZero || value != 0)) {
          requiredLimits[name] = value;
        }
      }
      function setLimitU64IfDefined(name, basePtr, limitOffset) {
        var ptr = basePtr + limitOffset;
        // Handle WGPU_LIMIT_U64_UNDEFINED.
        var limitPart1 = (growMemViews(), HEAPU32)[((ptr) >> 2)];
        var limitPart2 = (growMemViews(), HEAPU32)[(((ptr) + (4)) >> 2)];
        if (limitPart1 != 4294967295 || limitPart2 != 4294967295) {
          requiredLimits[name] = readI53FromI64(ptr);
        }
      }
      setLimitU32IfDefined("maxTextureDimension1D", limitsPtr, 4);
      setLimitU32IfDefined("maxTextureDimension2D", limitsPtr, 8);
      setLimitU32IfDefined("maxTextureDimension3D", limitsPtr, 12);
      setLimitU32IfDefined("maxTextureArrayLayers", limitsPtr, 16);
      setLimitU32IfDefined("maxBindGroups", limitsPtr, 20);
      setLimitU32IfDefined("maxBindGroupsPlusVertexBuffers", limitsPtr, 24);
      setLimitU32IfDefined("maxBindingsPerBindGroup", limitsPtr, 28);
      setLimitU32IfDefined("maxDynamicUniformBuffersPerPipelineLayout", limitsPtr, 32);
      setLimitU32IfDefined("maxDynamicStorageBuffersPerPipelineLayout", limitsPtr, 36);
      setLimitU32IfDefined("maxSampledTexturesPerShaderStage", limitsPtr, 40);
      setLimitU32IfDefined("maxSamplersPerShaderStage", limitsPtr, 44);
      setLimitU32IfDefined("maxStorageBuffersPerShaderStage", limitsPtr, 48);
      setLimitU32IfDefined("maxStorageTexturesPerShaderStage", limitsPtr, 52);
      setLimitU32IfDefined("maxUniformBuffersPerShaderStage", limitsPtr, 56);
      setLimitU32IfDefined("minUniformBufferOffsetAlignment", limitsPtr, 80);
      setLimitU32IfDefined("minStorageBufferOffsetAlignment", limitsPtr, 84);
      setLimitU64IfDefined("maxUniformBufferBindingSize", limitsPtr, 64);
      setLimitU64IfDefined("maxStorageBufferBindingSize", limitsPtr, 72);
      setLimitU32IfDefined("maxVertexBuffers", limitsPtr, 88);
      setLimitU64IfDefined("maxBufferSize", limitsPtr, 96);
      setLimitU32IfDefined("maxVertexAttributes", limitsPtr, 104);
      setLimitU32IfDefined("maxVertexBufferArrayStride", limitsPtr, 108);
      setLimitU32IfDefined("maxInterStageShaderVariables", limitsPtr, 112);
      setLimitU32IfDefined("maxColorAttachments", limitsPtr, 116);
      setLimitU32IfDefined("maxColorAttachmentBytesPerSample", limitsPtr, 120);
      setLimitU32IfDefined("maxComputeWorkgroupStorageSize", limitsPtr, 124);
      setLimitU32IfDefined("maxComputeInvocationsPerWorkgroup", limitsPtr, 128);
      setLimitU32IfDefined("maxComputeWorkgroupSizeX", limitsPtr, 132);
      setLimitU32IfDefined("maxComputeWorkgroupSizeY", limitsPtr, 136);
      setLimitU32IfDefined("maxComputeWorkgroupSizeZ", limitsPtr, 140);
      setLimitU32IfDefined("maxComputeWorkgroupsPerDimension", limitsPtr, 144);
      // Not present in all browsers. If the app requested 0, avoid passing it through so it won't cause an error.
      setLimitU32IfDefined("maxImmediateSize", limitsPtr, 148, true);
      if (nextInChainPtr !== 0) {
        var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
        var compatibilityModeLimitsPtr = nextInChainPtr;
        // If not present in the browser, don't request these, otherwise they'll cause an error.
        // (Technically, if any of these is higher than the PerShaderStage equivalent, we should
        // raise the PerShaderStage limit instead, but that's complex and apps should be able to
        // deal with that themselves.)
        if ("maxStorageBuffersInVertexStage" in GPUSupportedLimits.prototype) {
          setLimitU32IfDefined("maxStorageBuffersInVertexStage", compatibilityModeLimitsPtr, 8);
          setLimitU32IfDefined("maxStorageTexturesInVertexStage", compatibilityModeLimitsPtr, 12);
          setLimitU32IfDefined("maxStorageBuffersInFragmentStage", compatibilityModeLimitsPtr, 16);
          setLimitU32IfDefined("maxStorageTexturesInFragmentStage", compatibilityModeLimitsPtr, 20);
        }
      }
      desc["requiredLimits"] = requiredLimits;
    }
    var defaultQueuePtr = (growMemViews(), HEAPU32)[(((descriptor) + (24)) >> 2)];
    if (defaultQueuePtr) {
      var defaultQueueDesc = {
        "label": WebGPU.makeStringFromOptionalStringView(defaultQueuePtr + 4)
      };
      desc["defaultQueue"] = defaultQueueDesc;
    }
    desc["label"] = WebGPU.makeStringFromOptionalStringView(descriptor + 4);
  }
  runtimeKeepalivePush();
  // requestDevice
  WebGPU.Internals.futureInsert(futureId, adapter.requestDevice(desc).then(device => {
    runtimeKeepalivePop();
    // requestDevice fulfilled
    callUserCallback(() => {
      WebGPU.Internals.jsObjectInsert(queuePtr, device.queue);
      WebGPU.Internals.jsObjectInsert(devicePtr, device);
      // Set up device lost promise resolution.
      // Don't keepalive here, because this isn't guaranteed to ever happen.
      WebGPU.Internals.futureInsert(deviceLostFutureId, device.lost.then(info => {
        // If the runtime has exited, avoid calling callUserCallback as it
        // will print an error (e.g. if the device got freed during shutdown).
        callUserCallback(() => {
          // Unset the uncaptured error handler.
          device.onuncapturederror = ev => {};
          var sp = stackSave();
          var messagePtr = stringToUTF8OnStack(info.message);
          _emwgpuOnDeviceLostCompleted(deviceLostFutureId, emwgpuStringToInt_DeviceLostReason[info.reason], messagePtr);
          stackRestore(sp);
        });
      }));
      // Set up uncaptured error handlers.
      device.onuncapturederror = ev => {
        var type = 5;
        if (ev.error instanceof GPUValidationError) type = 2; else if (ev.error instanceof GPUOutOfMemoryError) type = 3; else if (ev.error instanceof GPUInternalError) type = 4;
        var sp = stackSave();
        var messagePtr = stringToUTF8OnStack(ev.error.message);
        _emwgpuOnUncapturedError(devicePtr, type, messagePtr);
        stackRestore(sp);
      };
      _emwgpuOnRequestDeviceCompleted(futureId, 1, devicePtr, 0);
    });
  }, ex => {
    runtimeKeepalivePop();
    // requestDevice rejected
    callUserCallback(() => {
      var sp = stackSave();
      var messagePtr = stringToUTF8OnStack(ex.message);
      _emwgpuOnRequestDeviceCompleted(futureId, 3, devicePtr, messagePtr);
      if (deviceLostFutureId) {
        _emwgpuOnDeviceLostCompleted(deviceLostFutureId, 4, messagePtr);
      }
      stackRestore(sp);
    });
  }));
}

var _emwgpuBufferDestroy = bufferPtr => {
  var buffer = WebGPU.getJsObject(bufferPtr);
  var onUnmap = WebGPU.Internals.bufferOnUnmaps[bufferPtr];
  if (onUnmap) {
    for (var i = 0; i < onUnmap.length; ++i) {
      onUnmap[i]();
    }
    delete WebGPU.Internals.bufferOnUnmaps[bufferPtr];
  }
  buffer.destroy();
};

var warnOnce = text => {
  warnOnce.shown ||= {};
  if (!warnOnce.shown[text]) {
    warnOnce.shown[text] = 1;
    if (ENVIRONMENT_IS_NODE) text = "warning: " + text;
    err(text);
  }
};

var _emwgpuBufferGetConstMappedRange = (bufferPtr, offset, size) => {
  var buffer = WebGPU.getJsObject(bufferPtr);
  if (size == -1) size = undefined;
  var mapped;
  try {
    mapped = buffer.getMappedRange(offset, size);
  } catch (ex) {
    return 0;
  }
  var data = _memalign(16, mapped.byteLength);
  (growMemViews(), HEAPU8).set(new Uint8Array(mapped), data);
  WebGPU.Internals.bufferOnUnmaps[bufferPtr].push(() => _free(data));
  return data;
};

var _emwgpuBufferGetMappedRange = (bufferPtr, offset, size) => {
  var buffer = WebGPU.getJsObject(bufferPtr);
  if (size == -1) size = undefined;
  var mapped;
  try {
    mapped = buffer.getMappedRange(offset, size);
  } catch (ex) {
    return 0;
  }
  var data = _memalign(16, mapped.byteLength);
  (growMemViews(), HEAPU8).fill(0, data, mapped.byteLength);
  WebGPU.Internals.bufferOnUnmaps[bufferPtr].push(() => {
    new Uint8Array(mapped).set((growMemViews(), HEAPU8).subarray(data, data + mapped.byteLength));
    _free(data);
  });
  return data;
};

function _emwgpuBufferMapAsync(bufferPtr, futureId, mode, offset, size) {
  futureId = bigintToI53Checked(futureId);
  mode = bigintToI53Checked(mode);
  var buffer = WebGPU.getJsObject(bufferPtr);
  WebGPU.Internals.bufferOnUnmaps[bufferPtr] = [];
  if (size == -1) size = undefined;
  runtimeKeepalivePush();
  // mapAsync
  WebGPU.Internals.futureInsert(futureId, buffer.mapAsync(mode, offset, size).then(() => {
    runtimeKeepalivePop();
    // mapAsync fulfilled
    callUserCallback(() => {
      _emwgpuOnMapAsyncCompleted(futureId, 1, 0);
    });
  }, ex => {
    runtimeKeepalivePop();
    // mapAsync rejected
    callUserCallback(() => {
      var sp = stackSave();
      var messagePtr = stringToUTF8OnStack(ex.message);
      var status = ex.name === "AbortError" ? 4 : ex.name === "OperationError" ? 3 : 0;
      _emwgpuOnMapAsyncCompleted(futureId, status, messagePtr);
      delete WebGPU.Internals.bufferOnUnmaps[bufferPtr];
    });
  }));
}

var _emwgpuBufferUnmap = bufferPtr => {
  var buffer = WebGPU.getJsObject(bufferPtr);
  var onUnmap = WebGPU.Internals.bufferOnUnmaps[bufferPtr];
  if (!onUnmap) {
    // Already unmapped
    return;
  }
  for (var i = 0; i < onUnmap.length; ++i) {
    onUnmap[i]();
  }
  delete WebGPU.Internals.bufferOnUnmaps[bufferPtr];
  buffer.unmap();
};

var _emwgpuDelete = ptr => {
  delete WebGPU.Internals.jsObjects[ptr];
};

var _emwgpuDeviceCreateBuffer = (devicePtr, descriptor, bufferPtr) => {
  var mappedAtCreation = !!((growMemViews(), HEAPU32)[(((descriptor) + (32)) >> 2)]);
  var desc = {
    "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
    "usage": (growMemViews(), HEAPU32)[(((descriptor) + (16)) >> 2)],
    "size": readI53FromI64((descriptor) + (24)),
    "mappedAtCreation": mappedAtCreation
  };
  var device = WebGPU.getJsObject(devicePtr);
  var buffer;
  try {
    buffer = device.createBuffer(desc);
  } catch (ex) {
    // The only exception should be RangeError if mapping at creation ran out of memory.
    return false;
  }
  WebGPU.Internals.jsObjectInsert(bufferPtr, buffer);
  if (mappedAtCreation) {
    WebGPU.Internals.bufferOnUnmaps[bufferPtr] = [];
  }
  return true;
};

function _emwgpuDeviceCreateComputePipelineAsync(devicePtr, futureId, descriptor, pipelinePtr) {
  futureId = bigintToI53Checked(futureId);
  var desc = WebGPU.makeComputePipelineDesc(descriptor);
  var device = WebGPU.getJsObject(devicePtr);
  runtimeKeepalivePush();
  // createComputePipelineAsync
  WebGPU.Internals.futureInsert(futureId, device.createComputePipelineAsync(desc).then(pipeline => {
    runtimeKeepalivePop();
    // createComputePipelineAsync fulfilled
    callUserCallback(() => {
      WebGPU.Internals.jsObjectInsert(pipelinePtr, pipeline);
      _emwgpuOnCreateComputePipelineCompleted(futureId, 1, pipelinePtr, 0);
    });
  }, pipelineError => {
    runtimeKeepalivePop();
    // createComputePipelineAsync rejected
    callUserCallback(() => {
      var sp = stackSave();
      var messagePtr = stringToUTF8OnStack(pipelineError.message);
      var status = pipelineError.reason === "validation" ? 3 : pipelineError.reason === "internal" ? 4 : 0;
      _emwgpuOnCreateComputePipelineCompleted(futureId, status, pipelinePtr, messagePtr);
      stackRestore(sp);
    });
  }));
}

function _emwgpuDeviceCreateRenderPipelineAsync(devicePtr, futureId, descriptor, pipelinePtr) {
  futureId = bigintToI53Checked(futureId);
  var desc = WebGPU.makeRenderPipelineDesc(descriptor);
  var device = WebGPU.getJsObject(devicePtr);
  runtimeKeepalivePush();
  // createRenderPipelineAsync
  WebGPU.Internals.futureInsert(futureId, device.createRenderPipelineAsync(desc).then(pipeline => {
    runtimeKeepalivePop();
    // createRenderPipelineAsync fulfilled
    callUserCallback(() => {
      WebGPU.Internals.jsObjectInsert(pipelinePtr, pipeline);
      _emwgpuOnCreateRenderPipelineCompleted(futureId, 1, pipelinePtr, 0);
    });
  }, pipelineError => {
    runtimeKeepalivePop();
    // createRenderPipelineAsync rejected
    callUserCallback(() => {
      var sp = stackSave();
      var messagePtr = stringToUTF8OnStack(pipelineError.message);
      var status = pipelineError.reason === "validation" ? 3 : pipelineError.reason === "internal" ? 4 : 0;
      _emwgpuOnCreateRenderPipelineCompleted(futureId, status, pipelinePtr, messagePtr);
      stackRestore(sp);
    });
  }));
}

var _emwgpuDeviceCreateShaderModule = (devicePtr, descriptor, shaderModulePtr) => {
  var nextInChainPtr = (growMemViews(), HEAPU32)[((descriptor) >> 2)];
  var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
  var desc = {
    "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
    "code": ""
  };
  switch (sType) {
   case 2:
    {
      desc["code"] = WebGPU.makeStringFromStringView(nextInChainPtr + 8);
      break;
    }
  }
  var device = WebGPU.getJsObject(devicePtr);
  WebGPU.Internals.jsObjectInsert(shaderModulePtr, device.createShaderModule(desc));
};

var _emwgpuDeviceDestroy = devicePtr => {
  const device = WebGPU.getJsObject(devicePtr);
  // Remove the onuncapturederror handler which holds a pointer to the WGPUDevice.
  device.onuncapturederror = null;
  device.destroy();
};

function _emwgpuDevicePopErrorScope(devicePtr, futureId) {
  futureId = bigintToI53Checked(futureId);
  var device = WebGPU.getJsObject(devicePtr);
  runtimeKeepalivePush();
  // popErrorScope
  WebGPU.Internals.futureInsert(futureId, device.popErrorScope().then(gpuError => {
    runtimeKeepalivePop();
    // popErrorScope fulfilled
    callUserCallback(() => {
      var type = 5;
      if (!gpuError) type = 1; else if (gpuError instanceof GPUValidationError) type = 2; else if (gpuError instanceof GPUOutOfMemoryError) type = 3; else if (gpuError instanceof GPUInternalError) type = 4;
      var sp = stackSave();
      var messagePtr = gpuError ? stringToUTF8OnStack(gpuError.message) : 0;
      _emwgpuOnPopErrorScopeCompleted(futureId, 1, type, messagePtr);
      stackRestore(sp);
    });
  }, ex => {
    runtimeKeepalivePop();
    // popErrorScope rejected
    callUserCallback(() => {
      var sp = stackSave();
      var messagePtr = stringToUTF8OnStack(ex.message);
      _emwgpuOnPopErrorScopeCompleted(futureId, 1, 5, messagePtr);
      stackRestore(sp);
    });
  }));
}

function _emwgpuInstanceRequestAdapter(instancePtr, futureId, options, adapterPtr) {
  futureId = bigintToI53Checked(futureId);
  var opts;
  if (options) {
    opts = {
      "featureLevel": WebGPU.FeatureLevel[(growMemViews(), HEAP32)[(((options) + (4)) >> 2)]],
      "powerPreference": WebGPU.PowerPreference[(growMemViews(), HEAP32)[(((options) + (8)) >> 2)]],
      "forceFallbackAdapter": !!((growMemViews(), HEAPU32)[(((options) + (12)) >> 2)])
    };
    var nextInChainPtr = (growMemViews(), HEAPU32)[((options) >> 2)];
    if (nextInChainPtr !== 0) {
      var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
      var webxrOptions = nextInChainPtr;
      opts.xrCompatible = !!((growMemViews(), HEAPU32)[(((webxrOptions) + (8)) >> 2)]);
    }
  }
  if (!("gpu" in navigator)) {
    var sp = stackSave();
    var messagePtr = stringToUTF8OnStack("WebGPU not available on this browser (navigator.gpu is not available)");
    _emwgpuOnRequestAdapterCompleted(futureId, 3, adapterPtr, messagePtr);
    stackRestore(sp);
    return;
  }
  runtimeKeepalivePush();
  // requestAdapter
  WebGPU.Internals.futureInsert(futureId, navigator.gpu.requestAdapter(opts).then(adapter => {
    runtimeKeepalivePop();
    // requestAdapter fulfilled
    callUserCallback(() => {
      if (adapter) {
        WebGPU.Internals.jsObjectInsert(adapterPtr, adapter);
        _emwgpuOnRequestAdapterCompleted(futureId, 1, adapterPtr, 0);
      } else {
        var sp = stackSave();
        var messagePtr = stringToUTF8OnStack("WebGPU not available on this browser (requestAdapter returned null)");
        _emwgpuOnRequestAdapterCompleted(futureId, 3, adapterPtr, messagePtr);
        stackRestore(sp);
      }
    });
  }, ex => {
    runtimeKeepalivePop();
    // requestAdapter rejected
    callUserCallback(() => {
      var sp = stackSave();
      var messagePtr = stringToUTF8OnStack(ex.message);
      _emwgpuOnRequestAdapterCompleted(futureId, 4, adapterPtr, messagePtr);
      stackRestore(sp);
    });
  }));
}

function _emwgpuQueueOnSubmittedWorkDone(queuePtr, futureId) {
  futureId = bigintToI53Checked(futureId);
  var queue = WebGPU.getJsObject(queuePtr);
  runtimeKeepalivePush();
  // onSubmittedWorkDone
  WebGPU.Internals.futureInsert(futureId, queue.onSubmittedWorkDone().then(() => {
    runtimeKeepalivePop();
    // onSubmittedWorkDone fulfilled (assumed not to reject)
    callUserCallback(() => {
      _emwgpuOnWorkDoneCompleted(futureId, 1);
    });
  }));
}

var _emwgpuSetLabel = (ptr, data, length) => {
  var obj = WebGPU.getJsObject(ptr);
  obj.label = UTF8ToString(data, length);
};

var emwgpuStringToInt_CompilationMessageType = {
  "error": 1,
  "warning": 2,
  "info": 3
};

function _emwgpuShaderModuleGetCompilationInfo(shaderModulePtr, futureId, compilationInfoPtr) {
  futureId = bigintToI53Checked(futureId);
  var shaderModule = WebGPU.getJsObject(shaderModulePtr);
  runtimeKeepalivePush();
  // getCompilationInfo
  WebGPU.Internals.futureInsert(futureId, shaderModule.getCompilationInfo().then(compilationInfo => {
    runtimeKeepalivePop();
    // getCompilationInfo fulfilled (assumed not to reject)
    callUserCallback(() => {
      const messageCount = compilationInfo.messages.length;
      (growMemViews(), HEAPU32)[(((compilationInfoPtr) + (4)) >> 2)] = messageCount;
      // If there are messages, allocate and initialize them.
      // TODO(crbug.com/377760848): This giant if-block makes the function hard to read. See if
      // there's a way to factor out the initialization of compilationInfoPtr without increasing
      // code size significantly.
      if (messageCount) {
        // Calculate the total length of strings and offsets here to malloc them
        // all at once. Note that we start at 1 instead of 0 for the total size
        // to ensure there's enough space for the null terminator that is always
        // added by stringToUTF8.
        var totalMessagesSize = 1;
        var messageLengths = [];
        for (var i = 0; i < messageCount; ++i) {
          var messageLength = lengthBytesUTF8(compilationInfo.messages[i].message);
          totalMessagesSize += messageLength;
          messageLengths.push(messageLength);
        }
        var messagesPtr = _malloc(totalMessagesSize);
        // Allocate space for all WGPUCompilationMessage values.
        var compilationMessagesPtr = _malloc(48 * messageCount);
        (growMemViews(), HEAPU32)[(((compilationInfoPtr) + (8)) >> 2)] = compilationMessagesPtr;
        // Allocate space for all WGPUDawnCompilationMessageUtf16 values.
        var utf16sPtr = _malloc(32 * messageCount);
        // Fill in the arrays and link the pointers.
        for (var i = 0; i < messageCount; ++i) {
          var compilationMessage = compilationInfo.messages[i];
          var compilationMessagePtr = compilationMessagesPtr + 48 * i;
          var utf16Ptr = utf16sPtr + 32 * i;
          // Write out the values to the CompilationMessage.
          WebGPU.setStringView(compilationMessagePtr + 4, messagesPtr, messageLengths[i]);
          // TODO(crbug.com/435488557): Convert JavaScript's UTF-16-code-unit offsets to
          // UTF-8-code-unit offsets. https://github.com/webgpu-native/webgpu-headers/issues/246
          (growMemViews(), HEAPU32)[((compilationMessagePtr) >> 2)] = utf16Ptr;
          (growMemViews(), HEAP32)[(((compilationMessagePtr) + (12)) >> 2)] = emwgpuStringToInt_CompilationMessageType[compilationMessage.type];
          (growMemViews(), HEAP64)[(((compilationMessagePtr) + (16)) >> 3)] = BigInt(compilationMessage.lineNum);
          (growMemViews(), HEAP64)[(((compilationMessagePtr) + (24)) >> 3)] = BigInt(compilationMessage.linePos);
          (growMemViews(), HEAP64)[(((compilationMessagePtr) + (32)) >> 3)] = BigInt(compilationMessage.offset);
          (growMemViews(), HEAP64)[(((compilationMessagePtr) + (40)) >> 3)] = BigInt(compilationMessage.length);
          (growMemViews(), HEAPU32)[((utf16Ptr) >> 2)] = 0;
          (growMemViews(), HEAP32)[(((utf16Ptr) + (4)) >> 2)] = 327743;
          (growMemViews(), HEAP64)[(((utf16Ptr) + (8)) >> 3)] = BigInt(compilationMessage.linePos);
          (growMemViews(), HEAP64)[(((utf16Ptr) + (16)) >> 3)] = BigInt(compilationMessage.offset);
          (growMemViews(), HEAP64)[(((utf16Ptr) + (24)) >> 3)] = BigInt(compilationMessage.length);
          // Write the string out to the allocated buffer. Note we have to add 1
          // to the length of the string to ensure enough space for the null
          // terminator. However, we only increment the pointer by the exact
          // length so we overwrite the null terminators except for the last one.
          stringToUTF8(compilationMessage.message, messagesPtr, messageLengths[i] + 1);
          messagesPtr += messageLengths[i];
        }
      }
      _emwgpuOnCompilationInfoCompleted(futureId, 1, compilationInfoPtr);
    });
  }, () => {
    abort("Unexpected failure in GPUShaderModule.getCompilationInfo().");
  }));
}

var _emwgpuWaitAny = (futurePtr, futureCount, timeoutMSPtr) => {
  abort("TODO: Implement asyncify-free WaitAny for timeout=0");
};

var ENV = {};

var getExecutableName = () => thisProgram;

var getEnvStrings = () => {
  if (!getEnvStrings.strings) {
    // Default values.
    var lang = (globalThis.navigator?.language ?? "C").replace("-", "_") + ".UTF-8";
    var env = {
      "USER": "web_user",
      "LOGNAME": "web_user",
      "PATH": "/",
      "PWD": "/",
      "HOME": "/home/web_user",
      "LANG": lang,
      "_": getExecutableName()
    };
    // Apply the user-provided values, if any.
    for (var x in ENV) {
      // x is a key in ENV; if ENV[x] is undefined, that means it was
      // explicitly set to be so. We allow user code to do that to
      // force variables with default values to remain unset.
      if (ENV[x] === undefined) delete env[x]; else env[x] = ENV[x];
    }
    var strings = [];
    for (var x in env) {
      strings.push(`${x}=${env[x]}`);
    }
    getEnvStrings.strings = strings;
  }
  return getEnvStrings.strings;
};

function _environ_get(__environ, environ_buf) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(30, 0, 1, __environ, environ_buf);
  var bufSize = 0;
  var envp = 0;
  for (var string of getEnvStrings()) {
    var ptr = environ_buf + bufSize;
    (growMemViews(), HEAPU32)[(((__environ) + (envp)) >> 2)] = ptr;
    bufSize += stringToUTF8(string, ptr, Infinity) + 1;
    envp += 4;
  }
  return 0;
}

function _environ_sizes_get(penviron_count, penviron_buf_size) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(31, 0, 1, penviron_count, penviron_buf_size);
  var strings = getEnvStrings();
  (growMemViews(), HEAPU32)[((penviron_count) >> 2)] = strings.length;
  var bufSize = 0;
  for (var string of strings) {
    bufSize += lengthBytesUTF8(string) + 1;
  }
  (growMemViews(), HEAPU32)[((penviron_buf_size) >> 2)] = bufSize;
  return 0;
}

function _fd_close(fd) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(32, 0, 1, fd);
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    FS.close(stream);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

const __WASI_FILETYPE_CHARACTER_DEVICE = 2;

const __WASI_FILETYPE_DIRECTORY = 3;

const __WASI_FILETYPE_REGULAR_FILE = 4;

const __WASI_FILETYPE_SYMBOLIC_LINK = 7;

function _fd_fdstat_get(fd, pbuf) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(33, 0, 1, fd, pbuf);
  try {
    var rightsBase = 0;
    var rightsInheriting = 0;
    var flags = 0;
    {
      var stream = SYSCALLS.getStreamFromFD(fd);
      // All character devices are terminals (other things a Linux system would
      // assume is a character device, like the mouse, we have special APIs for).
      var type = stream.tty ? __WASI_FILETYPE_CHARACTER_DEVICE : FS.isDir(stream.mode) ? __WASI_FILETYPE_DIRECTORY : FS.isLink(stream.mode) ? __WASI_FILETYPE_SYMBOLIC_LINK : __WASI_FILETYPE_REGULAR_FILE;
    }
    (growMemViews(), HEAP8)[pbuf] = type;
    (growMemViews(), HEAP16)[(((pbuf) + (2)) >> 1)] = flags;
    (growMemViews(), HEAP64)[(((pbuf) + (8)) >> 3)] = BigInt(rightsBase);
    (growMemViews(), HEAP64)[(((pbuf) + (16)) >> 3)] = BigInt(rightsInheriting);
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

const EWOULDBLOCK = 6;

/** @param {number=} offset */ var doReadv = (stream, iov, iovcnt, offset) => {
  var ret = 0;
  for (var i = 0; i < iovcnt; i++) {
    var ptr = (growMemViews(), HEAPU32)[((iov) >> 2)];
    var len = (growMemViews(), HEAPU32)[(((iov) + (4)) >> 2)];
    iov += 8;
    try {
      var curr = FS.read(stream, (growMemViews(), HEAP8), ptr, len, offset);
    } catch (e) {
      // On a non-blocking stream a subsequent read may would-block after we
      // already gathered data. POSIX readv is a single gather-read: return
      // what we have rather than failing the whole call.
      if (ret > 0 && e instanceof FS.ErrnoError && (e.errno == EAGAIN || e.errno == EWOULDBLOCK)) {
        break;
      }
      throw e;
    }
    if (curr < 0) return -1;
    ret += curr;
    if (curr < len) break;
    // nothing more to read
    if (typeof offset !== "undefined") {
      offset += curr;
    }
  }
  return ret;
};

function _fd_pread(fd, iov, iovcnt, offset, pnum) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(34, 0, 1, fd, iov, iovcnt, offset, pnum);
  offset = bigintToI53Checked(offset);
  try {
    if (isNaN(offset)) return EFBIG;
    var stream = SYSCALLS.getStreamFromFD(fd);
    var num = doReadv(stream, iov, iovcnt, offset);
    (growMemViews(), HEAPU32)[((pnum) >> 2)] = num;
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

/** @param {number=} offset */ var doWritev = (stream, iov, iovcnt, offset) => {
  // Gather all iovecs into one contiguous buffer and issue a single
  // FS.write, matching POSIX writev's single gather-write semantics (as
  // __syscall_sendmsg already does). Per-iovec writes fragment a stream
  // socket send into multiple segments, breaking stream byte semantics.
  if (iovcnt == 1) {
    // Single iovec: write directly from HEAP8, no gather buffer needed.
    return FS.write(stream, (growMemViews(), HEAP8), (growMemViews(), HEAPU32)[((iov) >> 2)], (growMemViews(), 
    HEAPU32)[(((iov) + (4)) >> 2)], offset);
  }
  var total = 0;
  for (var i = 0, p = iov; i < iovcnt; i++, p += 8) {
    total += (growMemViews(), HEAPU32)[(((p) + (4)) >> 2)];
  }
  var view = new Uint8Array(total);
  var voff = 0;
  for (var i = 0; i < iovcnt; i++, iov += 8) {
    var ptr = (growMemViews(), HEAPU32)[((iov) >> 2)];
    var len = (growMemViews(), HEAPU32)[(((iov) + (4)) >> 2)];
    view.set((growMemViews(), HEAPU8).subarray(ptr, ptr + len), voff);
    voff += len;
  }
  return FS.write(stream, view, 0, total, offset);
};

function _fd_pwrite(fd, iov, iovcnt, offset, pnum) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(35, 0, 1, fd, iov, iovcnt, offset, pnum);
  offset = bigintToI53Checked(offset);
  try {
    if (isNaN(offset)) return EFBIG;
    var stream = SYSCALLS.getStreamFromFD(fd);
    var num = doWritev(stream, iov, iovcnt, offset);
    (growMemViews(), HEAPU32)[((pnum) >> 2)] = num;
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

function _fd_read(fd, iov, iovcnt, pnum) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(36, 0, 1, fd, iov, iovcnt, pnum);
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    var num = doReadv(stream, iov, iovcnt);
    (growMemViews(), HEAPU32)[((pnum) >> 2)] = num;
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

function _fd_seek(fd, offset, whence, newOffset) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(37, 0, 1, fd, offset, whence, newOffset);
  offset = bigintToI53Checked(offset);
  try {
    if (isNaN(offset)) return EFBIG;
    var stream = SYSCALLS.getStreamFromFD(fd);
    FS.llseek(stream, offset, whence);
    (growMemViews(), HEAP64)[((newOffset) >> 3)] = BigInt(stream.position);
    if (stream.getdents && !offset && whence === SEEK_SET) stream.getdents = null;
    // reset readdir state
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

function _fd_sync(fd) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(38, 0, 2, fd);
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    var rtn = stream.stream_ops?.fsync?.(stream);
    return new Promise(resolve => {
      var mount = stream.node.mount;
      if (mount?.type.syncfs) {
        mount.type.syncfs(mount, false, err => resolve(err ? EIO : 0));
      } else {
        resolve(rtn);
      }
    });
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

function _fd_write(fd, iov, iovcnt, pnum) {
  if (ENVIRONMENT_IS_PTHREAD) return proxyToMainThread(39, 0, 1, fd, iov, iovcnt, pnum);
  try {
    var stream = SYSCALLS.getStreamFromFD(fd);
    var num = doWritev(stream, iov, iovcnt);
    (growMemViews(), HEAPU32)[((pnum) >> 2)] = num;
    return 0;
  } catch (e) {
    if (typeof FS === "undefined" || !(e.name === "ErrnoError")) throw e;
    return e.errno;
  }
}

function _opus_encode_float(...args) {
  abort("missing function: opus_encode_float");
}

_opus_encode_float.stub = true;

function _opus_encoder_create(...args) {
  abort("missing function: opus_encoder_create");
}

_opus_encoder_create.stub = true;

function _opus_encoder_ctl(...args) {
  abort("missing function: opus_encoder_ctl");
}

_opus_encoder_ctl.stub = true;

function _opus_encoder_destroy(...args) {
  abort("missing function: opus_encoder_destroy");
}

_opus_encoder_destroy.stub = true;

function _opus_multistream_decode_float(...args) {
  abort("missing function: opus_multistream_decode_float");
}

_opus_multistream_decode_float.stub = true;

function _opus_multistream_decoder_create(...args) {
  abort("missing function: opus_multistream_decoder_create");
}

_opus_multistream_decoder_create.stub = true;

function _opus_multistream_decoder_ctl(...args) {
  abort("missing function: opus_multistream_decoder_ctl");
}

_opus_multistream_decoder_ctl.stub = true;

function _opus_multistream_decoder_destroy(...args) {
  abort("missing function: opus_multistream_decoder_destroy");
}

_opus_multistream_decoder_destroy.stub = true;

function _opus_repacketizer_cat(...args) {
  abort("missing function: opus_repacketizer_cat");
}

_opus_repacketizer_cat.stub = true;

function _opus_repacketizer_create(...args) {
  abort("missing function: opus_repacketizer_create");
}

_opus_repacketizer_create.stub = true;

function _opus_repacketizer_destroy(...args) {
  abort("missing function: opus_repacketizer_destroy");
}

_opus_repacketizer_destroy.stub = true;

function _opus_repacketizer_init(...args) {
  abort("missing function: opus_repacketizer_init");
}

_opus_repacketizer_init.stub = true;

function _opus_repacketizer_out(...args) {
  abort("missing function: opus_repacketizer_out");
}

_opus_repacketizer_out.stub = true;

function _opus_strerror(...args) {
  abort("missing function: opus_strerror");
}

_opus_strerror.stub = true;

var _random_get = (buffer, size) => randomFill((growMemViews(), HEAPU8).subarray(buffer, buffer + size));

var emwgpuStringToInt_FeatureName = {
  "core-features-and-limits": 1,
  "depth-clip-control": 2,
  "depth32float-stencil8": 3,
  "texture-compression-bc": 4,
  "texture-compression-bc-sliced-3d": 5,
  "texture-compression-etc2": 6,
  "texture-compression-astc": 7,
  "texture-compression-astc-sliced-3d": 8,
  "timestamp-query": 9,
  "indirect-first-instance": 10,
  "shader-f16": 11,
  "rg11b10ufloat-renderable": 12,
  "bgra8unorm-storage": 13,
  "float32-filterable": 14,
  "float32-blendable": 15,
  "clip-distances": 16,
  "dual-source-blending": 17,
  "subgroups": 18,
  "texture-formats-tier1": 19,
  "texture-formats-tier2": 20,
  "primitive-index": 21,
  "texture-component-swizzle": 22,
  "subgroup-size-control": 23,
  "chromium-experimental-unorm16-texture-formats": 327692,
  "chromium-experimental-multi-draw-indirect": 327729,
  "chromium-experimental-subgroup-matrix": 327732
};

var _wgpuAdapterGetFeatures = (adapterPtr, supportedFeatures) => {
  var adapter = WebGPU.getJsObject(adapterPtr);
  // Always allocate enough space for all the features, though some may be unused.
  var featuresPtr = _malloc(adapter.features.size * 4);
  var offset = 0;
  var numFeatures = 0;
  for (const feature of adapter.features) {
    var featureEnumValue = emwgpuStringToInt_FeatureName[feature];
    if (featureEnumValue >= 0) {
      (growMemViews(), HEAP32)[(((featuresPtr) + (offset)) >> 2)] = featureEnumValue;
      offset += 4;
      numFeatures++;
    }
  }
  (growMemViews(), HEAPU32)[(((supportedFeatures) + (4)) >> 2)] = featuresPtr;
  (growMemViews(), HEAPU32)[((supportedFeatures) >> 2)] = numFeatures;
};

var _wgpuAdapterGetInfo = (adapterPtr, info) => {
  var adapter = WebGPU.getJsObject(adapterPtr);
  WebGPU.fillAdapterInfoStruct(adapter.info, info);
  return 1;
};

var _wgpuAdapterGetLimits = (adapterPtr, limitsOutPtr) => {
  var adapter = WebGPU.getJsObject(adapterPtr);
  WebGPU.fillLimitStruct(adapter.limits, limitsOutPtr);
  return 1;
};

var _wgpuAdapterHasFeature = (adapterPtr, featureEnumValue) => {
  var adapter = WebGPU.getJsObject(adapterPtr);
  return adapter.features.has(WebGPU.FeatureName[featureEnumValue]);
};

function _wgpuAdapterPropertiesMemoryHeapsFreeMembers(...args) {
  abort("missing function: wgpuAdapterPropertiesMemoryHeapsFreeMembers");
}

_wgpuAdapterPropertiesMemoryHeapsFreeMembers.stub = true;

function _wgpuBufferGetSize(bufferPtr) {
  var ret = ((() => {
    var buffer = WebGPU.getJsObject(bufferPtr);
    // 64-bit
    return buffer.size;
  }))();
  return BigInt(ret);
}

function _wgpuBufferGetUsage(bufferPtr) {
  var ret = ((() => {
    var buffer = WebGPU.getJsObject(bufferPtr);
    return buffer.usage;
  }))();
  return BigInt(ret);
}

var _wgpuCommandEncoderBeginComputePass = (encoderPtr, descriptor) => {
  var desc;
  if (descriptor) {
    desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "timestampWrites": WebGPU.makePassTimestampWrites((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)])
    };
  }
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var ptr = _emwgpuCreateComputePassEncoder(0);
  WebGPU.Internals.jsObjectInsert(ptr, commandEncoder.beginComputePass(desc));
  return ptr;
};

var _wgpuCommandEncoderBeginRenderPass = (encoderPtr, descriptor) => {
  function makeColorAttachment(caPtr) {
    var viewPtr = (growMemViews(), HEAPU32)[(((caPtr) + (4)) >> 2)];
    if (viewPtr === 0) {
      // Null `view` means no attachment in this slot.
      return undefined;
    }
    var depthSlice = (growMemViews(), HEAPU32)[(((caPtr) + (8)) >> 2)];
    if (depthSlice == 4294967295) depthSlice = undefined;
    return {
      "view": WebGPU.getJsObject(viewPtr),
      "depthSlice": depthSlice,
      "resolveTarget": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((caPtr) + (12)) >> 2)]),
      "clearValue": WebGPU.makeColor(caPtr + 24),
      "loadOp": WebGPU.LoadOp[(growMemViews(), HEAP32)[(((caPtr) + (16)) >> 2)]],
      "storeOp": WebGPU.StoreOp[(growMemViews(), HEAP32)[(((caPtr) + (20)) >> 2)]]
    };
  }
  function makeColorAttachments(count, caPtr) {
    var attachments = [];
    for (var i = 0; i < count; ++i) {
      attachments.push(makeColorAttachment(caPtr + 56 * i));
    }
    return attachments;
  }
  function makeDepthStencilAttachment(dsaPtr) {
    if (dsaPtr === 0) return undefined;
    return {
      "view": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((dsaPtr) + (4)) >> 2)]),
      "depthClearValue": (growMemViews(), HEAPF32)[(((dsaPtr) + (16)) >> 2)],
      "depthLoadOp": WebGPU.LoadOp[(growMemViews(), HEAP32)[(((dsaPtr) + (8)) >> 2)]],
      "depthStoreOp": WebGPU.StoreOp[(growMemViews(), HEAP32)[(((dsaPtr) + (12)) >> 2)]],
      "depthReadOnly": !!((growMemViews(), HEAPU32)[(((dsaPtr) + (20)) >> 2)]),
      "stencilClearValue": (growMemViews(), HEAPU32)[(((dsaPtr) + (32)) >> 2)],
      "stencilLoadOp": WebGPU.LoadOp[(growMemViews(), HEAP32)[(((dsaPtr) + (24)) >> 2)]],
      "stencilStoreOp": WebGPU.StoreOp[(growMemViews(), HEAP32)[(((dsaPtr) + (28)) >> 2)]],
      "stencilReadOnly": !!((growMemViews(), HEAPU32)[(((dsaPtr) + (36)) >> 2)])
    };
  }
  function makeRenderPassDescriptor(descriptor) {
    var nextInChainPtr = (growMemViews(), HEAPU32)[((descriptor) >> 2)];
    var maxDrawCount = undefined;
    if (nextInChainPtr !== 0) {
      var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
      var renderPassMaxDrawCount = nextInChainPtr;
      // Note: The user could have passed a really huge value here, which is technically valid in
      // C but will not be allowed by WebGPU in JS because of [EnforceRange]. We intentionally
      // ignore that case because it's not useful - apps can just pick a smaller maxDrawCount.
      maxDrawCount = readI53FromI64((renderPassMaxDrawCount) + (8));
    }
    var desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "colorAttachments": makeColorAttachments((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)], (growMemViews(), 
      HEAPU32)[(((descriptor) + (16)) >> 2)]),
      "depthStencilAttachment": makeDepthStencilAttachment((growMemViews(), HEAPU32)[(((descriptor) + (20)) >> 2)]),
      "occlusionQuerySet": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((descriptor) + (24)) >> 2)]),
      "timestampWrites": WebGPU.makePassTimestampWrites((growMemViews(), HEAPU32)[(((descriptor) + (28)) >> 2)]),
      "maxDrawCount": maxDrawCount
    };
    return desc;
  }
  var desc = makeRenderPassDescriptor(descriptor);
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var ptr = _emwgpuCreateRenderPassEncoder(0);
  WebGPU.Internals.jsObjectInsert(ptr, commandEncoder.beginRenderPass(desc));
  return ptr;
};

function _wgpuCommandEncoderClearBuffer(encoderPtr, bufferPtr, offset, size) {
  offset = bigintToI53Checked(offset);
  size = bigintToI53Checked(size);
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  if (size == -1) size = undefined;
  var buffer = WebGPU.getJsObject(bufferPtr);
  commandEncoder.clearBuffer(buffer, offset, size);
}

function _wgpuCommandEncoderCopyBufferToBuffer(encoderPtr, srcPtr, srcOffset, dstPtr, dstOffset, size) {
  srcOffset = bigintToI53Checked(srcOffset);
  dstOffset = bigintToI53Checked(dstOffset);
  size = bigintToI53Checked(size);
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var src = WebGPU.getJsObject(srcPtr);
  var dst = WebGPU.getJsObject(dstPtr);
  commandEncoder.copyBufferToBuffer(src, srcOffset, dst, dstOffset, size);
}

var _wgpuCommandEncoderCopyBufferToTexture = (encoderPtr, srcPtr, dstPtr, copySizePtr) => {
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var copySize = WebGPU.makeExtent3D(copySizePtr);
  commandEncoder.copyBufferToTexture(WebGPU.makeTexelCopyBufferInfo(srcPtr), WebGPU.makeTexelCopyTextureInfo(dstPtr), copySize);
};

var _wgpuCommandEncoderCopyTextureToBuffer = (encoderPtr, srcPtr, dstPtr, copySizePtr) => {
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var copySize = WebGPU.makeExtent3D(copySizePtr);
  commandEncoder.copyTextureToBuffer(WebGPU.makeTexelCopyTextureInfo(srcPtr), WebGPU.makeTexelCopyBufferInfo(dstPtr), copySize);
};

var _wgpuCommandEncoderCopyTextureToTexture = (encoderPtr, srcPtr, dstPtr, copySizePtr) => {
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var copySize = WebGPU.makeExtent3D(copySizePtr);
  commandEncoder.copyTextureToTexture(WebGPU.makeTexelCopyTextureInfo(srcPtr), WebGPU.makeTexelCopyTextureInfo(dstPtr), copySize);
};

var _wgpuCommandEncoderFinish = (encoderPtr, descriptor) => {
  // TODO: Use the descriptor.
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var ptr = _emwgpuCreateCommandBuffer(0);
  WebGPU.Internals.jsObjectInsert(ptr, commandEncoder.finish());
  return ptr;
};

function _wgpuCommandEncoderInjectValidationError(...args) {
  abort("missing function: wgpuCommandEncoderInjectValidationError");
}

_wgpuCommandEncoderInjectValidationError.stub = true;

var _wgpuCommandEncoderInsertDebugMarker = (encoderPtr, markerLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.insertDebugMarker(WebGPU.makeStringFromStringView(markerLabelPtr));
};

var _wgpuCommandEncoderPopDebugGroup = encoderPtr => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.popDebugGroup();
};

var _wgpuCommandEncoderPushDebugGroup = (encoderPtr, groupLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.pushDebugGroup(WebGPU.makeStringFromStringView(groupLabelPtr));
};

function _wgpuCommandEncoderResolveQuerySet(encoderPtr, querySetPtr, firstQuery, queryCount, destinationPtr, destinationOffset) {
  destinationOffset = bigintToI53Checked(destinationOffset);
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var querySet = WebGPU.getJsObject(querySetPtr);
  var destination = WebGPU.getJsObject(destinationPtr);
  commandEncoder.resolveQuerySet(querySet, firstQuery, queryCount, destination, destinationOffset);
}

var _wgpuCommandEncoderWriteTimestamp = (encoderPtr, querySetPtr, queryIndex) => {
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var querySet = WebGPU.getJsObject(querySetPtr);
  commandEncoder.writeTimestamp(querySet, queryIndex);
};

var _wgpuComputePassEncoderDispatchWorkgroups = (passPtr, x, y, z) => {
  var pass = WebGPU.getJsObject(passPtr);
  pass.dispatchWorkgroups(x, y, z);
};

function _wgpuComputePassEncoderDispatchWorkgroupsIndirect(passPtr, indirectBufferPtr, indirectOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  var pass = WebGPU.getJsObject(passPtr);
  pass.dispatchWorkgroupsIndirect(indirectBuffer, indirectOffset);
}

var _wgpuComputePassEncoderEnd = passPtr => {
  var pass = WebGPU.getJsObject(passPtr);
  pass.end();
};

var _wgpuComputePassEncoderInsertDebugMarker = (encoderPtr, markerLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.insertDebugMarker(WebGPU.makeStringFromStringView(markerLabelPtr));
};

var _wgpuComputePassEncoderPopDebugGroup = encoderPtr => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.popDebugGroup();
};

var _wgpuComputePassEncoderPushDebugGroup = (encoderPtr, groupLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.pushDebugGroup(WebGPU.makeStringFromStringView(groupLabelPtr));
};

var _wgpuComputePassEncoderSetBindGroup = (passPtr, groupIndex, groupPtr, dynamicOffsetCount, dynamicOffsetsPtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var group = WebGPU.getJsObject(groupPtr);
  if (dynamicOffsetCount == 0) {
    pass.setBindGroup(groupIndex, group);
  } else {
    pass.setBindGroup(groupIndex, group, (growMemViews(), HEAPU32), ((dynamicOffsetsPtr) >> 2), dynamicOffsetCount);
  }
};

var _wgpuComputePassEncoderSetImmediates = (passPtr, offset, data, size) => {
  var pass = WebGPU.getJsObject(passPtr);
  // There is a size limitation for ArrayBufferView. Work around by passing in a subarray
  // instead of the whole heap. crbug.com/1201109
  var subarray = (growMemViews(), HEAPU8).subarray(data, data + size);
  pass.setImmediates(offset, subarray, 0, size);
};

var _wgpuComputePassEncoderSetPipeline = (passPtr, pipelinePtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var pipeline = WebGPU.getJsObject(pipelinePtr);
  pass.setPipeline(pipeline);
};

function _wgpuComputePassEncoderSetResourceTable(...args) {
  abort("missing function: wgpuComputePassEncoderSetResourceTable");
}

_wgpuComputePassEncoderSetResourceTable.stub = true;

var _wgpuComputePassEncoderWriteTimestamp = (encoderPtr, querySetPtr, queryIndex) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  var querySet = WebGPU.getJsObject(querySetPtr);
  encoder.writeTimestamp(querySet, queryIndex);
};

var _wgpuComputePipelineGetBindGroupLayout = (pipelinePtr, groupIndex) => {
  var pipeline = WebGPU.getJsObject(pipelinePtr);
  var ptr = _emwgpuCreateBindGroupLayout(0);
  WebGPU.Internals.jsObjectInsert(ptr, pipeline.getBindGroupLayout(groupIndex));
  return ptr;
};

function _wgpuDawnWireClientTextureRelease(...args) {
  abort("missing function: wgpuDawnWireClientTextureRelease");
}

_wgpuDawnWireClientTextureRelease.stub = true;

var _wgpuDeviceCreateBindGroup = (devicePtr, descriptor) => {
  function makeEntry(entryPtr) {
    var bufferPtr = (growMemViews(), HEAPU32)[(((entryPtr) + (8)) >> 2)];
    var samplerPtr = (growMemViews(), HEAPU32)[(((entryPtr) + (32)) >> 2)];
    var textureViewPtr = (growMemViews(), HEAPU32)[(((entryPtr) + (36)) >> 2)];
    var externalTexturePtr = 0;
    WebGPU.iterateExtensions(entryPtr, {
      14: ptr => {
        externalTexturePtr = (growMemViews(), HEAPU32)[(((ptr) + (8)) >> 2)];
      }
    });
    var resource;
    if (bufferPtr) {
      // Note the sentinel UINT64_MAX will be read as -1.
      var size = readI53FromI64((entryPtr) + (24));
      if (size == -1) size = undefined;
      resource = {
        "buffer": WebGPU.getJsObject(bufferPtr),
        "offset": readI53FromI64((entryPtr) + (16)),
        "size": size
      };
    } else {
      resource = WebGPU.getJsObject(samplerPtr || textureViewPtr || externalTexturePtr);
    }
    return {
      "binding": (growMemViews(), HEAPU32)[(((entryPtr) + (4)) >> 2)],
      "resource": resource
    };
  }
  function makeEntries(count, entriesPtrs) {
    var entries = [];
    for (var i = 0; i < count; ++i) {
      entries.push(makeEntry(entriesPtrs + 40 * i));
    }
    return entries;
  }
  var desc = {
    "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
    "layout": WebGPU.getJsObject((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)]),
    "entries": makeEntries((growMemViews(), HEAPU32)[(((descriptor) + (16)) >> 2)], (growMemViews(), 
    HEAPU32)[(((descriptor) + (20)) >> 2)])
  };
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateBindGroup(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createBindGroup(desc));
  return ptr;
};

var _wgpuDeviceCreateBindGroupLayout = (devicePtr, descriptor) => {
  function makeBufferEntry(substructPtr) {
    var typeInt = (growMemViews(), HEAPU32)[(((substructPtr) + (4)) >> 2)];
    if (!typeInt) return undefined;
    return {
      "type": WebGPU.BufferBindingType[typeInt],
      "hasDynamicOffset": !!((growMemViews(), HEAPU32)[(((substructPtr) + (8)) >> 2)]),
      "minBindingSize": readI53FromI64((substructPtr) + (16))
    };
  }
  function makeSamplerEntry(substructPtr) {
    var typeInt = (growMemViews(), HEAPU32)[(((substructPtr) + (4)) >> 2)];
    if (!typeInt) return undefined;
    return {
      "type": WebGPU.SamplerBindingType[typeInt]
    };
  }
  function makeTextureEntry(substructPtr) {
    var sampleTypeInt = (growMemViews(), HEAPU32)[(((substructPtr) + (4)) >> 2)];
    if (!sampleTypeInt) return undefined;
    return {
      "sampleType": WebGPU.TextureSampleType[sampleTypeInt],
      "viewDimension": WebGPU.TextureViewDimension[(growMemViews(), HEAP32)[(((substructPtr) + (8)) >> 2)]],
      "multisampled": !!((growMemViews(), HEAPU32)[(((substructPtr) + (12)) >> 2)])
    };
  }
  function makeStorageTextureEntry(substructPtr) {
    var accessInt = (growMemViews(), HEAPU32)[(((substructPtr) + (4)) >> 2)];
    if (!accessInt) return undefined;
    return {
      "access": WebGPU.StorageTextureAccess[accessInt],
      "format": WebGPU.TextureFormat[(growMemViews(), HEAP32)[(((substructPtr) + (8)) >> 2)]],
      "viewDimension": WebGPU.TextureViewDimension[(growMemViews(), HEAP32)[(((substructPtr) + (12)) >> 2)]]
    };
  }
  function makeEntry(entryPtr) {
    var entry = {
      "binding": (growMemViews(), HEAPU32)[(((entryPtr) + (4)) >> 2)],
      "visibility": (growMemViews(), HEAPU32)[(((entryPtr) + (8)) >> 2)],
      "buffer": makeBufferEntry(entryPtr + 24),
      "sampler": makeSamplerEntry(entryPtr + 48),
      "texture": makeTextureEntry(entryPtr + 56),
      "storageTexture": makeStorageTextureEntry(entryPtr + 72)
    };
    WebGPU.iterateExtensions(entryPtr, {
      13: ptr => {
        entry["externalTexture"] = {};
      }
    });
    return entry;
  }
  function makeEntries(count, entriesPtrs) {
    var entries = [];
    for (var i = 0; i < count; ++i) {
      entries.push(makeEntry(entriesPtrs + 88 * i));
    }
    return entries;
  }
  var desc = {
    "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
    "entries": makeEntries((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)], (growMemViews(), 
    HEAPU32)[(((descriptor) + (16)) >> 2)])
  };
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateBindGroupLayout(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createBindGroupLayout(desc));
  return ptr;
};

var _wgpuDeviceCreateCommandEncoder = (devicePtr, descriptor) => {
  var desc;
  if (descriptor) {
    desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4)
    };
  }
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateCommandEncoder(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createCommandEncoder(desc));
  return ptr;
};

var _wgpuDeviceCreateComputePipeline = (devicePtr, descriptor) => {
  var desc = WebGPU.makeComputePipelineDesc(descriptor);
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateComputePipeline(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createComputePipeline(desc));
  return ptr;
};

function _wgpuDeviceCreateErrorExternalTexture(...args) {
  abort("missing function: wgpuDeviceCreateErrorExternalTexture");
}

_wgpuDeviceCreateErrorExternalTexture.stub = true;

function _wgpuDeviceCreateErrorShaderModule(...args) {
  abort("missing function: wgpuDeviceCreateErrorShaderModule");
}

_wgpuDeviceCreateErrorShaderModule.stub = true;

function _wgpuDeviceCreateErrorTexture(...args) {
  abort("missing function: wgpuDeviceCreateErrorTexture");
}

_wgpuDeviceCreateErrorTexture.stub = true;

function _wgpuDeviceCreateExternalTexture(...args) {
  abort("missing function: wgpuDeviceCreateExternalTexture");
}

_wgpuDeviceCreateExternalTexture.stub = true;

var _wgpuDeviceCreatePipelineLayout = (devicePtr, descriptor) => {
  var bglCount = (growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)];
  var bglPtr = (growMemViews(), HEAPU32)[(((descriptor) + (16)) >> 2)];
  var bgls = [];
  for (var i = 0; i < bglCount; ++i) {
    bgls.push(WebGPU.getJsObject((growMemViews(), HEAPU32)[(((bglPtr) + (4 * i)) >> 2)]));
  }
  var desc = {
    "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
    "bindGroupLayouts": bgls,
    "immediateSize": (growMemViews(), HEAPU32)[(((descriptor) + (20)) >> 2)]
  };
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreatePipelineLayout(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createPipelineLayout(desc));
  return ptr;
};

var _wgpuDeviceCreateQuerySet = (devicePtr, descriptor) => {
  var desc = {
    "type": WebGPU.QueryType[(growMemViews(), HEAP32)[(((descriptor) + (12)) >> 2)]],
    "count": (growMemViews(), HEAPU32)[(((descriptor) + (16)) >> 2)]
  };
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateQuerySet(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createQuerySet(desc));
  return ptr;
};

var _wgpuDeviceCreateRenderBundleEncoder = (devicePtr, descriptor) => {
  function makeRenderBundleEncoderDescriptor(descriptor) {
    function makeColorFormats(count, formatsPtr) {
      var formats = [];
      for (var i = 0; i < count; ++i, formatsPtr += 4) {
        // format == undefined means no attachment in this slot.
        formats.push(WebGPU.TextureFormat[(growMemViews(), HEAP32)[((formatsPtr) >> 2)]]);
      }
      return formats;
    }
    var desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "colorFormats": makeColorFormats((growMemViews(), HEAPU32)[(((descriptor) + (12)) >> 2)], (growMemViews(), 
      HEAPU32)[(((descriptor) + (16)) >> 2)]),
      "depthStencilFormat": WebGPU.TextureFormat[(growMemViews(), HEAP32)[(((descriptor) + (20)) >> 2)]],
      "sampleCount": (growMemViews(), HEAPU32)[(((descriptor) + (24)) >> 2)],
      "depthReadOnly": !!((growMemViews(), HEAPU32)[(((descriptor) + (28)) >> 2)]),
      "stencilReadOnly": !!((growMemViews(), HEAPU32)[(((descriptor) + (32)) >> 2)])
    };
    return desc;
  }
  var desc = makeRenderBundleEncoderDescriptor(descriptor);
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateRenderBundleEncoder(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createRenderBundleEncoder(desc));
  return ptr;
};

var _wgpuDeviceCreateRenderPipeline = (devicePtr, descriptor) => {
  var desc = WebGPU.makeRenderPipelineDesc(descriptor);
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateRenderPipeline(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createRenderPipeline(desc));
  return ptr;
};

function _wgpuDeviceCreateResourceTable(...args) {
  abort("missing function: wgpuDeviceCreateResourceTable");
}

_wgpuDeviceCreateResourceTable.stub = true;

var _wgpuDeviceCreateSampler = (devicePtr, descriptor) => {
  var desc;
  if (descriptor) {
    desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "addressModeU": WebGPU.AddressMode[(growMemViews(), HEAP32)[(((descriptor) + (12)) >> 2)]],
      "addressModeV": WebGPU.AddressMode[(growMemViews(), HEAP32)[(((descriptor) + (16)) >> 2)]],
      "addressModeW": WebGPU.AddressMode[(growMemViews(), HEAP32)[(((descriptor) + (20)) >> 2)]],
      "magFilter": WebGPU.FilterMode[(growMemViews(), HEAP32)[(((descriptor) + (24)) >> 2)]],
      "minFilter": WebGPU.FilterMode[(growMemViews(), HEAP32)[(((descriptor) + (28)) >> 2)]],
      "mipmapFilter": WebGPU.MipmapFilterMode[(growMemViews(), HEAP32)[(((descriptor) + (32)) >> 2)]],
      "lodMinClamp": (growMemViews(), HEAPF32)[(((descriptor) + (36)) >> 2)],
      "lodMaxClamp": (growMemViews(), HEAPF32)[(((descriptor) + (40)) >> 2)],
      "compare": WebGPU.CompareFunction[(growMemViews(), HEAP32)[(((descriptor) + (44)) >> 2)]],
      "maxAnisotropy": (growMemViews(), HEAPU16)[(((descriptor) + (48)) >> 1)]
    };
  }
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateSampler(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createSampler(desc));
  return ptr;
};

var _wgpuDeviceCreateTexture = (devicePtr, descriptor) => {
  var nextInChainPtr = (growMemViews(), HEAPU32)[((descriptor) >> 2)];
  var textureBindingViewDimension;
  if (nextInChainPtr !== 0) {
    var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
    var textureBindingViewDimensionDescriptor = nextInChainPtr;
    textureBindingViewDimension = WebGPU.TextureViewDimension[(growMemViews(), HEAP32)[(((textureBindingViewDimensionDescriptor) + (8)) >> 2)]];
  }
  var desc = {
    "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
    "size": WebGPU.makeExtent3D(descriptor + 28),
    "mipLevelCount": (growMemViews(), HEAPU32)[(((descriptor) + (44)) >> 2)],
    "sampleCount": (growMemViews(), HEAPU32)[(((descriptor) + (48)) >> 2)],
    "dimension": WebGPU.TextureDimension[(growMemViews(), HEAP32)[(((descriptor) + (24)) >> 2)]],
    "format": WebGPU.TextureFormat[(growMemViews(), HEAP32)[(((descriptor) + (40)) >> 2)]],
    "usage": (growMemViews(), HEAPU32)[(((descriptor) + (16)) >> 2)],
    "textureBindingViewDimension": textureBindingViewDimension
  };
  var viewFormatCount = (growMemViews(), HEAPU32)[(((descriptor) + (52)) >> 2)];
  if (viewFormatCount) {
    var viewFormatsPtr = (growMemViews(), HEAPU32)[(((descriptor) + (56)) >> 2)];
    // viewFormatsPtr pointer to an array of TextureFormat which is an enum of size uint32_t
    desc["viewFormats"] = Array.from((growMemViews(), HEAP32).subarray(((viewFormatsPtr) >> 2), ((viewFormatsPtr + viewFormatCount * 4) >> 2)), format => WebGPU.TextureFormat[format]);
  }
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateTexture(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createTexture(desc));
  return ptr;
};

function _wgpuDeviceGetAdapter(...args) {
  abort("missing function: wgpuDeviceGetAdapter");
}

_wgpuDeviceGetAdapter.stub = true;

var _wgpuDeviceGetFeatures = (devicePtr, supportedFeatures) => {
  var device = WebGPU.getJsObject(devicePtr);
  // Always allocate enough space for all the features, though some may be unused.
  var featuresPtr = _malloc(device.features.size * 4);
  var offset = 0;
  var numFeatures = 0;
  for (const feature of device.features) {
    var featureEnumValue = emwgpuStringToInt_FeatureName[feature];
    if (featureEnumValue >= 0) {
      (growMemViews(), HEAP32)[(((featuresPtr) + (offset)) >> 2)] = featureEnumValue;
      offset += 4;
      numFeatures++;
    }
  }
  (growMemViews(), HEAPU32)[(((supportedFeatures) + (4)) >> 2)] = featuresPtr;
  (growMemViews(), HEAPU32)[((supportedFeatures) >> 2)] = numFeatures;
};

var _wgpuDeviceGetLimits = (devicePtr, limitsOutPtr) => {
  var device = WebGPU.getJsObject(devicePtr);
  WebGPU.fillLimitStruct(device.limits, limitsOutPtr);
  return 1;
};

var _wgpuDeviceHasFeature = (devicePtr, featureEnumValue) => {
  var device = WebGPU.getJsObject(devicePtr);
  return device.features.has(WebGPU.FeatureName[featureEnumValue]);
};

function _wgpuDeviceInjectError(...args) {
  abort("missing function: wgpuDeviceInjectError");
}

_wgpuDeviceInjectError.stub = true;

var _wgpuDevicePushErrorScope = (devicePtr, filter) => {
  var device = WebGPU.getJsObject(devicePtr);
  device.pushErrorScope(WebGPU.ErrorFilter[filter]);
};

function _wgpuDeviceSetLoggingCallback(...args) {
  abort("missing function: wgpuDeviceSetLoggingCallback");
}

_wgpuDeviceSetLoggingCallback.stub = true;

function _wgpuDeviceValidateTextureDescriptor(...args) {
  abort("missing function: wgpuDeviceValidateTextureDescriptor");
}

_wgpuDeviceValidateTextureDescriptor.stub = true;

function _wgpuExternalTextureExpire(...args) {
  abort("missing function: wgpuExternalTextureExpire");
}

_wgpuExternalTextureExpire.stub = true;

function _wgpuExternalTextureRefresh(...args) {
  abort("missing function: wgpuExternalTextureRefresh");
}

_wgpuExternalTextureRefresh.stub = true;

var _wgpuQuerySetDestroy = querySetPtr => {
  WebGPU.getJsObject(querySetPtr).destroy();
};

var _wgpuQuerySetGetCount = querySetPtr => {
  var querySet = WebGPU.getJsObject(querySetPtr);
  return querySet.count;
};

var _wgpuQuerySetGetType = querySetPtr => {
  var querySet = WebGPU.getJsObject(querySetPtr);
  return WebGPU.QueryType.indexOf(querySet.type);
};

function _wgpuQueueCopyExternalTextureForBrowser(...args) {
  abort("missing function: wgpuQueueCopyExternalTextureForBrowser");
}

_wgpuQueueCopyExternalTextureForBrowser.stub = true;

function _wgpuQueueCopyTextureForBrowser(...args) {
  abort("missing function: wgpuQueueCopyTextureForBrowser");
}

_wgpuQueueCopyTextureForBrowser.stub = true;

var _wgpuQueueSubmit = (queuePtr, commandCount, commands) => {
  var queue = WebGPU.getJsObject(queuePtr);
  var cmds = Array.from((growMemViews(), HEAP32).subarray(((commands) >> 2), ((commands + commandCount * 4) >> 2)), id => WebGPU.getJsObject(id));
  queue.submit(cmds);
};

function _wgpuQueueWriteBuffer(queuePtr, bufferPtr, bufferOffset, data, size) {
  bufferOffset = bigintToI53Checked(bufferOffset);
  var queue = WebGPU.getJsObject(queuePtr);
  var buffer = WebGPU.getJsObject(bufferPtr);
  // There is a size limitation for ArrayBufferView. Work around by passing in a subarray
  // instead of the whole heap. crbug.com/1201109
  var subarray = (growMemViews(), HEAPU8).subarray(data, data + size);
  queue.writeBuffer(buffer, bufferOffset, subarray, 0, size);
}

var _wgpuQueueWriteTexture = (queuePtr, destinationPtr, data, dataSize, dataLayoutPtr, writeSizePtr) => {
  var queue = WebGPU.getJsObject(queuePtr);
  var destination = WebGPU.makeTexelCopyTextureInfo(destinationPtr);
  var dataLayout = WebGPU.makeTexelCopyBufferLayout(dataLayoutPtr);
  var writeSize = WebGPU.makeExtent3D(writeSizePtr);
  // This subarray isn't strictly necessary, but helps work around an issue
  // where Chromium makes a copy of the entire heap. crbug.com/1134457
  var subarray = (growMemViews(), HEAPU8).subarray(data, data + dataSize);
  queue.writeTexture(destination, subarray, dataLayout, writeSize);
};

var _wgpuRenderBundleEncoderDraw = (passPtr, vertexCount, instanceCount, firstVertex, firstInstance) => {
  firstVertex >>>= 0;
  firstInstance >>>= 0;
  var pass = WebGPU.getJsObject(passPtr);
  pass.draw(vertexCount, instanceCount, firstVertex, firstInstance);
};

var _wgpuRenderBundleEncoderDrawIndexed = (passPtr, indexCount, instanceCount, firstIndex, baseVertex, firstInstance) => {
  firstIndex >>>= 0;
  firstInstance >>>= 0;
  var pass = WebGPU.getJsObject(passPtr);
  pass.drawIndexed(indexCount, instanceCount, firstIndex, baseVertex, firstInstance);
};

function _wgpuRenderBundleEncoderDrawIndexedIndirect(passPtr, indirectBufferPtr, indirectOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  var pass = WebGPU.getJsObject(passPtr);
  pass.drawIndexedIndirect(indirectBuffer, indirectOffset);
}

function _wgpuRenderBundleEncoderDrawIndirect(passPtr, indirectBufferPtr, indirectOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  var pass = WebGPU.getJsObject(passPtr);
  pass.drawIndirect(indirectBuffer, indirectOffset);
}

var _wgpuRenderBundleEncoderFinish = (encoderPtr, descriptor) => {
  var desc;
  if (descriptor) {
    desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4)
    };
  }
  var encoder = WebGPU.getJsObject(encoderPtr);
  var ptr = _emwgpuCreateRenderBundle(0);
  WebGPU.Internals.jsObjectInsert(ptr, encoder.finish(desc));
  return ptr;
};

var _wgpuRenderBundleEncoderInsertDebugMarker = (encoderPtr, markerLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.insertDebugMarker(WebGPU.makeStringFromStringView(markerLabelPtr));
};

var _wgpuRenderBundleEncoderPopDebugGroup = encoderPtr => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.popDebugGroup();
};

var _wgpuRenderBundleEncoderPushDebugGroup = (encoderPtr, groupLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.pushDebugGroup(WebGPU.makeStringFromStringView(groupLabelPtr));
};

var _wgpuRenderBundleEncoderSetBindGroup = (passPtr, groupIndex, groupPtr, dynamicOffsetCount, dynamicOffsetsPtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var group = WebGPU.getJsObject(groupPtr);
  if (dynamicOffsetCount == 0) {
    pass.setBindGroup(groupIndex, group);
  } else {
    pass.setBindGroup(groupIndex, group, (growMemViews(), HEAPU32), ((dynamicOffsetsPtr) >> 2), dynamicOffsetCount);
  }
};

var _wgpuRenderBundleEncoderSetImmediates = (passPtr, offset, data, size) => {
  var pass = WebGPU.getJsObject(passPtr);
  // There is a size limitation for ArrayBufferView. Work around by passing in a subarray
  // instead of the whole heap. crbug.com/1201109
  var subarray = (growMemViews(), HEAPU8).subarray(data, data + size);
  pass.setImmediates(offset, subarray, 0, size);
};

function _wgpuRenderBundleEncoderSetIndexBuffer(passPtr, bufferPtr, format, offset, size) {
  offset = bigintToI53Checked(offset);
  size = bigintToI53Checked(size);
  var pass = WebGPU.getJsObject(passPtr);
  var buffer = WebGPU.getJsObject(bufferPtr);
  if (size == -1) size = undefined;
  pass.setIndexBuffer(buffer, WebGPU.IndexFormat[format], offset, size);
}

var _wgpuRenderBundleEncoderSetPipeline = (passPtr, pipelinePtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var pipeline = WebGPU.getJsObject(pipelinePtr);
  pass.setPipeline(pipeline);
};

function _wgpuRenderBundleEncoderSetVertexBuffer(passPtr, slot, bufferPtr, offset, size) {
  offset = bigintToI53Checked(offset);
  size = bigintToI53Checked(size);
  var pass = WebGPU.getJsObject(passPtr);
  var buffer = WebGPU.getJsObject(bufferPtr);
  if (size == -1) size = undefined;
  pass.setVertexBuffer(slot, buffer, offset, size);
}

var _wgpuRenderPassEncoderBeginOcclusionQuery = (passPtr, queryIndex) => {
  var pass = WebGPU.getJsObject(passPtr);
  pass.beginOcclusionQuery(queryIndex);
};

var _wgpuRenderPassEncoderDraw = (passPtr, vertexCount, instanceCount, firstVertex, firstInstance) => {
  firstVertex >>>= 0;
  firstInstance >>>= 0;
  var pass = WebGPU.getJsObject(passPtr);
  pass.draw(vertexCount, instanceCount, firstVertex, firstInstance);
};

var _wgpuRenderPassEncoderDrawIndexed = (passPtr, indexCount, instanceCount, firstIndex, baseVertex, firstInstance) => {
  firstIndex >>>= 0;
  firstInstance >>>= 0;
  var pass = WebGPU.getJsObject(passPtr);
  pass.drawIndexed(indexCount, instanceCount, firstIndex, baseVertex, firstInstance);
};

function _wgpuRenderPassEncoderDrawIndexedIndirect(passPtr, indirectBufferPtr, indirectOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  var pass = WebGPU.getJsObject(passPtr);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  pass.drawIndexedIndirect(indirectBuffer, indirectOffset);
}

function _wgpuRenderPassEncoderDrawIndirect(passPtr, indirectBufferPtr, indirectOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  var pass = WebGPU.getJsObject(passPtr);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  pass.drawIndirect(indirectBuffer, indirectOffset);
}

var _wgpuRenderPassEncoderEnd = encoderPtr => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.end();
};

var _wgpuRenderPassEncoderEndOcclusionQuery = passPtr => {
  var pass = WebGPU.getJsObject(passPtr);
  pass.endOcclusionQuery();
};

var _wgpuRenderPassEncoderExecuteBundles = (passPtr, count, bundlesPtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var bundles = Array.from((growMemViews(), HEAP32).subarray(((bundlesPtr) >> 2), ((bundlesPtr + count * 4) >> 2)), id => WebGPU.getJsObject(id));
  pass.executeBundles(bundles);
};

var _wgpuRenderPassEncoderInsertDebugMarker = (encoderPtr, markerLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.insertDebugMarker(WebGPU.makeStringFromStringView(markerLabelPtr));
};

function _wgpuRenderPassEncoderMultiDrawIndexedIndirect(passPtr, indirectBufferPtr, indirectOffset, maxDrawCount, drawCountBufferPtr, drawCountBufferOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  drawCountBufferOffset = bigintToI53Checked(drawCountBufferOffset);
  var pass = WebGPU.getJsObject(passPtr);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  var drawCountBuffer = WebGPU.getJsObject(drawCountBufferPtr);
  pass.multiDrawIndexedIndirect(indirectBuffer, indirectOffset, maxDrawCount, drawCountBuffer, drawCountBufferOffset);
}

function _wgpuRenderPassEncoderMultiDrawIndirect(passPtr, indirectBufferPtr, indirectOffset, maxDrawCount, drawCountBufferPtr, drawCountBufferOffset) {
  indirectOffset = bigintToI53Checked(indirectOffset);
  drawCountBufferOffset = bigintToI53Checked(drawCountBufferOffset);
  var pass = WebGPU.getJsObject(passPtr);
  var indirectBuffer = WebGPU.getJsObject(indirectBufferPtr);
  var drawCountBuffer = WebGPU.getJsObject(drawCountBufferPtr);
  pass.multiDrawIndirect(indirectBuffer, indirectOffset, maxDrawCount, drawCountBuffer, drawCountBufferOffset);
}

var _wgpuRenderPassEncoderPopDebugGroup = encoderPtr => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.popDebugGroup();
};

var _wgpuRenderPassEncoderPushDebugGroup = (encoderPtr, groupLabelPtr) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  encoder.pushDebugGroup(WebGPU.makeStringFromStringView(groupLabelPtr));
};

var _wgpuRenderPassEncoderSetBindGroup = (passPtr, groupIndex, groupPtr, dynamicOffsetCount, dynamicOffsetsPtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var group = WebGPU.getJsObject(groupPtr);
  if (dynamicOffsetCount == 0) {
    pass.setBindGroup(groupIndex, group);
  } else {
    pass.setBindGroup(groupIndex, group, (growMemViews(), HEAPU32), ((dynamicOffsetsPtr) >> 2), dynamicOffsetCount);
  }
};

var _wgpuRenderPassEncoderSetBlendConstant = (passPtr, colorPtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var color = WebGPU.makeColor(colorPtr);
  pass.setBlendConstant(color);
};

var _wgpuRenderPassEncoderSetImmediates = (passPtr, offset, data, size) => {
  var pass = WebGPU.getJsObject(passPtr);
  // There is a size limitation for ArrayBufferView. Work around by passing in a subarray
  // instead of the whole heap. crbug.com/1201109
  var subarray = (growMemViews(), HEAPU8).subarray(data, data + size);
  pass.setImmediates(offset, subarray, 0, size);
};

function _wgpuRenderPassEncoderSetIndexBuffer(passPtr, bufferPtr, format, offset, size) {
  offset = bigintToI53Checked(offset);
  size = bigintToI53Checked(size);
  var pass = WebGPU.getJsObject(passPtr);
  var buffer = WebGPU.getJsObject(bufferPtr);
  if (size == -1) size = undefined;
  pass.setIndexBuffer(buffer, WebGPU.IndexFormat[format], offset, size);
}

var _wgpuRenderPassEncoderSetPipeline = (passPtr, pipelinePtr) => {
  var pass = WebGPU.getJsObject(passPtr);
  var pipeline = WebGPU.getJsObject(pipelinePtr);
  pass.setPipeline(pipeline);
};

function _wgpuRenderPassEncoderSetResourceTable(...args) {
  abort("missing function: wgpuRenderPassEncoderSetResourceTable");
}

_wgpuRenderPassEncoderSetResourceTable.stub = true;

var _wgpuRenderPassEncoderSetScissorRect = (passPtr, x, y, w, h) => {
  var pass = WebGPU.getJsObject(passPtr);
  pass.setScissorRect(x, y, w, h);
};

var _wgpuRenderPassEncoderSetStencilReference = (passPtr, reference) => {
  reference >>>= 0;
  var pass = WebGPU.getJsObject(passPtr);
  pass.setStencilReference(reference);
};

function _wgpuRenderPassEncoderSetVertexBuffer(passPtr, slot, bufferPtr, offset, size) {
  offset = bigintToI53Checked(offset);
  size = bigintToI53Checked(size);
  var pass = WebGPU.getJsObject(passPtr);
  var buffer = WebGPU.getJsObject(bufferPtr);
  if (size == -1) size = undefined;
  pass.setVertexBuffer(slot, buffer, offset, size);
}

var _wgpuRenderPassEncoderSetViewport = (passPtr, x, y, w, h, minDepth, maxDepth) => {
  var pass = WebGPU.getJsObject(passPtr);
  pass.setViewport(x, y, w, h, minDepth, maxDepth);
};

var _wgpuRenderPassEncoderWriteTimestamp = (encoderPtr, querySetPtr, queryIndex) => {
  var encoder = WebGPU.getJsObject(encoderPtr);
  var querySet = WebGPU.getJsObject(querySetPtr);
  encoder.writeTimestamp(querySet, queryIndex);
};

var _wgpuRenderPipelineGetBindGroupLayout = (pipelinePtr, groupIndex) => {
  var pipeline = WebGPU.getJsObject(pipelinePtr);
  var ptr = _emwgpuCreateBindGroupLayout(0);
  WebGPU.Internals.jsObjectInsert(ptr, pipeline.getBindGroupLayout(groupIndex));
  return ptr;
};

function _wgpuResourceTableDestroy(...args) {
  abort("missing function: wgpuResourceTableDestroy");
}

_wgpuResourceTableDestroy.stub = true;

function _wgpuResourceTableGetSize(...args) {
  abort("missing function: wgpuResourceTableGetSize");
}

_wgpuResourceTableGetSize.stub = true;

function _wgpuResourceTableInsert(...args) {
  abort("missing function: wgpuResourceTableInsert");
}

_wgpuResourceTableInsert.stub = true;

function _wgpuResourceTableRelease(...args) {
  abort("missing function: wgpuResourceTableRelease");
}

_wgpuResourceTableRelease.stub = true;

function _wgpuResourceTableRemove(...args) {
  abort("missing function: wgpuResourceTableRemove");
}

_wgpuResourceTableRemove.stub = true;

function _wgpuResourceTableSetLabel(...args) {
  abort("missing function: wgpuResourceTableSetLabel");
}

_wgpuResourceTableSetLabel.stub = true;

function _wgpuResourceTableUpdate(...args) {
  abort("missing function: wgpuResourceTableUpdate");
}

_wgpuResourceTableUpdate.stub = true;

function _wgpuTextureCreateErrorView(...args) {
  abort("missing function: wgpuTextureCreateErrorView");
}

_wgpuTextureCreateErrorView.stub = true;

var _wgpuTextureCreateView = (texturePtr, descriptor) => {
  var desc;
  if (descriptor) {
    var swizzle;
    var nextInChainPtr = (growMemViews(), HEAPU32)[((descriptor) >> 2)];
    if (nextInChainPtr !== 0) {
      var sType = (growMemViews(), HEAP32)[(((nextInChainPtr) + (4)) >> 2)];
      var swizzleDescriptor = nextInChainPtr;
      var swizzlePtr = swizzleDescriptor + 8;
      var r = WebGPU.ComponentSwizzle[(growMemViews(), HEAP32)[((swizzlePtr) >> 2)]] || "r";
      var g = WebGPU.ComponentSwizzle[(growMemViews(), HEAP32)[(((swizzlePtr) + (4)) >> 2)]] || "g";
      var b = WebGPU.ComponentSwizzle[(growMemViews(), HEAP32)[(((swizzlePtr) + (8)) >> 2)]] || "b";
      var a = WebGPU.ComponentSwizzle[(growMemViews(), HEAP32)[(((swizzlePtr) + (12)) >> 2)]] || "a";
      swizzle = `${r}${g}${b}${a}`;
    }
    var mipLevelCount = (growMemViews(), HEAPU32)[(((descriptor) + (24)) >> 2)];
    var arrayLayerCount = (growMemViews(), HEAPU32)[(((descriptor) + (32)) >> 2)];
    desc = {
      "label": WebGPU.makeStringFromOptionalStringView(descriptor + 4),
      "format": WebGPU.TextureFormat[(growMemViews(), HEAP32)[(((descriptor) + (12)) >> 2)]],
      "dimension": WebGPU.TextureViewDimension[(growMemViews(), HEAP32)[(((descriptor) + (16)) >> 2)]],
      "baseMipLevel": (growMemViews(), HEAPU32)[(((descriptor) + (20)) >> 2)],
      "mipLevelCount": mipLevelCount === 4294967295 ? undefined : mipLevelCount,
      "baseArrayLayer": (growMemViews(), HEAPU32)[(((descriptor) + (28)) >> 2)],
      "arrayLayerCount": arrayLayerCount === 4294967295 ? undefined : arrayLayerCount,
      "aspect": WebGPU.TextureAspect[(growMemViews(), HEAP32)[(((descriptor) + (36)) >> 2)]],
      "usage": (growMemViews(), HEAPU32)[(((descriptor) + (40)) >> 2)],
      "swizzle": swizzle
    };
  }
  var texture = WebGPU.getJsObject(texturePtr);
  var ptr = _emwgpuCreateTextureView(0);
  WebGPU.Internals.jsObjectInsert(ptr, texture.createView(desc));
  return ptr;
};

var _wgpuTextureDestroy = texturePtr => {
  WebGPU.getJsObject(texturePtr).destroy();
};

var _wgpuTextureGetDepthOrArrayLayers = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  return texture.depthOrArrayLayers;
};

var _wgpuTextureGetDimension = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  return WebGPU.TextureDimension.indexOf(texture.dimension);
};

var _wgpuTextureGetFormat = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  // Should return the enum integer instead of string.
  return WebGPU.TextureFormat.indexOf(texture.format);
};

var _wgpuTextureGetHeight = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  return texture.height;
};

var _wgpuTextureGetMipLevelCount = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  return texture.mipLevelCount;
};

var _wgpuTextureGetSampleCount = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  return texture.sampleCount;
};

var _wgpuTextureGetTextureBindingViewDimension = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  if (!texture.textureBindingViewDimension) {
    return 0;
  }
  return WebGPU.TextureViewDimension.indexOf(texture.textureBindingViewDimension);
};

function _wgpuTextureGetUsage(texturePtr) {
  var ret = ((() => {
    var texture = WebGPU.getJsObject(texturePtr);
    return texture.usage;
  }))();
  return BigInt(ret);
}

var _wgpuTextureGetWidth = texturePtr => {
  var texture = WebGPU.getJsObject(texturePtr);
  return texture.width;
};

var _exit = exitJS;

var syscallGetVarargP = syscallGetVarargI;

var _glDrawElements = _emscripten_glDrawElements;

var _emscripten_glGetVertexAttribIuiv = _emscripten_glGetVertexAttribIiv;

PThread.init();

FS.createPreloadedFile = FS_createPreloadedFile;

FS.preloadFile = FS_preloadFile;

if (!ENVIRONMENT_IS_PTHREAD) {
  FS.staticInit();
}

for (let i = 0; i < 32; ++i) tempFixedLengthArray.push(new Array(i));

var miniTempWebGLFloatBuffersStorage = new Float32Array(GL_POOL_TEMP_BUFFERS_SIZE);

// Create GL_POOL_TEMP_BUFFERS_SIZE+1 temporary buffers, for uploads of size 0 through GL_POOL_TEMP_BUFFERS_SIZE inclusive
for (let i = 0; i <= GL_POOL_TEMP_BUFFERS_SIZE; ++i) {
  miniTempWebGLFloatBuffers[i] = miniTempWebGLFloatBuffersStorage.subarray(0, i);
}

var miniTempWebGLIntBuffersStorage = new Int32Array(GL_POOL_TEMP_BUFFERS_SIZE);

// Create GL_POOL_TEMP_BUFFERS_SIZE+1 temporary buffers, for uploads of size 0 through GL_POOL_TEMP_BUFFERS_SIZE inclusive
for (let i = 0; i <= GL_POOL_TEMP_BUFFERS_SIZE; ++i) {
  miniTempWebGLIntBuffers[i] = miniTempWebGLIntBuffersStorage.subarray(0, i);
}

// End JS library code
// include: postlibrary.js
// This file is included after the automatically-generated JS library code
// but before the wasm module is created.
{
  // With WASM_ESM_INTEGRATION this has to happen at the top level and not
  // delayed until processModuleArgs.
  initMemory();
  // Begin ATMODULES hooks
  if (Module["noExitRuntime"]) noExitRuntime = Module["noExitRuntime"];
  if (Module["print"]) out = Module["print"];
  if (Module["printErr"]) err = Module["printErr"];
}

// Begin runtime exports
Module["UTF8ToString"] = UTF8ToString;

Module["stringToUTF8"] = stringToUTF8;

Module["lengthBytesUTF8"] = lengthBytesUTF8;

// End runtime exports
// Begin JS library exports
// End JS library exports
// end include: postlibrary.js
// proxiedFunctionTable specifies the list of functions that can be called
// either synchronously or asynchronously from other threads in postMessage()d
// or internally queued events. This way a pthread in a Worker can synchronously
// access e.g. the DOM on the main thread.
var proxiedFunctionTable = [ exitOnMainThread, _proc_exit, pthreadCreateProxied, ___syscall_chmod, ___syscall_dup, ___syscall_faccessat, ___syscall_fchmod, ___syscall_fchown32, ___syscall_fcntl64, ___syscall_fstat64, ___syscall_ftruncate64, ___syscall_getcwd, ___syscall_ioctl, ___syscall_lstat64, ___syscall_mkdirat, ___syscall_newfstatat, ___syscall_openat, ___syscall_poll, ___syscall_poll_nonblocking, ___syscall_readlinkat, ___syscall_recvmsg, ___syscall_rmdir, ___syscall_sendmsg, ___syscall_sendto, ___syscall_shutdown, ___syscall_stat64, ___syscall_unlinkat, ___syscall_utimensat, __mmap_js, __munmap_js, _environ_get, _environ_sizes_get, _fd_close, _fd_fdstat_get, _fd_pread, _fd_pwrite, _fd_read, _fd_seek, _fd_sync, _fd_write ];

function manganese_js_storage_load(origin) {
  const host = Module["host"];
  if (!host || !host["storageLoad"]) {
    return 0;
  }
  const json = host["storageLoad"](UTF8ToString(origin));
  if (!json) {
    return 0;
  }
  const size = lengthBytesUTF8(json) + 1;
  const buffer = _malloc(size);
  stringToUTF8(json, buffer, size);
  return buffer;
}

function manganese_js_storage_save(origin, json) {
  const host = Module["host"];
  if (host && host["storageSave"]) {
    host["storageSave"](UTF8ToString(origin), UTF8ToString(json));
  }
}

function manganese_js_keep_code(kept, data, size) {
  Module["host"]["keepCode"](kept, (growMemViews(), HEAPU8).slice(data >>> 0, (data >>> 0) + (size >>> 0)));
}

function manganese_js_input_done(flags) {
  Module["host"]["inputDone"](flags);
}

function manganese_js_has_compositor_thread() {
  const host = Module["host"];
  return host && host["hasCompositorThread"] && host["hasCompositorThread"]() ? 1 : 0;
}

function manganese_js_wait_for_work(word, ms, browser_first) {}

function manganese_js_gpu_behind() {
  return Module["host"]["gpuBehind"]() ? 1 : 0;
}

function manganese_js_clipboard_write(text, text_length, html, html_length, png, png_length) {
  const host = Module["host"];
  if (!host || !host["clipboardWrite"]) {
    return;
  }
  const copy = (pointer, length) => length < 0 ? null : (growMemViews(), HEAPU8).slice(pointer >>> 0, (pointer >>> 0) + length);
  host["clipboardWrite"](copy(text, text_length), copy(html, html_length), copy(png, png_length));
}

function manganese_js_clipboard_ask(id) {
  const host = Module["host"];
  if (!host || !host["clipboardAsk"]) {
    return 0;
  }
  host["clipboardAsk"](id);
  return 1;
}

function manganese_js_context_menu(json) {
  const host = Module["host"];
  if (host && host["contextMenu"]) {
    host["contextMenu"](UTF8ToString(json));
  }
}

function manganese_js_cookies_save(json) {
  const host = Module["host"];
  if (host && host["cookiesSave"]) {
    host["cookiesSave"](UTF8ToString(json));
  }
}

function manganese_js_devtools(json, length) {
  const host = Module["host"];
  if (host && host["devtools"]) {
    host["devtools"](UTF8ToString(json, length));
  }
}

function manganese_js_cursor(tab, type, pixels, width, height, x, y, scale) {
  const host = Module["host"];
  if (!host || !host["cursor"]) {
    return;
  }
  const start = pixels >>> 0;
  host["cursor"](tab, type, width ? (growMemViews(), HEAPU8).slice(start, start + width * height * 4) : null, width, height, x, y, scale);
}

function manganese_js_dialog(kind, origin, message, initial) {
  return 0;
}

function manganese_js_download(name, type, bytes, length, handle) {
  if (Module["host"]["download"]) {
    Module["host"]["download"](UTF8ToString(name), UTF8ToString(type), (growMemViews(), 
    HEAPU8).slice(bytes, bytes + length), handle);
  }
}

function manganese_js_want_font(number) {
  Module["host"]["wantFont"](number);
}

function manganese_js_icon(page, bytes, size) {
  const host = Module["host"];
  if (host && host["icon"]) {
    host["icon"](UTF8ToString(page), (growMemViews(), HEAPU8).slice(bytes >>> 0, (bytes >>> 0) + size));
  }
}

function manganese_js_fetch(id, url, method, headers, body, body_length) {
  Module["host"]["fetch"](id, UTF8ToString(url), UTF8ToString(method), UTF8ToString(headers), (growMemViews(), 
  HEAPU8).slice(body, body + body_length));
}

function manganese_js_cancel(id) {
  Module["host"]["cancel"](id);
}

function manganese_js_consumed(id, bytes) {
  Module["host"]["fetchConsumed"]?.(id, bytes);
}

function manganese_js_choose_files(id, accept, multiple) {
  const host = Module["host"];
  if (!host || !host["chooseFiles"]) {
    return 0;
  }
  host["chooseFiles"](id, UTF8ToString(accept), !!multiple);
  return 1;
}

function manganese_js_console(level, text) {
  Module["host"]["console"](level, UTF8ToString(text));
}

function manganese_js_committed(tab, url, same_document, failed) {
  Module["host"]["committed"](UTF8ToString(url), !!same_document, !!failed, tab);
}

function manganese_js_pdf(tab, name, bytes, length) {
  Module["host"]["pdf"](tab, UTF8ToString(name), (growMemViews(), HEAPU8).slice(bytes, bytes + length));
}

function manganese_js_title(tab, title) {
  Module["host"]["title"](UTF8ToString(title), tab);
}

function manganese_js_fs(id, request, data, size) {
  const host = Module["host"];
  if (!host || !host["fileSystem"]) {
    return 0;
  }
  host["fileSystem"](id, UTF8ToString(request), (growMemViews(), HEAPU8).slice(data >>> 0, (data >>> 0) + size));
  return 1;
}

function manganese_js_location(id, on, high_accuracy) {
  const host = Module["host"];
  if (host && host["location"]) {
    host["location"](id, !!on, !!high_accuracy);
  }
}

function manganese_js_notify(id, json, icon, width, height) {
  const host = Module["host"];
  if (host && host["notify"]) {
    const start = icon >>> 0;
    host["notify"](id, UTF8ToString(json), (growMemViews(), HEAPU8).slice(start, start + width * height * 4), width, height);
  }
}

function manganese_js_close_notification(id) {
  const host = Module["host"];
  if (host && host["closeNotification"]) {
    host["closeNotification"](id);
  }
}

function manganese_js_out_of_memory(size) {
  throw new WebAssembly.RuntimeError("out of memory: " + (size >>> 0) + " bytes");
}

function manganese_js_callers(text, room) {
  const before = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const lines = (new Error).stack.split("\n").slice(4);
  Error.stackTraceLimit = before;
  stringToUTF8(lines.map(line => line.trim().slice(3, 110)).join(" < "), text, room);
}

function manganese_js_idb(data, size) {
  const host = Module["host"];
  if (!host || !host["indexedDb"]) {
    return 0;
  }
  host["indexedDb"]((growMemViews(), HEAPU8).slice(data >>> 0, (data >>> 0) + size));
  return 1;
}

function manganese_js_fullscreen(on) {
  Module["host"]["fullscreen"](!!on);
}

function manganese_js_source(id, buffer, seq, op, a, b, text) {
  Module["host"]["mediaSource"](id, buffer, seq, UTF8ToString(op), a, b, UTF8ToString(text));
}

function manganese_js_source_append(id, buffer, seq, data, length) {
  const at = data >>> 0;
  Module["host"]["mediaSourceAppend"](id, buffer, seq, (growMemViews(), HEAPU8).slice(at, at + length));
}

function manganese_js_is_type_supported(type) {
  const source = self["MediaSource"] ?? self["ManagedMediaSource"];
  const host = Module["host"];
  return (host ? host["isTypeSupported"](UTF8ToString(type)) : source?.["isTypeSupported"](UTF8ToString(type))) ? 1 : 0;
}

function manganese_js_audio_start(id, sample_rate, channels, frames) {
  Module["host"]["audioStart"](id, sample_rate, channels, frames);
}

function manganese_js_audio_stop(id) {
  Module["host"]["audioStop"](id);
}

function manganese_js_media_create(id, video) {
  Module["host"]["mediaCreate"](id, !!video);
}

function manganese_js_media_command(id, name, value) {
  Module["host"]["mediaCommand"](id, UTF8ToString(name), value);
}

function manganese_js_media_time(id) {
  return Module["host"]["mediaTime"](id);
}

function manganese_js_media_ranges(id, which, out, max) {
  const ranges = Module["host"]["mediaRanges"](id, which);
  const count = Math.min(max, ranges.length >> 1);
  for (let i = 0; i < count * 2; ++i) {
    (growMemViews(), HEAPF64)[(out >>> 3) + i] = ranges[i];
  }
  return count;
}

function manganese_js_media_data(id, request, status, total, type, data, length) {
  Module["host"]["mediaData"](id, request, status, total, UTF8ToString(type), (growMemViews(), 
  HEAPU8).slice(data, data + length));
}

function manganese_js_media_pixels(id, out, width, height) {
  const pixels = Module["host"]["mediaPixels"](id, width, height);
  if (pixels) (growMemViews(), HEAPU8).set(pixels, out >>> 0);
  return pixels ? 1 : 0;
}

function manganese_js_media_taken(id) {
  Module["host"]["mediaTaken"](id);
}

function manganese_js_can_play(type, codecs) {
  const host = Module["host"];
  if (host) {
    return host["canPlayType"](UTF8ToString(type), UTF8ToString(codecs));
  }
  const source = self["MediaSource"] ?? self["ManagedMediaSource"];
  return source?.["isTypeSupported"](`${UTF8ToString(type)}; codecs="${UTF8ToString(codecs)}"`) ? 2 : 0;
}

function manganese_js_media_send(player, video, width, height) {
  return Module["host"]["mediaSend"](player, video, width, height) ? 1 : 0;
}

function manganese_load_piece(number) {
  loadPiece(number);
}

function manganese_fill_place(place) {}

function manganese_own_missing() {
  return ownMissing ?? 0;
}

function manganese_keep_missing(own) {
  lookForFunctions(own);
}

function manganese_look_at(missing) {}

function manganese_js_fresh_stack(run, data) {
  Module["_manganese_run_on_stack"](run, data);
}

function manganese_js_history(tab, back, forward) {
  const host = Module["host"];
  if (host["history"]) {
    host["history"](!!back, !!forward, tab);
  }
}

function manganese_js_ask_permission(id, origin, name) {
  const host = Module["host"];
  if (!host || !host["askPermission"]) {
    return 0;
  }
  host["askPermission"](id, UTF8ToString(origin), UTF8ToString(name));
  return 1;
}

function manganese_js_tab_message(json) {
  const host = Module["host"];
  if (host && host["tabs"]) {
    host["tabs"](UTF8ToString(json));
  }
}

function manganese_js_tab_shown(tab) {
  const host = Module["host"];
  if (host && host["tabShown"]) {
    host["tabShown"](tab);
  }
}

function manganese_js_drag_started(pixels, width, height, x, y) {
  const host = Module["host"];
  if (host && host["dragStarted"]) {
    const start = pixels >>> 0;
    host["dragStarted"]((growMemViews(), HEAPU8).slice(start, start + width * height * 4), width, height, x, y);
  }
}

function manganese_js_drag_effect(effect) {
  const host = Module["host"];
  if (host && host["pageDragEffect"]) {
    host["pageDragEffect"](effect);
  }
}

function manganese_js_websocket_connect(id, url, headers, protocols, key, accept) {
  const host = Module["host"];
  host["websocketConnect"](id, UTF8ToString(url), UTF8ToString(headers), UTF8ToString(protocols), UTF8ToString(key), UTF8ToString(accept));
}

function manganese_js_websocket_send(id, text, data, length) {
  return Module["host"]["websocketSend"](id, !!text, (growMemViews(), HEAPU8).slice(data, data + length));
}

function manganese_js_websocket_close(id, code, reason) {
  Module["host"]["websocketClose"](id, code, UTF8ToString(reason));
}

function manganese_js_websocket_abort(id) {
  Module["host"]["websocketAbort"](id);
}

function manganese_js_websocket_consumed(id, bytes) {
  Module["host"]["websocketConsumed"](id, bytes);
}

function manganese_js_create_webgl(version) {
  try {
    const canvas = new OffscreenCanvas(1, 1);
    const handle = GL.createContext(canvas, {
      majorVersion: version,
      minorVersion: 0,
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
      enableExtensionsByDefault: 1
    });
    if (!handle) return 0;
    const gl = GL.contexts[handle].GLctx;
    for (const name of gl.getSupportedExtensions() ?? []) gl.getExtension(name);
    return handle;
  } catch (error) {
    console.warn("WebGL: " + error.message);
    return 0;
  }
}

function manganese_js_webgl_extensions(handle) {
  const gl = GL.contexts[handle].GLctx;
  const text = (gl.getSupportedExtensions() ?? []).join(" ");
  const size = lengthBytesUTF8(text) + 1;
  const pointer = _malloc(size);
  stringToUTF8(text, pointer, size);
  return pointer;
}

function manganese_js_delete_webgl(handle) {
  const context = GL.contexts[handle];
  if (!context) return;
  context.GLctx.getExtension("WEBGL_lose_context")?.loseContext();
  GL.deleteContext(handle);
}

function manganese_js_most_webgl() {
  return "chrome" in globalThis || /Chrome|Firefox/.test(navigator.userAgent) ? 16 : 4;
}

function manganese_js_webgl_lost(handle) {
  return GL.contexts[handle]?.GLctx.isContextLost() === false ? 0 : 1;
}

function manganese_js_webgl_read_buffer(handle, target, offset, to, size) {
  const bytes = new Uint8Array(size);
  GL.contexts[handle].GLctx.getBufferSubData(target, offset, bytes);
  (growMemViews(), HEAPU8).set(bytes, to);
}

function manganese_js_has_threads() {
  const host = Module["host"];
  return host && host["hasThreads"] && host["hasThreads"]() ? 1 : 0;
}

function manganese_js_idle_threads() {
  return PThread.unusedWorkers.length;
}

function manganese_js_running_threads() {
  return Object.keys(PThread.pthreads).length;
}

function manganese_js_prepare_thread() {
  const worker = PThread.allocateUnusedWorker();
  PThread.unusedWorkers.splice(PThread.unusedWorkers.indexOf(worker), 1);
  PThread.loadWasmModuleToWorker(worker).then(() => {
    PThread.unusedWorkers.push(worker);
    _manganese_thread_prepared();
  });
}

function manganese_js_wake() {
  const host = Module["host"];
  if (host && host["wake"]) {
    host["wake"]();
  }
}

function manganese_js_has_gpu() {
  return Module["preinitializedWebGPUDevice"] ? 1 : 0;
}

function manganese_js_canvas_texture(width, height) {
  const texture = Module["host"]["canvasTexture"](width, height);
  return texture ? WebGPU.importJsTexture(texture) : 0;
}

function manganese_js_media_upload(player, texture) {
  const host = Module["host"];
  return host["mediaUpload"](player, WebGPU.getJsObject(texture)) ? 1 : 0;
}

function manganese_js_sent_upload(texture) {
  return Module["host"]["sentUpload"](WebGPU.getJsObject(texture)) ? 1 : 0;
}

function manganese_js_frame_drawn() {
  Module["host"]["frameDrawn"]?.();
}

// Imports from the Wasm binary.
var _free, _malloc, _manganese_storage_clear, _manganese_timing_switch, _manganese_scrolled, _manganese_touches, _manganese_compositor_input, _manganese_gpu_ready, _manganese_clipboard_begin, _manganese_clipboard_set, _manganese_clipboard_file, _manganese_clipboard_end, _manganese_clipboard_answer, _manganese_edit, _manganese_long_press, _manganese_menu, _manganese_cookies_load, _manganese_cookies_clear, _manganese_cookies_for, _manganese_cookies_clear_site, _manganese_devtools_attach, _manganese_devtools_detach, _manganese_devtools_send, _manganese_drag_begin, _manganese_drag_string, _manganese_drag_file, _manganese_set_script_flags, _manganese_set_translated, _manganese_add_font, _manganese_declare_font, _manganese_load_font, _manganese_set_user_agent, _manganese_set_time_zone, _manganese_start, _manganese_start_pictures_thread, _manganese_set_graphics_limits, _manganese_resize, _manganese_activate_tab, _manganese_place_tab, _manganese_exit_fullscreen, _manganese_set_visible, _manganese_navigate, _manganese_sleep_tab, _manganese_save_tab, _manganese_restore_tab, _manganese_traverse, _manganese_tick, _manganese_frame, _manganese_collect_dropped_frames, _manganese_put_tab_away, _manganese_collect_garbage, _manganese_memory, _manganese_keyboard, _manganese_autofill_kind, _manganese_autofill, _manganese_autofill_commit, _manganese_show_focus, _manganese_execute, _manganese_mouse, _manganese_wheel, _manganese_pinch, _manganese_drag, _manganese_key, _manganese_hop_request, _manganese_hop_response, _manganese_response_code, _manganese_response, _manganese_response_data, _manganese_response_end, _manganese_file_chosen, _manganese_files_done, _manganese_fs_reply, _manganese_position, _manganese_notification_event, ___wrap_malloc, ___wrap_free, _manganese_heap_profile, _manganese_idb_event, _manganese_source_ranges, _manganese_source_duration, _manganese_source_done, _manganese_audio_render, _manganese_partitions, _manganese_release_memory, _manganese_media_state, _manganese_source_open, _manganese_media_frame, _manganese_media_paused, _manganese_media_read, _manganese_open_blocked, _manganese_video_frame, _memalign, _emscripten_builtin_memalign, _manganese_pieces, _manganese_missing, _manganese_look, _manganese_find_function, _manganese_run_on_stack, _manganese_move_stack, _manganese_set_stack_limit, _manganese_start_stack_limit, _manganese_set_permission, _manganese_permission_answer, _manganese_close_tab, _manganese_leave, _manganese_page_drag_cancel, _manganese_timing_times, _manganese_timing, _manganese_touch_configure, _manganese_touch, _manganese_websocket_open, _manganese_websocket_message, _manganese_websocket_closing, _manganese_websocket_closed, _manganese_websocket_failed, _manganese_websocket_drained, _manganese_next_work, _manganese_thread_prepared, _wgpuDeviceAddRef, _pthread_self, _emwgpuCreateBindGroup, _emwgpuCreateBindGroupLayout, _emwgpuCreateCommandBuffer, _emwgpuCreateCommandEncoder, _emwgpuCreateComputePassEncoder, _emwgpuCreateComputePipeline, _emwgpuCreateExternalTexture, _emwgpuCreatePipelineLayout, _emwgpuCreateQuerySet, _emwgpuCreateRenderBundle, _emwgpuCreateRenderBundleEncoder, _emwgpuCreateRenderPassEncoder, _emwgpuCreateRenderPipeline, _emwgpuCreateSampler, _emwgpuCreateSurface, _emwgpuCreateTexture, _emwgpuCreateTextureView, _emwgpuCreateAdapter, _emwgpuImportBuffer, _emwgpuCreateDevice, _emwgpuCreateQueue, _emwgpuCreateShaderModule, _emwgpuOnCompilationInfoCompleted, _emwgpuOnCreateComputePipelineCompleted, _emwgpuOnCreateRenderPipelineCompleted, _emwgpuOnDeviceLostCompleted, _emwgpuOnMapAsyncCompleted, _emwgpuOnPopErrorScopeCompleted, _emwgpuOnRequestAdapterCompleted, _emwgpuOnRequestDeviceCompleted, _emwgpuOnWorkDoneCompleted, _emwgpuOnUncapturedError, _ntohs, __Z23_v8_internal_Get_ObjectPv, __Z16_As_AbstractCodem, __Z16_As_AbstractCodeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_AccessorInfom, __Z16_As_AccessorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_AllocationSitem, __Z18_As_AllocationSiteRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z10_As_BigIntm, __Z10_As_BigIntRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_BigIntBasem, __Z14_As_BigIntBaseRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z11_As_Booleanm, __Z11_As_BooleanRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z8_As_Cellm, __Z8_As_CellRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_CompilationCacheTablem, __Z25_As_CompilationCacheTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_ConsStringm, __Z14_As_ConsStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z11_As_Contextm, __Z11_As_ContextRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z15_As_ContextCellm, __Z15_As_ContextCellRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_CoverageInfom, __Z16_As_CoverageInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_CppHeapExternalObjectm, __Z25_As_CppHeapExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_CppGCManagedBasem, __Z20_As_CppGCManagedBaseRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z15_As_DataHandlerm, __Z15_As_DataHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_DeoptimizationDatam, __Z22_As_DeoptimizationDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_DependentCodem, __Z17_As_DependentCodeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_DescriptorArraym, __Z19_As_DescriptorArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_DictionaryTemplateInfom, __Z26_As_DictionaryTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_DoubleStringCachem, __Z21_As_DoubleStringCacheRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_EmbedderDataArraym, __Z21_As_EmbedderDataArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_EphemeronHashTablem, __Z22_As_EphemeronHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_ExternalOneByteStringm, __Z25_As_ExternalOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_ExternalStringm, __Z18_As_ExternalStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_ExternalTwoByteStringm, __Z25_As_ExternalTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_FeedbackCellm, __Z16_As_FeedbackCellRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_FeedbackMetadatam, __Z20_As_FeedbackMetadataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_FeedbackVectorm, __Z18_As_FeedbackVectorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_FunctionTemplateInfom, __Z24_As_FunctionTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_FixedArrayBasem, __Z18_As_FixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_FixedArrayExactm, __Z19_As_FixedArrayExactRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z11_As_Foreignm, __Z11_As_ForeignRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_FreeSpacem, __Z13_As_FreeSpaceRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_GcSafeCodem, __Z14_As_GcSafeCodeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_GlobalDictionarym, __Z20_As_GlobalDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_HashSeedWrapperm, __Z19_As_HashSeedWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_HeapNumberm, __Z14_As_HeapNumberRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_InterceptorInfom, __Z19_As_InterceptorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_InternalizedStringm, __Z22_As_InternalizedStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSArgumentsObjectm, __Z21_As_JSArgumentsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z11_As_JSArraym, __Z11_As_JSArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSArrayBufferm, __Z17_As_JSArrayBufferRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSArrayBufferViewm, __Z21_As_JSArrayBufferViewRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_JSArrayIteratorm, __Z19_As_JSArrayIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_JSAsyncFromSyncIteratorm, __Z27_As_JSAsyncFromSyncIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_JSAsyncFunctionObjectm, __Z25_As_JSAsyncFunctionObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSAsyncGeneratorObjectm, __Z26_As_JSAsyncGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_JSAtomicsConditionm, __Z22_As_JSAtomicsConditionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_JSAtomicsMutexm, __Z18_As_JSAtomicsMutexRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_JSBoundFunctionm, __Z19_As_JSBoundFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_JSCollectionm, __Z16_As_JSCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_JSCollectionIteratorm, __Z24_As_JSCollectionIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSCustomElementsObjectm, __Z26_As_JSCustomElementsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_JSDataViewm, __Z14_As_JSDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z31_As_JSDataViewOrRabGsabDataViewm, __Z31_As_JSDataViewOrRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z10_As_JSDatem, __Z10_As_JSDateRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_JSDisposableStackBasem, __Z25_As_JSDisposableStackBaseRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_JSSyncDisposableStackm, __Z25_As_JSSyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSAsyncDisposableStackm, __Z26_As_JSAsyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_JSExternalObjectm, __Z20_As_JSExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSFinalizationRegistrym, __Z26_As_JSFinalizationRegistryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_JSFunctionm, __Z14_As_JSFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z30_As_JSFunctionWithoutPrototypem, __Z30_As_JSFunctionWithoutPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_JSFunctionWithPrototypem, __Z27_As_JSFunctionWithPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionm, __Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSGeneratorObjectm, __Z21_As_JSGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_JSGlobalObjectm, __Z18_As_JSGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSGlobalProxym, __Z17_As_JSGlobalProxyRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_JSIteratorHelperm, __Z20_As_JSIteratorHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSIteratorHelperSimplem, __Z26_As_JSIteratorHelperSimpleRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSIteratorFilterHelperm, __Z26_As_JSIteratorFilterHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_JSIteratorMapHelperm, __Z23_As_JSIteratorMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_JSIteratorTakeHelperm, __Z24_As_JSIteratorTakeHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_JSIteratorDropHelperm, __Z24_As_JSIteratorDropHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_JSIteratorFlatMapHelperm, __Z27_As_JSIteratorFlatMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSIteratorConcatHelperm, __Z26_As_JSIteratorConcatHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_JSIteratorZipHelperm, __Z23_As_JSIteratorZipHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z28_As_JSIteratorZipKeyedHelperm, __Z28_As_JSIteratorZipKeyedHelperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z9_As_JSMapm, __Z9_As_JSMapRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSMapIteratorm, __Z17_As_JSMapIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_JSMessageObjectm, __Z19_As_JSMessageObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSModuleNamespacem, __Z21_As_JSModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z29_As_JSDeferredModuleNamespacem, __Z29_As_JSDeferredModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z12_As_JSObjectm, __Z12_As_JSObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z32_As_JSAPIObjectWithEmbedderSlotsm, __Z32_As_JSAPIObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z29_As_JSObjectWithEmbedderSlotsm, __Z29_As_JSObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_JSPrimitiveWrapperm, __Z22_As_JSPrimitiveWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_JSPromisem, __Z13_As_JSPromiseRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z11_As_JSProxym, __Z11_As_JSProxyRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSRabGsabDataViewm, __Z21_As_JSRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_JSRawJsonm, __Z13_As_JSRawJsonRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_JSReceiverm, __Z14_As_JSReceiverRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z12_As_JSRegExpm, __Z12_As_JSRegExpRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSRegExpStringIteratorm, __Z26_As_JSRegExpStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z9_As_JSSetm, __Z9_As_JSSetRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSSetIteratorm, __Z17_As_JSSetIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSShadowRealmm, __Z17_As_JSShadowRealmRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSSharedArraym, __Z17_As_JSSharedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_JSSharedStructm, __Z18_As_JSSharedStructRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_JSSpecialObjectm, __Z19_As_JSSpecialObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_JSStringIteratorm, __Z20_As_JSStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z30_As_JSSynchronizationPrimitivem, __Z30_As_JSSynchronizationPrimitiveRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_JSDetachedTypedArraym, __Z24_As_JSDetachedTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_JSTypedArraym, __Z16_As_JSTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_JSValidIteratorWrapperm, __Z26_As_JSValidIteratorWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_JSWeakCollectionm, __Z20_As_JSWeakCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_JSWeakRefm, __Z13_As_JSWeakRefRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_JSWeakMapm, __Z13_As_JSWeakMapRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_JSWeakSetm, __Z13_As_JSWeakSetRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSWrappedFunctionm, __Z21_As_JSWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z15_As_LoadHandlerm, __Z15_As_LoadHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z7_As_Mapm, __Z7_As_MapRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_MegaDomHandlerm, __Z18_As_MegaDomHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z10_As_Modulem, __Z10_As_ModuleRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_Microtaskm, __Z13_As_MicrotaskRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z8_As_Namem, __Z8_As_NameRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_NameDictionarym, __Z18_As_NameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_NameToIndexHashTablem, __Z24_As_NameToIndexHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_NativeContextm, __Z17_As_NativeContextRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_NormalizedMapCachem, __Z22_As_NormalizedMapCacheRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_NumberDictionarym, __Z20_As_NumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_ObjectHashSetm, __Z17_As_ObjectHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_ObjectHashTablem, __Z19_As_ObjectHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_ObjectTemplateInfom, __Z22_As_ObjectTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_ObjectTwoHashTablem, __Z22_As_ObjectTwoHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z11_As_Oddballm, __Z11_As_OddballRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z32_As_OnHeapBasicBlockProfilerDatam, __Z32_As_OnHeapBasicBlockProfilerDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z8_As_Holem, __Z8_As_HoleRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_OrderedHashMapm, __Z18_As_OrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_OrderedHashSetm, __Z18_As_OrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_OrderedNameDictionarym, __Z25_As_OrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_PreparseDatam, __Z16_As_PreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_PrimitiveHeapObjectm, __Z23_As_PrimitiveHeapObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_PromiseReactionJobTaskm, __Z26_As_PromiseReactionJobTaskRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_PropertyArraym, __Z17_As_PropertyArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_PropertyCellm, __Z16_As_PropertyCellRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_ScopeInfom, __Z13_As_ScopeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_SeqOneByteStringm, __Z20_As_SeqOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_SeqStringm, __Z13_As_SeqStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_SeqTwoByteStringm, __Z20_As_SeqTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_SharedFunctionInfom, __Z22_As_SharedFunctionInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_SimpleNameDictionarym, __Z24_As_SimpleNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_SimpleNumberDictionarym, __Z26_As_SimpleNumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_SlicedStringm, __Z16_As_SlicedStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_SmallOrderedHashMapm, __Z23_As_SmallOrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_SmallOrderedHashSetm, __Z23_As_SmallOrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z30_As_SmallOrderedNameDictionarym, __Z30_As_SmallOrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_SortStatem, __Z13_As_SortStateRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_SourceTextModulem, __Z20_As_SourceTextModuleRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_SourceTextModuleInfom, __Z24_As_SourceTextModuleInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_StoreHandlerm, __Z16_As_StoreHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z10_As_Stringm, __Z10_As_StringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_StringSetm, __Z13_As_StringSetRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_RegisteredSymbolTablem, __Z25_As_RegisteredSymbolTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z10_As_Structm, __Z10_As_StructRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_SwissNameDictionarym, __Z23_As_SwissNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z10_As_Symbolm, __Z10_As_SymbolRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_SyntheticModulem, __Z19_As_SyntheticModuleRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_TemplateInfom, __Z16_As_TemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z30_As_TemplateInfoWithPropertiesm, __Z30_As_TemplateInfoWithPropertiesRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_TemplateLiteralObjectm, __Z25_As_TemplateLiteralObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_ThinStringm, __Z14_As_ThinStringRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_TransitionArraym, __Z19_As_TransitionArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_TurbofanBitsetTypem, __Z22_As_TurbofanBitsetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z28_As_TurbofanHeapConstantTypem, __Z28_As_TurbofanHeapConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z35_As_TurbofanOtherNumberConstantTypem, __Z35_As_TurbofanOtherNumberConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_TurbofanRangeTypem, __Z21_As_TurbofanRangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_TurbofanTypem, __Z16_As_TurbofanTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_TurbofanUnionTypem, __Z21_As_TurbofanUnionTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z30_As_TurboshaftFloat64RangeTypem, __Z30_As_TurboshaftFloat64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z28_As_TurboshaftFloat64SetTypem, __Z28_As_TurboshaftFloat64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_TurboshaftFloat64Typem, __Z25_As_TurboshaftFloat64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_TurboshaftTypem, __Z18_As_TurboshaftTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z29_As_TurboshaftWord32RangeTypem, __Z29_As_TurboshaftWord32RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_TurboshaftWord32SetTypem, __Z27_As_TurboshaftWord32SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_TurboshaftWord32Typem, __Z24_As_TurboshaftWord32TypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z29_As_TurboshaftWord64RangeTypem, __Z29_As_TurboshaftWord64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_TurboshaftWord64SetTypem, __Z27_As_TurboshaftWord64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_TurboshaftWord64Typem, __Z24_As_TurboshaftWord64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_WasmArraym, __Z13_As_WasmArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z26_As_WasmContinuationObjectm, __Z26_As_WasmContinuationObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_WasmCustomMapm, __Z17_As_WasmCustomMapRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_WasmCustomMapWrapperm, __Z24_As_WasmCustomMapWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_WasmExceptionPackagem, __Z24_As_WasmExceptionPackageRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_WasmFastApiCallDatam, __Z23_As_WasmFastApiCallDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z15_As_WasmFuncRefm, __Z15_As_WasmFuncRefRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_WasmGlobalObjectm, __Z20_As_WasmGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_WasmInstanceObjectm, __Z22_As_WasmInstanceObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_WasmMemoryObjectm, __Z20_As_WasmMemoryObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_WasmModuleObjectm, __Z20_As_WasmModuleObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z12_As_WasmNullm, __Z12_As_WasmNullRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_WasmObjectm, __Z14_As_WasmObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_WasmResumeDatam, __Z18_As_WasmResumeDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_WasmStackObjectm, __Z19_As_WasmStackObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_WasmStringViewIterm, __Z22_As_WasmStringViewIterRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_WasmStructm, __Z14_As_WasmStructRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_WasmSuspendingObjectm, __Z24_As_WasmSuspendingObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_WasmTableObjectm, __Z19_As_WasmTableObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_WasmTagObjectm, __Z17_As_WasmTagObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_WasmTypeInfom, __Z16_As_WasmTypeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_WasmValueObjectm, __Z19_As_WasmValueObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z12_As_WeakCellm, __Z12_As_WeakCellRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_ArrayListm, __Z13_As_ArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_ByteArraym, __Z13_As_ByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z28_As_ClosureFeedbackCellArraym, __Z28_As_ClosureFeedbackCellArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_FixedArraym, __Z14_As_FixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_FixedDoubleArraym, __Z20_As_FixedDoubleArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z32_As_ObjectBoilerplateDescriptionm, __Z32_As_ObjectBoilerplateDescriptionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_RegExpMatchInfom, __Z19_As_RegExpMatchInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z22_As_ScriptContextTablem, __Z22_As_ScriptContextTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_SloppyArgumentsElementsm, __Z27_As_SloppyArgumentsElementsRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_WeakArrayListm, __Z17_As_WeakArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_WeakFixedArraym, __Z18_As_WeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z29_As_WeakHomomorphicFixedArraym, __Z29_As_WeakHomomorphicFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSV8BreakIteratorm, __Z21_As_JSV8BreakIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_JSCollatorm, __Z14_As_JSCollatorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_JSDateTimeFormatm, __Z20_As_JSDateTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_JSDisplayNamesm, __Z18_As_JSDisplayNamesRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_JSDurationFormatm, __Z20_As_JSDurationFormatRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_JSListFormatm, __Z16_As_JSListFormatRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z12_As_JSLocalem, __Z12_As_JSLocaleRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_JSNumberFormatm, __Z18_As_JSNumberFormatRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_JSPluralRulesm, __Z17_As_JSPluralRulesRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_JSRelativeTimeFormatm, __Z24_As_JSRelativeTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_JSSegmentDataObjectm, __Z23_As_JSSegmentDataObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z37_As_JSSegmentDataObjectWithIsWordLikem, __Z37_As_JSSegmentDataObjectWithIsWordLikeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_JSSegmentIteratorm, __Z21_As_JSSegmentIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z15_As_JSSegmenterm, __Z15_As_JSSegmenterRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_JSSegmentsm, __Z14_As_JSSegmentsRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_TrustedObjectm, __Z17_As_TrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_ExposedTrustedObjectm, __Z24_As_ExposedTrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_TrustedFixedArrayBasem, __Z25_As_TrustedFixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_UncompiledDatam, __Z18_As_UncompiledDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_WasmFunctionDatam, __Z20_As_WasmFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z17_As_BytecodeArraym, __Z17_As_BytecodeArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z8_As_Codem, __Z8_As_CodeRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_DebugInfom, __Z13_As_DebugInfoRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_InstructionStreamm, __Z21_As_InstructionStreamRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z19_As_InterpreterDatam, __Z19_As_InterpreterDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z34_As_UncompiledDataWithPreparseDatam, __Z34_As_UncompiledDataWithPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z37_As_UncompiledDataWithoutPreparseDatam, __Z37_As_UncompiledDataWithoutPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z40_As_UncompiledDataWithPreparseDataAndJobm, __Z40_As_UncompiledDataWithPreparseDataAndJobRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z44_As_UncompiledDataWithoutPreparseDataWithJobm, __Z44_As_UncompiledDataWithoutPreparseDataWithJobRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z29_As_SharedFunctionInfoWrapperm, __Z29_As_SharedFunctionInfoWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_ProtectedFixedArraym, __Z23_As_ProtectedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_ProtectedWeakFixedArraym, __Z27_As_ProtectedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z20_As_TrustedByteArraym, __Z20_As_TrustedByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_TrustedFixedArraym, __Z21_As_TrustedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_TrustedForeignm, __Z18_As_TrustedForeignRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z25_As_TrustedWeakFixedArraym, __Z25_As_TrustedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_AtomRegExpDatam, __Z18_As_AtomRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z16_As_IrRegExpDatam, __Z16_As_IrRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z14_As_RegExpDatam, __Z14_As_RegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z18_As_WasmImportDatam, __Z18_As_WasmImportDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_WasmCapiFunctionDatam, __Z24_As_WasmCapiFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z21_As_WasmDispatchTablem, __Z21_As_WasmDispatchTableRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z31_As_WasmDispatchTableForImportsm, __Z31_As_WasmDispatchTableForImportsRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z28_As_WasmExportedFunctionDatam, __Z28_As_WasmExportedFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z24_As_WasmInternalFunctionm, __Z24_As_WasmInternalFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z27_As_WasmTrustedInstanceDatam, __Z27_As_WasmTrustedInstanceDataRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z23_As_WasmSuspenderObjectm, __Z23_As_WasmSuspenderObjectRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z13_As_Undefinedm, __Z13_As_UndefinedRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z8_As_Nullm, __Z8_As_NullRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z8_As_Truem, __Z8_As_TrueRN2v88internal6TaggedINS0_10HeapObjectEEE, __Z9_As_Falsem, __Z9_As_FalseRN2v88internal6TaggedINS0_10HeapObjectEEE, __v8_internal_Print_Object, __Z35_v8_internal_Print_Object_To_StringPv, __v8_internal_Print_LoadHandler, __v8_internal_Print_StoreHandler, __v8_internal_Print_Code, __v8_internal_Print_Dispatch_Handle, __v8_internal_Print_OnlyCode, __v8_internal_Print_StackTrace, __v8_internal_Print_StackTraceConcise, __Z30_v8_internal_Expand_StackTracePN2v88internal7IsolateE, __v8_internal_Print_TransitionTree, __v8_internal_Print_Object_MarkBit, __v8_internal_Print_FunctionCallbackInfo, __v8_internal_Print_PropertyCallbackInfo, __Z39_v8_internal_Simulator_ExecDebugCommandPKc, __cppgc_internal_Uncompress_Member, _emscripten_stack_get_current, __Z23_v8_internal_Node_PrintPv, _htonl, _htons, __emscripten_tls_init, __emscripten_thread_init, ___set_thread_state, __emscripten_thread_crashed, __emscripten_run_js_on_main_thread_done, __emscripten_run_js_on_main_thread, __emscripten_thread_free_data, __emscripten_thread_exit, __emscripten_check_mailbox, _setThrew, _emscripten_stack_set_limits, __emscripten_stack_restore, __emscripten_stack_alloc, __indirect_function_table, wasmTable;

function assignWasmExports(wasmExports) {
  _free = Module["_free"] = wasmExports["free"];
  _malloc = Module["_malloc"] = wasmExports["malloc"];
  _manganese_storage_clear = Module["_manganese_storage_clear"] = wasmExports["manganese_storage_clear"];
  _manganese_timing_switch = Module["_manganese_timing_switch"] = wasmExports["manganese_timing_switch"];
  _manganese_scrolled = Module["_manganese_scrolled"] = wasmExports["manganese_scrolled"];
  _manganese_touches = Module["_manganese_touches"] = wasmExports["manganese_touches"];
  _manganese_compositor_input = Module["_manganese_compositor_input"] = wasmExports["manganese_compositor_input"];
  _manganese_gpu_ready = Module["_manganese_gpu_ready"] = wasmExports["manganese_gpu_ready"];
  _manganese_clipboard_begin = Module["_manganese_clipboard_begin"] = wasmExports["manganese_clipboard_begin"];
  _manganese_clipboard_set = Module["_manganese_clipboard_set"] = wasmExports["manganese_clipboard_set"];
  _manganese_clipboard_file = Module["_manganese_clipboard_file"] = wasmExports["manganese_clipboard_file"];
  _manganese_clipboard_end = Module["_manganese_clipboard_end"] = wasmExports["manganese_clipboard_end"];
  _manganese_clipboard_answer = Module["_manganese_clipboard_answer"] = wasmExports["manganese_clipboard_answer"];
  _manganese_edit = Module["_manganese_edit"] = wasmExports["manganese_edit"];
  _manganese_long_press = Module["_manganese_long_press"] = wasmExports["manganese_long_press"];
  _manganese_menu = Module["_manganese_menu"] = wasmExports["manganese_menu"];
  _manganese_cookies_load = Module["_manganese_cookies_load"] = wasmExports["manganese_cookies_load"];
  _manganese_cookies_clear = Module["_manganese_cookies_clear"] = wasmExports["manganese_cookies_clear"];
  _manganese_cookies_for = Module["_manganese_cookies_for"] = wasmExports["manganese_cookies_for"];
  _manganese_cookies_clear_site = Module["_manganese_cookies_clear_site"] = wasmExports["manganese_cookies_clear_site"];
  _manganese_devtools_attach = Module["_manganese_devtools_attach"] = wasmExports["manganese_devtools_attach"];
  _manganese_devtools_detach = Module["_manganese_devtools_detach"] = wasmExports["manganese_devtools_detach"];
  _manganese_devtools_send = Module["_manganese_devtools_send"] = wasmExports["manganese_devtools_send"];
  _manganese_drag_begin = Module["_manganese_drag_begin"] = wasmExports["manganese_drag_begin"];
  _manganese_drag_string = Module["_manganese_drag_string"] = wasmExports["manganese_drag_string"];
  _manganese_drag_file = Module["_manganese_drag_file"] = wasmExports["manganese_drag_file"];
  _manganese_set_script_flags = Module["_manganese_set_script_flags"] = wasmExports["manganese_set_script_flags"];
  _manganese_set_translated = Module["_manganese_set_translated"] = wasmExports["manganese_set_translated"];
  _manganese_add_font = Module["_manganese_add_font"] = wasmExports["manganese_add_font"];
  _manganese_declare_font = Module["_manganese_declare_font"] = wasmExports["manganese_declare_font"];
  _manganese_load_font = Module["_manganese_load_font"] = wasmExports["manganese_load_font"];
  _manganese_set_user_agent = Module["_manganese_set_user_agent"] = wasmExports["manganese_set_user_agent"];
  _manganese_set_time_zone = Module["_manganese_set_time_zone"] = wasmExports["manganese_set_time_zone"];
  _manganese_start = Module["_manganese_start"] = wasmExports["manganese_start"];
  _manganese_start_pictures_thread = Module["_manganese_start_pictures_thread"] = wasmExports["manganese_start_pictures_thread"];
  _manganese_set_graphics_limits = Module["_manganese_set_graphics_limits"] = wasmExports["manganese_set_graphics_limits"];
  _manganese_resize = Module["_manganese_resize"] = wasmExports["manganese_resize"];
  _manganese_activate_tab = Module["_manganese_activate_tab"] = wasmExports["manganese_activate_tab"];
  _manganese_place_tab = Module["_manganese_place_tab"] = wasmExports["manganese_place_tab"];
  _manganese_exit_fullscreen = Module["_manganese_exit_fullscreen"] = wasmExports["manganese_exit_fullscreen"];
  _manganese_set_visible = Module["_manganese_set_visible"] = wasmExports["manganese_set_visible"];
  _manganese_navigate = Module["_manganese_navigate"] = wasmExports["manganese_navigate"];
  _manganese_sleep_tab = Module["_manganese_sleep_tab"] = wasmExports["manganese_sleep_tab"];
  _manganese_save_tab = Module["_manganese_save_tab"] = wasmExports["manganese_save_tab"];
  _manganese_restore_tab = Module["_manganese_restore_tab"] = wasmExports["manganese_restore_tab"];
  _manganese_traverse = Module["_manganese_traverse"] = wasmExports["manganese_traverse"];
  _manganese_tick = Module["_manganese_tick"] = wasmExports["manganese_tick"];
  _manganese_frame = Module["_manganese_frame"] = wasmExports["manganese_frame"];
  _manganese_collect_dropped_frames = Module["_manganese_collect_dropped_frames"] = wasmExports["manganese_collect_dropped_frames"];
  _manganese_put_tab_away = Module["_manganese_put_tab_away"] = wasmExports["manganese_put_tab_away"];
  _manganese_collect_garbage = Module["_manganese_collect_garbage"] = wasmExports["manganese_collect_garbage"];
  _manganese_memory = Module["_manganese_memory"] = wasmExports["manganese_memory"];
  _manganese_keyboard = Module["_manganese_keyboard"] = wasmExports["manganese_keyboard"];
  _manganese_autofill_kind = Module["_manganese_autofill_kind"] = wasmExports["manganese_autofill_kind"];
  _manganese_autofill = Module["_manganese_autofill"] = wasmExports["manganese_autofill"];
  _manganese_autofill_commit = Module["_manganese_autofill_commit"] = wasmExports["manganese_autofill_commit"];
  _manganese_show_focus = Module["_manganese_show_focus"] = wasmExports["manganese_show_focus"];
  _manganese_execute = Module["_manganese_execute"] = wasmExports["manganese_execute"];
  _manganese_mouse = Module["_manganese_mouse"] = wasmExports["manganese_mouse"];
  _manganese_wheel = Module["_manganese_wheel"] = wasmExports["manganese_wheel"];
  _manganese_pinch = Module["_manganese_pinch"] = wasmExports["manganese_pinch"];
  _manganese_drag = Module["_manganese_drag"] = wasmExports["manganese_drag"];
  _manganese_key = Module["_manganese_key"] = wasmExports["manganese_key"];
  _manganese_hop_request = Module["_manganese_hop_request"] = wasmExports["manganese_hop_request"];
  _manganese_hop_response = Module["_manganese_hop_response"] = wasmExports["manganese_hop_response"];
  _manganese_response_code = Module["_manganese_response_code"] = wasmExports["manganese_response_code"];
  _manganese_response = Module["_manganese_response"] = wasmExports["manganese_response"];
  _manganese_response_data = Module["_manganese_response_data"] = wasmExports["manganese_response_data"];
  _manganese_response_end = Module["_manganese_response_end"] = wasmExports["manganese_response_end"];
  _manganese_file_chosen = Module["_manganese_file_chosen"] = wasmExports["manganese_file_chosen"];
  _manganese_files_done = Module["_manganese_files_done"] = wasmExports["manganese_files_done"];
  _manganese_fs_reply = Module["_manganese_fs_reply"] = wasmExports["manganese_fs_reply"];
  _manganese_position = Module["_manganese_position"] = wasmExports["manganese_position"];
  _manganese_notification_event = Module["_manganese_notification_event"] = wasmExports["manganese_notification_event"];
  ___wrap_malloc = Module["___wrap_malloc"] = wasmExports["__wrap_malloc"];
  ___wrap_free = Module["___wrap_free"] = wasmExports["__wrap_free"];
  _manganese_heap_profile = Module["_manganese_heap_profile"] = wasmExports["manganese_heap_profile"];
  _manganese_idb_event = Module["_manganese_idb_event"] = wasmExports["manganese_idb_event"];
  _manganese_source_ranges = Module["_manganese_source_ranges"] = wasmExports["manganese_source_ranges"];
  _manganese_source_duration = Module["_manganese_source_duration"] = wasmExports["manganese_source_duration"];
  _manganese_source_done = Module["_manganese_source_done"] = wasmExports["manganese_source_done"];
  _manganese_audio_render = Module["_manganese_audio_render"] = wasmExports["manganese_audio_render"];
  _manganese_partitions = Module["_manganese_partitions"] = wasmExports["manganese_partitions"];
  _manganese_release_memory = Module["_manganese_release_memory"] = wasmExports["manganese_release_memory"];
  _manganese_media_state = Module["_manganese_media_state"] = wasmExports["manganese_media_state"];
  _manganese_source_open = Module["_manganese_source_open"] = wasmExports["manganese_source_open"];
  _manganese_media_frame = Module["_manganese_media_frame"] = wasmExports["manganese_media_frame"];
  _manganese_media_paused = Module["_manganese_media_paused"] = wasmExports["manganese_media_paused"];
  _manganese_media_read = Module["_manganese_media_read"] = wasmExports["manganese_media_read"];
  _manganese_open_blocked = Module["_manganese_open_blocked"] = wasmExports["manganese_open_blocked"];
  _manganese_video_frame = Module["_manganese_video_frame"] = wasmExports["manganese_video_frame"];
  _memalign = wasmExports["memalign"];
  _emscripten_builtin_memalign = wasmExports["emscripten_builtin_memalign"];
  _manganese_pieces = Module["_manganese_pieces"] = wasmExports["manganese_pieces"];
  _manganese_missing = Module["_manganese_missing"] = wasmExports["manganese_missing"];
  _manganese_look = Module["_manganese_look"] = wasmExports["manganese_look"];
  _manganese_find_function = Module["_manganese_find_function"] = wasmExports["manganese_find_function"];
  _manganese_run_on_stack = Module["_manganese_run_on_stack"] = wasmExports["manganese_run_on_stack"];
  _manganese_move_stack = Module["_manganese_move_stack"] = wasmExports["manganese_move_stack"];
  _manganese_set_stack_limit = Module["_manganese_set_stack_limit"] = wasmExports["manganese_set_stack_limit"];
  _manganese_start_stack_limit = Module["_manganese_start_stack_limit"] = wasmExports["manganese_start_stack_limit"];
  _manganese_set_permission = Module["_manganese_set_permission"] = wasmExports["manganese_set_permission"];
  _manganese_permission_answer = Module["_manganese_permission_answer"] = wasmExports["manganese_permission_answer"];
  _manganese_close_tab = Module["_manganese_close_tab"] = wasmExports["manganese_close_tab"];
  _manganese_leave = Module["_manganese_leave"] = wasmExports["manganese_leave"];
  _manganese_page_drag_cancel = Module["_manganese_page_drag_cancel"] = wasmExports["manganese_page_drag_cancel"];
  _manganese_timing_times = Module["_manganese_timing_times"] = wasmExports["manganese_timing_times"];
  _manganese_timing = Module["_manganese_timing"] = wasmExports["manganese_timing"];
  _manganese_touch_configure = Module["_manganese_touch_configure"] = wasmExports["manganese_touch_configure"];
  _manganese_touch = Module["_manganese_touch"] = wasmExports["manganese_touch"];
  _manganese_websocket_open = Module["_manganese_websocket_open"] = wasmExports["manganese_websocket_open"];
  _manganese_websocket_message = Module["_manganese_websocket_message"] = wasmExports["manganese_websocket_message"];
  _manganese_websocket_closing = Module["_manganese_websocket_closing"] = wasmExports["manganese_websocket_closing"];
  _manganese_websocket_closed = Module["_manganese_websocket_closed"] = wasmExports["manganese_websocket_closed"];
  _manganese_websocket_failed = Module["_manganese_websocket_failed"] = wasmExports["manganese_websocket_failed"];
  _manganese_websocket_drained = Module["_manganese_websocket_drained"] = wasmExports["manganese_websocket_drained"];
  _manganese_next_work = Module["_manganese_next_work"] = wasmExports["manganese_next_work"];
  _manganese_thread_prepared = Module["_manganese_thread_prepared"] = wasmExports["manganese_thread_prepared"];
  _wgpuDeviceAddRef = wasmExports["wgpuDeviceAddRef"];
  _pthread_self = wasmExports["pthread_self"];
  _emwgpuCreateBindGroup = wasmExports["emwgpuCreateBindGroup"];
  _emwgpuCreateBindGroupLayout = wasmExports["emwgpuCreateBindGroupLayout"];
  _emwgpuCreateCommandBuffer = wasmExports["emwgpuCreateCommandBuffer"];
  _emwgpuCreateCommandEncoder = wasmExports["emwgpuCreateCommandEncoder"];
  _emwgpuCreateComputePassEncoder = wasmExports["emwgpuCreateComputePassEncoder"];
  _emwgpuCreateComputePipeline = wasmExports["emwgpuCreateComputePipeline"];
  _emwgpuCreateExternalTexture = wasmExports["emwgpuCreateExternalTexture"];
  _emwgpuCreatePipelineLayout = wasmExports["emwgpuCreatePipelineLayout"];
  _emwgpuCreateQuerySet = wasmExports["emwgpuCreateQuerySet"];
  _emwgpuCreateRenderBundle = wasmExports["emwgpuCreateRenderBundle"];
  _emwgpuCreateRenderBundleEncoder = wasmExports["emwgpuCreateRenderBundleEncoder"];
  _emwgpuCreateRenderPassEncoder = wasmExports["emwgpuCreateRenderPassEncoder"];
  _emwgpuCreateRenderPipeline = wasmExports["emwgpuCreateRenderPipeline"];
  _emwgpuCreateSampler = wasmExports["emwgpuCreateSampler"];
  _emwgpuCreateSurface = wasmExports["emwgpuCreateSurface"];
  _emwgpuCreateTexture = wasmExports["emwgpuCreateTexture"];
  _emwgpuCreateTextureView = wasmExports["emwgpuCreateTextureView"];
  _emwgpuCreateAdapter = wasmExports["emwgpuCreateAdapter"];
  _emwgpuImportBuffer = wasmExports["emwgpuImportBuffer"];
  _emwgpuCreateDevice = wasmExports["emwgpuCreateDevice"];
  _emwgpuCreateQueue = wasmExports["emwgpuCreateQueue"];
  _emwgpuCreateShaderModule = wasmExports["emwgpuCreateShaderModule"];
  _emwgpuOnCompilationInfoCompleted = wasmExports["emwgpuOnCompilationInfoCompleted"];
  _emwgpuOnCreateComputePipelineCompleted = wasmExports["emwgpuOnCreateComputePipelineCompleted"];
  _emwgpuOnCreateRenderPipelineCompleted = wasmExports["emwgpuOnCreateRenderPipelineCompleted"];
  _emwgpuOnDeviceLostCompleted = wasmExports["emwgpuOnDeviceLostCompleted"];
  _emwgpuOnMapAsyncCompleted = wasmExports["emwgpuOnMapAsyncCompleted"];
  _emwgpuOnPopErrorScopeCompleted = wasmExports["emwgpuOnPopErrorScopeCompleted"];
  _emwgpuOnRequestAdapterCompleted = wasmExports["emwgpuOnRequestAdapterCompleted"];
  _emwgpuOnRequestDeviceCompleted = wasmExports["emwgpuOnRequestDeviceCompleted"];
  _emwgpuOnWorkDoneCompleted = wasmExports["emwgpuOnWorkDoneCompleted"];
  _emwgpuOnUncapturedError = wasmExports["emwgpuOnUncapturedError"];
  _ntohs = wasmExports["ntohs"];
  __Z23_v8_internal_Get_ObjectPv = Module["__Z23_v8_internal_Get_ObjectPv"] = wasmExports["_Z23_v8_internal_Get_ObjectPv"];
  __Z16_As_AbstractCodem = Module["__Z16_As_AbstractCodem"] = wasmExports["_Z16_As_AbstractCodem"];
  __Z16_As_AbstractCodeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_AbstractCodeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_AbstractCodeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_AccessorInfom = Module["__Z16_As_AccessorInfom"] = wasmExports["_Z16_As_AccessorInfom"];
  __Z16_As_AccessorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_AccessorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_AccessorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_AllocationSitem = Module["__Z18_As_AllocationSitem"] = wasmExports["_Z18_As_AllocationSitem"];
  __Z18_As_AllocationSiteRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_AllocationSiteRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_AllocationSiteRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z10_As_BigIntm = Module["__Z10_As_BigIntm"] = wasmExports["_Z10_As_BigIntm"];
  __Z10_As_BigIntRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z10_As_BigIntRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z10_As_BigIntRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_BigIntBasem = Module["__Z14_As_BigIntBasem"] = wasmExports["_Z14_As_BigIntBasem"];
  __Z14_As_BigIntBaseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_BigIntBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_BigIntBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z11_As_Booleanm = Module["__Z11_As_Booleanm"] = wasmExports["_Z11_As_Booleanm"];
  __Z11_As_BooleanRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z11_As_BooleanRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z11_As_BooleanRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z8_As_Cellm = Module["__Z8_As_Cellm"] = wasmExports["_Z8_As_Cellm"];
  __Z8_As_CellRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z8_As_CellRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z8_As_CellRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_CompilationCacheTablem = Module["__Z25_As_CompilationCacheTablem"] = wasmExports["_Z25_As_CompilationCacheTablem"];
  __Z25_As_CompilationCacheTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_CompilationCacheTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_CompilationCacheTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_ConsStringm = Module["__Z14_As_ConsStringm"] = wasmExports["_Z14_As_ConsStringm"];
  __Z14_As_ConsStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_ConsStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_ConsStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z11_As_Contextm = Module["__Z11_As_Contextm"] = wasmExports["_Z11_As_Contextm"];
  __Z11_As_ContextRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z11_As_ContextRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z11_As_ContextRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z15_As_ContextCellm = Module["__Z15_As_ContextCellm"] = wasmExports["_Z15_As_ContextCellm"];
  __Z15_As_ContextCellRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z15_As_ContextCellRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z15_As_ContextCellRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_CoverageInfom = Module["__Z16_As_CoverageInfom"] = wasmExports["_Z16_As_CoverageInfom"];
  __Z16_As_CoverageInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_CoverageInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_CoverageInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_CppHeapExternalObjectm = Module["__Z25_As_CppHeapExternalObjectm"] = wasmExports["_Z25_As_CppHeapExternalObjectm"];
  __Z25_As_CppHeapExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_CppHeapExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_CppHeapExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_CppGCManagedBasem = Module["__Z20_As_CppGCManagedBasem"] = wasmExports["_Z20_As_CppGCManagedBasem"];
  __Z20_As_CppGCManagedBaseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_CppGCManagedBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_CppGCManagedBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z15_As_DataHandlerm = Module["__Z15_As_DataHandlerm"] = wasmExports["_Z15_As_DataHandlerm"];
  __Z15_As_DataHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z15_As_DataHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z15_As_DataHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_DeoptimizationDatam = Module["__Z22_As_DeoptimizationDatam"] = wasmExports["_Z22_As_DeoptimizationDatam"];
  __Z22_As_DeoptimizationDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_DeoptimizationDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_DeoptimizationDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_DependentCodem = Module["__Z17_As_DependentCodem"] = wasmExports["_Z17_As_DependentCodem"];
  __Z17_As_DependentCodeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_DependentCodeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_DependentCodeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_DescriptorArraym = Module["__Z19_As_DescriptorArraym"] = wasmExports["_Z19_As_DescriptorArraym"];
  __Z19_As_DescriptorArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_DescriptorArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_DescriptorArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_DictionaryTemplateInfom = Module["__Z26_As_DictionaryTemplateInfom"] = wasmExports["_Z26_As_DictionaryTemplateInfom"];
  __Z26_As_DictionaryTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_DictionaryTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_DictionaryTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_DoubleStringCachem = Module["__Z21_As_DoubleStringCachem"] = wasmExports["_Z21_As_DoubleStringCachem"];
  __Z21_As_DoubleStringCacheRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_DoubleStringCacheRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_DoubleStringCacheRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_EmbedderDataArraym = Module["__Z21_As_EmbedderDataArraym"] = wasmExports["_Z21_As_EmbedderDataArraym"];
  __Z21_As_EmbedderDataArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_EmbedderDataArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_EmbedderDataArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_EphemeronHashTablem = Module["__Z22_As_EphemeronHashTablem"] = wasmExports["_Z22_As_EphemeronHashTablem"];
  __Z22_As_EphemeronHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_EphemeronHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_EphemeronHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_ExternalOneByteStringm = Module["__Z25_As_ExternalOneByteStringm"] = wasmExports["_Z25_As_ExternalOneByteStringm"];
  __Z25_As_ExternalOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_ExternalOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_ExternalOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_ExternalStringm = Module["__Z18_As_ExternalStringm"] = wasmExports["_Z18_As_ExternalStringm"];
  __Z18_As_ExternalStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_ExternalStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_ExternalStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_ExternalTwoByteStringm = Module["__Z25_As_ExternalTwoByteStringm"] = wasmExports["_Z25_As_ExternalTwoByteStringm"];
  __Z25_As_ExternalTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_ExternalTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_ExternalTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_FeedbackCellm = Module["__Z16_As_FeedbackCellm"] = wasmExports["_Z16_As_FeedbackCellm"];
  __Z16_As_FeedbackCellRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_FeedbackCellRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_FeedbackCellRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_FeedbackMetadatam = Module["__Z20_As_FeedbackMetadatam"] = wasmExports["_Z20_As_FeedbackMetadatam"];
  __Z20_As_FeedbackMetadataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_FeedbackMetadataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_FeedbackMetadataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_FeedbackVectorm = Module["__Z18_As_FeedbackVectorm"] = wasmExports["_Z18_As_FeedbackVectorm"];
  __Z18_As_FeedbackVectorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_FeedbackVectorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_FeedbackVectorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_FunctionTemplateInfom = Module["__Z24_As_FunctionTemplateInfom"] = wasmExports["_Z24_As_FunctionTemplateInfom"];
  __Z24_As_FunctionTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_FunctionTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_FunctionTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_FixedArrayBasem = Module["__Z18_As_FixedArrayBasem"] = wasmExports["_Z18_As_FixedArrayBasem"];
  __Z18_As_FixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_FixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_FixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_FixedArrayExactm = Module["__Z19_As_FixedArrayExactm"] = wasmExports["_Z19_As_FixedArrayExactm"];
  __Z19_As_FixedArrayExactRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_FixedArrayExactRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_FixedArrayExactRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z11_As_Foreignm = Module["__Z11_As_Foreignm"] = wasmExports["_Z11_As_Foreignm"];
  __Z11_As_ForeignRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z11_As_ForeignRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z11_As_ForeignRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_FreeSpacem = Module["__Z13_As_FreeSpacem"] = wasmExports["_Z13_As_FreeSpacem"];
  __Z13_As_FreeSpaceRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_FreeSpaceRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_FreeSpaceRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_GcSafeCodem = Module["__Z14_As_GcSafeCodem"] = wasmExports["_Z14_As_GcSafeCodem"];
  __Z14_As_GcSafeCodeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_GcSafeCodeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_GcSafeCodeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_GlobalDictionarym = Module["__Z20_As_GlobalDictionarym"] = wasmExports["_Z20_As_GlobalDictionarym"];
  __Z20_As_GlobalDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_GlobalDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_GlobalDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_HashSeedWrapperm = Module["__Z19_As_HashSeedWrapperm"] = wasmExports["_Z19_As_HashSeedWrapperm"];
  __Z19_As_HashSeedWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_HashSeedWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_HashSeedWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_HeapNumberm = Module["__Z14_As_HeapNumberm"] = wasmExports["_Z14_As_HeapNumberm"];
  __Z14_As_HeapNumberRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_HeapNumberRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_HeapNumberRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_InterceptorInfom = Module["__Z19_As_InterceptorInfom"] = wasmExports["_Z19_As_InterceptorInfom"];
  __Z19_As_InterceptorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_InterceptorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_InterceptorInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_InternalizedStringm = Module["__Z22_As_InternalizedStringm"] = wasmExports["_Z22_As_InternalizedStringm"];
  __Z22_As_InternalizedStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_InternalizedStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_InternalizedStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSArgumentsObjectm = Module["__Z21_As_JSArgumentsObjectm"] = wasmExports["_Z21_As_JSArgumentsObjectm"];
  __Z21_As_JSArgumentsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSArgumentsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSArgumentsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z11_As_JSArraym = Module["__Z11_As_JSArraym"] = wasmExports["_Z11_As_JSArraym"];
  __Z11_As_JSArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z11_As_JSArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z11_As_JSArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSArrayBufferm = Module["__Z17_As_JSArrayBufferm"] = wasmExports["_Z17_As_JSArrayBufferm"];
  __Z17_As_JSArrayBufferRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSArrayBufferRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSArrayBufferRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSArrayBufferViewm = Module["__Z21_As_JSArrayBufferViewm"] = wasmExports["_Z21_As_JSArrayBufferViewm"];
  __Z21_As_JSArrayBufferViewRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSArrayBufferViewRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSArrayBufferViewRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_JSArrayIteratorm = Module["__Z19_As_JSArrayIteratorm"] = wasmExports["_Z19_As_JSArrayIteratorm"];
  __Z19_As_JSArrayIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_JSArrayIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_JSArrayIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_JSAsyncFromSyncIteratorm = Module["__Z27_As_JSAsyncFromSyncIteratorm"] = wasmExports["_Z27_As_JSAsyncFromSyncIteratorm"];
  __Z27_As_JSAsyncFromSyncIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_JSAsyncFromSyncIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_JSAsyncFromSyncIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_JSAsyncFunctionObjectm = Module["__Z25_As_JSAsyncFunctionObjectm"] = wasmExports["_Z25_As_JSAsyncFunctionObjectm"];
  __Z25_As_JSAsyncFunctionObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_JSAsyncFunctionObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_JSAsyncFunctionObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSAsyncGeneratorObjectm = Module["__Z26_As_JSAsyncGeneratorObjectm"] = wasmExports["_Z26_As_JSAsyncGeneratorObjectm"];
  __Z26_As_JSAsyncGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSAsyncGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSAsyncGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_JSAtomicsConditionm = Module["__Z22_As_JSAtomicsConditionm"] = wasmExports["_Z22_As_JSAtomicsConditionm"];
  __Z22_As_JSAtomicsConditionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_JSAtomicsConditionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_JSAtomicsConditionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_JSAtomicsMutexm = Module["__Z18_As_JSAtomicsMutexm"] = wasmExports["_Z18_As_JSAtomicsMutexm"];
  __Z18_As_JSAtomicsMutexRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_JSAtomicsMutexRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_JSAtomicsMutexRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_JSBoundFunctionm = Module["__Z19_As_JSBoundFunctionm"] = wasmExports["_Z19_As_JSBoundFunctionm"];
  __Z19_As_JSBoundFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_JSBoundFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_JSBoundFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_JSCollectionm = Module["__Z16_As_JSCollectionm"] = wasmExports["_Z16_As_JSCollectionm"];
  __Z16_As_JSCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_JSCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_JSCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_JSCollectionIteratorm = Module["__Z24_As_JSCollectionIteratorm"] = wasmExports["_Z24_As_JSCollectionIteratorm"];
  __Z24_As_JSCollectionIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_JSCollectionIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_JSCollectionIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSCustomElementsObjectm = Module["__Z26_As_JSCustomElementsObjectm"] = wasmExports["_Z26_As_JSCustomElementsObjectm"];
  __Z26_As_JSCustomElementsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSCustomElementsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSCustomElementsObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_JSDataViewm = Module["__Z14_As_JSDataViewm"] = wasmExports["_Z14_As_JSDataViewm"];
  __Z14_As_JSDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_JSDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_JSDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z31_As_JSDataViewOrRabGsabDataViewm = Module["__Z31_As_JSDataViewOrRabGsabDataViewm"] = wasmExports["_Z31_As_JSDataViewOrRabGsabDataViewm"];
  __Z31_As_JSDataViewOrRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z31_As_JSDataViewOrRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z31_As_JSDataViewOrRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z10_As_JSDatem = Module["__Z10_As_JSDatem"] = wasmExports["_Z10_As_JSDatem"];
  __Z10_As_JSDateRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z10_As_JSDateRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z10_As_JSDateRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_JSDisposableStackBasem = Module["__Z25_As_JSDisposableStackBasem"] = wasmExports["_Z25_As_JSDisposableStackBasem"];
  __Z25_As_JSDisposableStackBaseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_JSDisposableStackBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_JSDisposableStackBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_JSSyncDisposableStackm = Module["__Z25_As_JSSyncDisposableStackm"] = wasmExports["_Z25_As_JSSyncDisposableStackm"];
  __Z25_As_JSSyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_JSSyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_JSSyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSAsyncDisposableStackm = Module["__Z26_As_JSAsyncDisposableStackm"] = wasmExports["_Z26_As_JSAsyncDisposableStackm"];
  __Z26_As_JSAsyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSAsyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSAsyncDisposableStackRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_JSExternalObjectm = Module["__Z20_As_JSExternalObjectm"] = wasmExports["_Z20_As_JSExternalObjectm"];
  __Z20_As_JSExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_JSExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_JSExternalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSFinalizationRegistrym = Module["__Z26_As_JSFinalizationRegistrym"] = wasmExports["_Z26_As_JSFinalizationRegistrym"];
  __Z26_As_JSFinalizationRegistryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSFinalizationRegistryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSFinalizationRegistryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_JSFunctionm = Module["__Z14_As_JSFunctionm"] = wasmExports["_Z14_As_JSFunctionm"];
  __Z14_As_JSFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_JSFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_JSFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z30_As_JSFunctionWithoutPrototypem = Module["__Z30_As_JSFunctionWithoutPrototypem"] = wasmExports["_Z30_As_JSFunctionWithoutPrototypem"];
  __Z30_As_JSFunctionWithoutPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z30_As_JSFunctionWithoutPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z30_As_JSFunctionWithoutPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_JSFunctionWithPrototypem = Module["__Z27_As_JSFunctionWithPrototypem"] = wasmExports["_Z27_As_JSFunctionWithPrototypem"];
  __Z27_As_JSFunctionWithPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_JSFunctionWithPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_JSFunctionWithPrototypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionm = Module["__Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionm"] = wasmExports["_Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionm"];
  __Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z46_As_JSFunctionOrBoundFunctionOrWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSGeneratorObjectm = Module["__Z21_As_JSGeneratorObjectm"] = wasmExports["_Z21_As_JSGeneratorObjectm"];
  __Z21_As_JSGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSGeneratorObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_JSGlobalObjectm = Module["__Z18_As_JSGlobalObjectm"] = wasmExports["_Z18_As_JSGlobalObjectm"];
  __Z18_As_JSGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_JSGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_JSGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSGlobalProxym = Module["__Z17_As_JSGlobalProxym"] = wasmExports["_Z17_As_JSGlobalProxym"];
  __Z17_As_JSGlobalProxyRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSGlobalProxyRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSGlobalProxyRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_JSIteratorHelperm = Module["__Z20_As_JSIteratorHelperm"] = wasmExports["_Z20_As_JSIteratorHelperm"];
  __Z20_As_JSIteratorHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_JSIteratorHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_JSIteratorHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSIteratorHelperSimplem = Module["__Z26_As_JSIteratorHelperSimplem"] = wasmExports["_Z26_As_JSIteratorHelperSimplem"];
  __Z26_As_JSIteratorHelperSimpleRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSIteratorHelperSimpleRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSIteratorHelperSimpleRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSIteratorFilterHelperm = Module["__Z26_As_JSIteratorFilterHelperm"] = wasmExports["_Z26_As_JSIteratorFilterHelperm"];
  __Z26_As_JSIteratorFilterHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSIteratorFilterHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSIteratorFilterHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_JSIteratorMapHelperm = Module["__Z23_As_JSIteratorMapHelperm"] = wasmExports["_Z23_As_JSIteratorMapHelperm"];
  __Z23_As_JSIteratorMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_JSIteratorMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_JSIteratorMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_JSIteratorTakeHelperm = Module["__Z24_As_JSIteratorTakeHelperm"] = wasmExports["_Z24_As_JSIteratorTakeHelperm"];
  __Z24_As_JSIteratorTakeHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_JSIteratorTakeHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_JSIteratorTakeHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_JSIteratorDropHelperm = Module["__Z24_As_JSIteratorDropHelperm"] = wasmExports["_Z24_As_JSIteratorDropHelperm"];
  __Z24_As_JSIteratorDropHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_JSIteratorDropHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_JSIteratorDropHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_JSIteratorFlatMapHelperm = Module["__Z27_As_JSIteratorFlatMapHelperm"] = wasmExports["_Z27_As_JSIteratorFlatMapHelperm"];
  __Z27_As_JSIteratorFlatMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_JSIteratorFlatMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_JSIteratorFlatMapHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSIteratorConcatHelperm = Module["__Z26_As_JSIteratorConcatHelperm"] = wasmExports["_Z26_As_JSIteratorConcatHelperm"];
  __Z26_As_JSIteratorConcatHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSIteratorConcatHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSIteratorConcatHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_JSIteratorZipHelperm = Module["__Z23_As_JSIteratorZipHelperm"] = wasmExports["_Z23_As_JSIteratorZipHelperm"];
  __Z23_As_JSIteratorZipHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_JSIteratorZipHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_JSIteratorZipHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z28_As_JSIteratorZipKeyedHelperm = Module["__Z28_As_JSIteratorZipKeyedHelperm"] = wasmExports["_Z28_As_JSIteratorZipKeyedHelperm"];
  __Z28_As_JSIteratorZipKeyedHelperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z28_As_JSIteratorZipKeyedHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z28_As_JSIteratorZipKeyedHelperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z9_As_JSMapm = Module["__Z9_As_JSMapm"] = wasmExports["_Z9_As_JSMapm"];
  __Z9_As_JSMapRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z9_As_JSMapRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z9_As_JSMapRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSMapIteratorm = Module["__Z17_As_JSMapIteratorm"] = wasmExports["_Z17_As_JSMapIteratorm"];
  __Z17_As_JSMapIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSMapIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSMapIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_JSMessageObjectm = Module["__Z19_As_JSMessageObjectm"] = wasmExports["_Z19_As_JSMessageObjectm"];
  __Z19_As_JSMessageObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_JSMessageObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_JSMessageObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSModuleNamespacem = Module["__Z21_As_JSModuleNamespacem"] = wasmExports["_Z21_As_JSModuleNamespacem"];
  __Z21_As_JSModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z29_As_JSDeferredModuleNamespacem = Module["__Z29_As_JSDeferredModuleNamespacem"] = wasmExports["_Z29_As_JSDeferredModuleNamespacem"];
  __Z29_As_JSDeferredModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z29_As_JSDeferredModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z29_As_JSDeferredModuleNamespaceRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z12_As_JSObjectm = Module["__Z12_As_JSObjectm"] = wasmExports["_Z12_As_JSObjectm"];
  __Z12_As_JSObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z12_As_JSObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z12_As_JSObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z32_As_JSAPIObjectWithEmbedderSlotsm = Module["__Z32_As_JSAPIObjectWithEmbedderSlotsm"] = wasmExports["_Z32_As_JSAPIObjectWithEmbedderSlotsm"];
  __Z32_As_JSAPIObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z32_As_JSAPIObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z32_As_JSAPIObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z29_As_JSObjectWithEmbedderSlotsm = Module["__Z29_As_JSObjectWithEmbedderSlotsm"] = wasmExports["_Z29_As_JSObjectWithEmbedderSlotsm"];
  __Z29_As_JSObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z29_As_JSObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z29_As_JSObjectWithEmbedderSlotsRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_JSPrimitiveWrapperm = Module["__Z22_As_JSPrimitiveWrapperm"] = wasmExports["_Z22_As_JSPrimitiveWrapperm"];
  __Z22_As_JSPrimitiveWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_JSPrimitiveWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_JSPrimitiveWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_JSPromisem = Module["__Z13_As_JSPromisem"] = wasmExports["_Z13_As_JSPromisem"];
  __Z13_As_JSPromiseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_JSPromiseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_JSPromiseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z11_As_JSProxym = Module["__Z11_As_JSProxym"] = wasmExports["_Z11_As_JSProxym"];
  __Z11_As_JSProxyRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z11_As_JSProxyRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z11_As_JSProxyRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSRabGsabDataViewm = Module["__Z21_As_JSRabGsabDataViewm"] = wasmExports["_Z21_As_JSRabGsabDataViewm"];
  __Z21_As_JSRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSRabGsabDataViewRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_JSRawJsonm = Module["__Z13_As_JSRawJsonm"] = wasmExports["_Z13_As_JSRawJsonm"];
  __Z13_As_JSRawJsonRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_JSRawJsonRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_JSRawJsonRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_JSReceiverm = Module["__Z14_As_JSReceiverm"] = wasmExports["_Z14_As_JSReceiverm"];
  __Z14_As_JSReceiverRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_JSReceiverRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_JSReceiverRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z12_As_JSRegExpm = Module["__Z12_As_JSRegExpm"] = wasmExports["_Z12_As_JSRegExpm"];
  __Z12_As_JSRegExpRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z12_As_JSRegExpRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z12_As_JSRegExpRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSRegExpStringIteratorm = Module["__Z26_As_JSRegExpStringIteratorm"] = wasmExports["_Z26_As_JSRegExpStringIteratorm"];
  __Z26_As_JSRegExpStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSRegExpStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSRegExpStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z9_As_JSSetm = Module["__Z9_As_JSSetm"] = wasmExports["_Z9_As_JSSetm"];
  __Z9_As_JSSetRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z9_As_JSSetRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z9_As_JSSetRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSSetIteratorm = Module["__Z17_As_JSSetIteratorm"] = wasmExports["_Z17_As_JSSetIteratorm"];
  __Z17_As_JSSetIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSSetIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSSetIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSShadowRealmm = Module["__Z17_As_JSShadowRealmm"] = wasmExports["_Z17_As_JSShadowRealmm"];
  __Z17_As_JSShadowRealmRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSShadowRealmRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSShadowRealmRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSSharedArraym = Module["__Z17_As_JSSharedArraym"] = wasmExports["_Z17_As_JSSharedArraym"];
  __Z17_As_JSSharedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSSharedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSSharedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_JSSharedStructm = Module["__Z18_As_JSSharedStructm"] = wasmExports["_Z18_As_JSSharedStructm"];
  __Z18_As_JSSharedStructRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_JSSharedStructRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_JSSharedStructRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_JSSpecialObjectm = Module["__Z19_As_JSSpecialObjectm"] = wasmExports["_Z19_As_JSSpecialObjectm"];
  __Z19_As_JSSpecialObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_JSSpecialObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_JSSpecialObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_JSStringIteratorm = Module["__Z20_As_JSStringIteratorm"] = wasmExports["_Z20_As_JSStringIteratorm"];
  __Z20_As_JSStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_JSStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_JSStringIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z30_As_JSSynchronizationPrimitivem = Module["__Z30_As_JSSynchronizationPrimitivem"] = wasmExports["_Z30_As_JSSynchronizationPrimitivem"];
  __Z30_As_JSSynchronizationPrimitiveRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z30_As_JSSynchronizationPrimitiveRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z30_As_JSSynchronizationPrimitiveRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_JSDetachedTypedArraym = Module["__Z24_As_JSDetachedTypedArraym"] = wasmExports["_Z24_As_JSDetachedTypedArraym"];
  __Z24_As_JSDetachedTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_JSDetachedTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_JSDetachedTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_JSTypedArraym = Module["__Z16_As_JSTypedArraym"] = wasmExports["_Z16_As_JSTypedArraym"];
  __Z16_As_JSTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_JSTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_JSTypedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_JSValidIteratorWrapperm = Module["__Z26_As_JSValidIteratorWrapperm"] = wasmExports["_Z26_As_JSValidIteratorWrapperm"];
  __Z26_As_JSValidIteratorWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_JSValidIteratorWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_JSValidIteratorWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_JSWeakCollectionm = Module["__Z20_As_JSWeakCollectionm"] = wasmExports["_Z20_As_JSWeakCollectionm"];
  __Z20_As_JSWeakCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_JSWeakCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_JSWeakCollectionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_JSWeakRefm = Module["__Z13_As_JSWeakRefm"] = wasmExports["_Z13_As_JSWeakRefm"];
  __Z13_As_JSWeakRefRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_JSWeakRefRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_JSWeakRefRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_JSWeakMapm = Module["__Z13_As_JSWeakMapm"] = wasmExports["_Z13_As_JSWeakMapm"];
  __Z13_As_JSWeakMapRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_JSWeakMapRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_JSWeakMapRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_JSWeakSetm = Module["__Z13_As_JSWeakSetm"] = wasmExports["_Z13_As_JSWeakSetm"];
  __Z13_As_JSWeakSetRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_JSWeakSetRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_JSWeakSetRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSWrappedFunctionm = Module["__Z21_As_JSWrappedFunctionm"] = wasmExports["_Z21_As_JSWrappedFunctionm"];
  __Z21_As_JSWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSWrappedFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z15_As_LoadHandlerm = Module["__Z15_As_LoadHandlerm"] = wasmExports["_Z15_As_LoadHandlerm"];
  __Z15_As_LoadHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z15_As_LoadHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z15_As_LoadHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z7_As_Mapm = Module["__Z7_As_Mapm"] = wasmExports["_Z7_As_Mapm"];
  __Z7_As_MapRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z7_As_MapRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z7_As_MapRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_MegaDomHandlerm = Module["__Z18_As_MegaDomHandlerm"] = wasmExports["_Z18_As_MegaDomHandlerm"];
  __Z18_As_MegaDomHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_MegaDomHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_MegaDomHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z10_As_Modulem = Module["__Z10_As_Modulem"] = wasmExports["_Z10_As_Modulem"];
  __Z10_As_ModuleRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z10_As_ModuleRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z10_As_ModuleRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_Microtaskm = Module["__Z13_As_Microtaskm"] = wasmExports["_Z13_As_Microtaskm"];
  __Z13_As_MicrotaskRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_MicrotaskRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_MicrotaskRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z8_As_Namem = Module["__Z8_As_Namem"] = wasmExports["_Z8_As_Namem"];
  __Z8_As_NameRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z8_As_NameRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z8_As_NameRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_NameDictionarym = Module["__Z18_As_NameDictionarym"] = wasmExports["_Z18_As_NameDictionarym"];
  __Z18_As_NameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_NameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_NameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_NameToIndexHashTablem = Module["__Z24_As_NameToIndexHashTablem"] = wasmExports["_Z24_As_NameToIndexHashTablem"];
  __Z24_As_NameToIndexHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_NameToIndexHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_NameToIndexHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_NativeContextm = Module["__Z17_As_NativeContextm"] = wasmExports["_Z17_As_NativeContextm"];
  __Z17_As_NativeContextRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_NativeContextRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_NativeContextRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_NormalizedMapCachem = Module["__Z22_As_NormalizedMapCachem"] = wasmExports["_Z22_As_NormalizedMapCachem"];
  __Z22_As_NormalizedMapCacheRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_NormalizedMapCacheRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_NormalizedMapCacheRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_NumberDictionarym = Module["__Z20_As_NumberDictionarym"] = wasmExports["_Z20_As_NumberDictionarym"];
  __Z20_As_NumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_NumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_NumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_ObjectHashSetm = Module["__Z17_As_ObjectHashSetm"] = wasmExports["_Z17_As_ObjectHashSetm"];
  __Z17_As_ObjectHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_ObjectHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_ObjectHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_ObjectHashTablem = Module["__Z19_As_ObjectHashTablem"] = wasmExports["_Z19_As_ObjectHashTablem"];
  __Z19_As_ObjectHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_ObjectHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_ObjectHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_ObjectTemplateInfom = Module["__Z22_As_ObjectTemplateInfom"] = wasmExports["_Z22_As_ObjectTemplateInfom"];
  __Z22_As_ObjectTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_ObjectTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_ObjectTemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_ObjectTwoHashTablem = Module["__Z22_As_ObjectTwoHashTablem"] = wasmExports["_Z22_As_ObjectTwoHashTablem"];
  __Z22_As_ObjectTwoHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_ObjectTwoHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_ObjectTwoHashTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z11_As_Oddballm = Module["__Z11_As_Oddballm"] = wasmExports["_Z11_As_Oddballm"];
  __Z11_As_OddballRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z11_As_OddballRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z11_As_OddballRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z32_As_OnHeapBasicBlockProfilerDatam = Module["__Z32_As_OnHeapBasicBlockProfilerDatam"] = wasmExports["_Z32_As_OnHeapBasicBlockProfilerDatam"];
  __Z32_As_OnHeapBasicBlockProfilerDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z32_As_OnHeapBasicBlockProfilerDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z32_As_OnHeapBasicBlockProfilerDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z8_As_Holem = Module["__Z8_As_Holem"] = wasmExports["_Z8_As_Holem"];
  __Z8_As_HoleRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z8_As_HoleRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z8_As_HoleRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_OrderedHashMapm = Module["__Z18_As_OrderedHashMapm"] = wasmExports["_Z18_As_OrderedHashMapm"];
  __Z18_As_OrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_OrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_OrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_OrderedHashSetm = Module["__Z18_As_OrderedHashSetm"] = wasmExports["_Z18_As_OrderedHashSetm"];
  __Z18_As_OrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_OrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_OrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_OrderedNameDictionarym = Module["__Z25_As_OrderedNameDictionarym"] = wasmExports["_Z25_As_OrderedNameDictionarym"];
  __Z25_As_OrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_OrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_OrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_PreparseDatam = Module["__Z16_As_PreparseDatam"] = wasmExports["_Z16_As_PreparseDatam"];
  __Z16_As_PreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_PreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_PreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_PrimitiveHeapObjectm = Module["__Z23_As_PrimitiveHeapObjectm"] = wasmExports["_Z23_As_PrimitiveHeapObjectm"];
  __Z23_As_PrimitiveHeapObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_PrimitiveHeapObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_PrimitiveHeapObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_PromiseReactionJobTaskm = Module["__Z26_As_PromiseReactionJobTaskm"] = wasmExports["_Z26_As_PromiseReactionJobTaskm"];
  __Z26_As_PromiseReactionJobTaskRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_PromiseReactionJobTaskRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_PromiseReactionJobTaskRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_PropertyArraym = Module["__Z17_As_PropertyArraym"] = wasmExports["_Z17_As_PropertyArraym"];
  __Z17_As_PropertyArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_PropertyArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_PropertyArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_PropertyCellm = Module["__Z16_As_PropertyCellm"] = wasmExports["_Z16_As_PropertyCellm"];
  __Z16_As_PropertyCellRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_PropertyCellRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_PropertyCellRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_ScopeInfom = Module["__Z13_As_ScopeInfom"] = wasmExports["_Z13_As_ScopeInfom"];
  __Z13_As_ScopeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_ScopeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_ScopeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_SeqOneByteStringm = Module["__Z20_As_SeqOneByteStringm"] = wasmExports["_Z20_As_SeqOneByteStringm"];
  __Z20_As_SeqOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_SeqOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_SeqOneByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_SeqStringm = Module["__Z13_As_SeqStringm"] = wasmExports["_Z13_As_SeqStringm"];
  __Z13_As_SeqStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_SeqStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_SeqStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_SeqTwoByteStringm = Module["__Z20_As_SeqTwoByteStringm"] = wasmExports["_Z20_As_SeqTwoByteStringm"];
  __Z20_As_SeqTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_SeqTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_SeqTwoByteStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_SharedFunctionInfom = Module["__Z22_As_SharedFunctionInfom"] = wasmExports["_Z22_As_SharedFunctionInfom"];
  __Z22_As_SharedFunctionInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_SharedFunctionInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_SharedFunctionInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_SimpleNameDictionarym = Module["__Z24_As_SimpleNameDictionarym"] = wasmExports["_Z24_As_SimpleNameDictionarym"];
  __Z24_As_SimpleNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_SimpleNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_SimpleNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_SimpleNumberDictionarym = Module["__Z26_As_SimpleNumberDictionarym"] = wasmExports["_Z26_As_SimpleNumberDictionarym"];
  __Z26_As_SimpleNumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_SimpleNumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_SimpleNumberDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_SlicedStringm = Module["__Z16_As_SlicedStringm"] = wasmExports["_Z16_As_SlicedStringm"];
  __Z16_As_SlicedStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_SlicedStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_SlicedStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_SmallOrderedHashMapm = Module["__Z23_As_SmallOrderedHashMapm"] = wasmExports["_Z23_As_SmallOrderedHashMapm"];
  __Z23_As_SmallOrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_SmallOrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_SmallOrderedHashMapRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_SmallOrderedHashSetm = Module["__Z23_As_SmallOrderedHashSetm"] = wasmExports["_Z23_As_SmallOrderedHashSetm"];
  __Z23_As_SmallOrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_SmallOrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_SmallOrderedHashSetRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z30_As_SmallOrderedNameDictionarym = Module["__Z30_As_SmallOrderedNameDictionarym"] = wasmExports["_Z30_As_SmallOrderedNameDictionarym"];
  __Z30_As_SmallOrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z30_As_SmallOrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z30_As_SmallOrderedNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_SortStatem = Module["__Z13_As_SortStatem"] = wasmExports["_Z13_As_SortStatem"];
  __Z13_As_SortStateRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_SortStateRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_SortStateRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_SourceTextModulem = Module["__Z20_As_SourceTextModulem"] = wasmExports["_Z20_As_SourceTextModulem"];
  __Z20_As_SourceTextModuleRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_SourceTextModuleRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_SourceTextModuleRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_SourceTextModuleInfom = Module["__Z24_As_SourceTextModuleInfom"] = wasmExports["_Z24_As_SourceTextModuleInfom"];
  __Z24_As_SourceTextModuleInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_SourceTextModuleInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_SourceTextModuleInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_StoreHandlerm = Module["__Z16_As_StoreHandlerm"] = wasmExports["_Z16_As_StoreHandlerm"];
  __Z16_As_StoreHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_StoreHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_StoreHandlerRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z10_As_Stringm = Module["__Z10_As_Stringm"] = wasmExports["_Z10_As_Stringm"];
  __Z10_As_StringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z10_As_StringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z10_As_StringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_StringSetm = Module["__Z13_As_StringSetm"] = wasmExports["_Z13_As_StringSetm"];
  __Z13_As_StringSetRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_StringSetRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_StringSetRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_RegisteredSymbolTablem = Module["__Z25_As_RegisteredSymbolTablem"] = wasmExports["_Z25_As_RegisteredSymbolTablem"];
  __Z25_As_RegisteredSymbolTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_RegisteredSymbolTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_RegisteredSymbolTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z10_As_Structm = Module["__Z10_As_Structm"] = wasmExports["_Z10_As_Structm"];
  __Z10_As_StructRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z10_As_StructRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z10_As_StructRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_SwissNameDictionarym = Module["__Z23_As_SwissNameDictionarym"] = wasmExports["_Z23_As_SwissNameDictionarym"];
  __Z23_As_SwissNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_SwissNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_SwissNameDictionaryRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z10_As_Symbolm = Module["__Z10_As_Symbolm"] = wasmExports["_Z10_As_Symbolm"];
  __Z10_As_SymbolRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z10_As_SymbolRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z10_As_SymbolRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_SyntheticModulem = Module["__Z19_As_SyntheticModulem"] = wasmExports["_Z19_As_SyntheticModulem"];
  __Z19_As_SyntheticModuleRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_SyntheticModuleRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_SyntheticModuleRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_TemplateInfom = Module["__Z16_As_TemplateInfom"] = wasmExports["_Z16_As_TemplateInfom"];
  __Z16_As_TemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_TemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_TemplateInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z30_As_TemplateInfoWithPropertiesm = Module["__Z30_As_TemplateInfoWithPropertiesm"] = wasmExports["_Z30_As_TemplateInfoWithPropertiesm"];
  __Z30_As_TemplateInfoWithPropertiesRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z30_As_TemplateInfoWithPropertiesRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z30_As_TemplateInfoWithPropertiesRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_TemplateLiteralObjectm = Module["__Z25_As_TemplateLiteralObjectm"] = wasmExports["_Z25_As_TemplateLiteralObjectm"];
  __Z25_As_TemplateLiteralObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_TemplateLiteralObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_TemplateLiteralObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_ThinStringm = Module["__Z14_As_ThinStringm"] = wasmExports["_Z14_As_ThinStringm"];
  __Z14_As_ThinStringRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_ThinStringRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_ThinStringRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_TransitionArraym = Module["__Z19_As_TransitionArraym"] = wasmExports["_Z19_As_TransitionArraym"];
  __Z19_As_TransitionArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_TransitionArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_TransitionArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_TurbofanBitsetTypem = Module["__Z22_As_TurbofanBitsetTypem"] = wasmExports["_Z22_As_TurbofanBitsetTypem"];
  __Z22_As_TurbofanBitsetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_TurbofanBitsetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_TurbofanBitsetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z28_As_TurbofanHeapConstantTypem = Module["__Z28_As_TurbofanHeapConstantTypem"] = wasmExports["_Z28_As_TurbofanHeapConstantTypem"];
  __Z28_As_TurbofanHeapConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z28_As_TurbofanHeapConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z28_As_TurbofanHeapConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z35_As_TurbofanOtherNumberConstantTypem = Module["__Z35_As_TurbofanOtherNumberConstantTypem"] = wasmExports["_Z35_As_TurbofanOtherNumberConstantTypem"];
  __Z35_As_TurbofanOtherNumberConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z35_As_TurbofanOtherNumberConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z35_As_TurbofanOtherNumberConstantTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_TurbofanRangeTypem = Module["__Z21_As_TurbofanRangeTypem"] = wasmExports["_Z21_As_TurbofanRangeTypem"];
  __Z21_As_TurbofanRangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_TurbofanRangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_TurbofanRangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_TurbofanTypem = Module["__Z16_As_TurbofanTypem"] = wasmExports["_Z16_As_TurbofanTypem"];
  __Z16_As_TurbofanTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_TurbofanTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_TurbofanTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_TurbofanUnionTypem = Module["__Z21_As_TurbofanUnionTypem"] = wasmExports["_Z21_As_TurbofanUnionTypem"];
  __Z21_As_TurbofanUnionTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_TurbofanUnionTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_TurbofanUnionTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z30_As_TurboshaftFloat64RangeTypem = Module["__Z30_As_TurboshaftFloat64RangeTypem"] = wasmExports["_Z30_As_TurboshaftFloat64RangeTypem"];
  __Z30_As_TurboshaftFloat64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z30_As_TurboshaftFloat64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z30_As_TurboshaftFloat64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z28_As_TurboshaftFloat64SetTypem = Module["__Z28_As_TurboshaftFloat64SetTypem"] = wasmExports["_Z28_As_TurboshaftFloat64SetTypem"];
  __Z28_As_TurboshaftFloat64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z28_As_TurboshaftFloat64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z28_As_TurboshaftFloat64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_TurboshaftFloat64Typem = Module["__Z25_As_TurboshaftFloat64Typem"] = wasmExports["_Z25_As_TurboshaftFloat64Typem"];
  __Z25_As_TurboshaftFloat64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_TurboshaftFloat64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_TurboshaftFloat64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_TurboshaftTypem = Module["__Z18_As_TurboshaftTypem"] = wasmExports["_Z18_As_TurboshaftTypem"];
  __Z18_As_TurboshaftTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_TurboshaftTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_TurboshaftTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z29_As_TurboshaftWord32RangeTypem = Module["__Z29_As_TurboshaftWord32RangeTypem"] = wasmExports["_Z29_As_TurboshaftWord32RangeTypem"];
  __Z29_As_TurboshaftWord32RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z29_As_TurboshaftWord32RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z29_As_TurboshaftWord32RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_TurboshaftWord32SetTypem = Module["__Z27_As_TurboshaftWord32SetTypem"] = wasmExports["_Z27_As_TurboshaftWord32SetTypem"];
  __Z27_As_TurboshaftWord32SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_TurboshaftWord32SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_TurboshaftWord32SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_TurboshaftWord32Typem = Module["__Z24_As_TurboshaftWord32Typem"] = wasmExports["_Z24_As_TurboshaftWord32Typem"];
  __Z24_As_TurboshaftWord32TypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_TurboshaftWord32TypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_TurboshaftWord32TypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z29_As_TurboshaftWord64RangeTypem = Module["__Z29_As_TurboshaftWord64RangeTypem"] = wasmExports["_Z29_As_TurboshaftWord64RangeTypem"];
  __Z29_As_TurboshaftWord64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z29_As_TurboshaftWord64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z29_As_TurboshaftWord64RangeTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_TurboshaftWord64SetTypem = Module["__Z27_As_TurboshaftWord64SetTypem"] = wasmExports["_Z27_As_TurboshaftWord64SetTypem"];
  __Z27_As_TurboshaftWord64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_TurboshaftWord64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_TurboshaftWord64SetTypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_TurboshaftWord64Typem = Module["__Z24_As_TurboshaftWord64Typem"] = wasmExports["_Z24_As_TurboshaftWord64Typem"];
  __Z24_As_TurboshaftWord64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_TurboshaftWord64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_TurboshaftWord64TypeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_WasmArraym = Module["__Z13_As_WasmArraym"] = wasmExports["_Z13_As_WasmArraym"];
  __Z13_As_WasmArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_WasmArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_WasmArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z26_As_WasmContinuationObjectm = Module["__Z26_As_WasmContinuationObjectm"] = wasmExports["_Z26_As_WasmContinuationObjectm"];
  __Z26_As_WasmContinuationObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z26_As_WasmContinuationObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z26_As_WasmContinuationObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_WasmCustomMapm = Module["__Z17_As_WasmCustomMapm"] = wasmExports["_Z17_As_WasmCustomMapm"];
  __Z17_As_WasmCustomMapRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_WasmCustomMapRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_WasmCustomMapRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_WasmCustomMapWrapperm = Module["__Z24_As_WasmCustomMapWrapperm"] = wasmExports["_Z24_As_WasmCustomMapWrapperm"];
  __Z24_As_WasmCustomMapWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_WasmCustomMapWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_WasmCustomMapWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_WasmExceptionPackagem = Module["__Z24_As_WasmExceptionPackagem"] = wasmExports["_Z24_As_WasmExceptionPackagem"];
  __Z24_As_WasmExceptionPackageRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_WasmExceptionPackageRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_WasmExceptionPackageRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_WasmFastApiCallDatam = Module["__Z23_As_WasmFastApiCallDatam"] = wasmExports["_Z23_As_WasmFastApiCallDatam"];
  __Z23_As_WasmFastApiCallDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_WasmFastApiCallDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_WasmFastApiCallDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z15_As_WasmFuncRefm = Module["__Z15_As_WasmFuncRefm"] = wasmExports["_Z15_As_WasmFuncRefm"];
  __Z15_As_WasmFuncRefRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z15_As_WasmFuncRefRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z15_As_WasmFuncRefRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_WasmGlobalObjectm = Module["__Z20_As_WasmGlobalObjectm"] = wasmExports["_Z20_As_WasmGlobalObjectm"];
  __Z20_As_WasmGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_WasmGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_WasmGlobalObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_WasmInstanceObjectm = Module["__Z22_As_WasmInstanceObjectm"] = wasmExports["_Z22_As_WasmInstanceObjectm"];
  __Z22_As_WasmInstanceObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_WasmInstanceObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_WasmInstanceObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_WasmMemoryObjectm = Module["__Z20_As_WasmMemoryObjectm"] = wasmExports["_Z20_As_WasmMemoryObjectm"];
  __Z20_As_WasmMemoryObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_WasmMemoryObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_WasmMemoryObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_WasmModuleObjectm = Module["__Z20_As_WasmModuleObjectm"] = wasmExports["_Z20_As_WasmModuleObjectm"];
  __Z20_As_WasmModuleObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_WasmModuleObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_WasmModuleObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z12_As_WasmNullm = Module["__Z12_As_WasmNullm"] = wasmExports["_Z12_As_WasmNullm"];
  __Z12_As_WasmNullRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z12_As_WasmNullRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z12_As_WasmNullRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_WasmObjectm = Module["__Z14_As_WasmObjectm"] = wasmExports["_Z14_As_WasmObjectm"];
  __Z14_As_WasmObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_WasmObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_WasmObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_WasmResumeDatam = Module["__Z18_As_WasmResumeDatam"] = wasmExports["_Z18_As_WasmResumeDatam"];
  __Z18_As_WasmResumeDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_WasmResumeDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_WasmResumeDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_WasmStackObjectm = Module["__Z19_As_WasmStackObjectm"] = wasmExports["_Z19_As_WasmStackObjectm"];
  __Z19_As_WasmStackObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_WasmStackObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_WasmStackObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_WasmStringViewIterm = Module["__Z22_As_WasmStringViewIterm"] = wasmExports["_Z22_As_WasmStringViewIterm"];
  __Z22_As_WasmStringViewIterRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_WasmStringViewIterRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_WasmStringViewIterRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_WasmStructm = Module["__Z14_As_WasmStructm"] = wasmExports["_Z14_As_WasmStructm"];
  __Z14_As_WasmStructRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_WasmStructRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_WasmStructRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_WasmSuspendingObjectm = Module["__Z24_As_WasmSuspendingObjectm"] = wasmExports["_Z24_As_WasmSuspendingObjectm"];
  __Z24_As_WasmSuspendingObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_WasmSuspendingObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_WasmSuspendingObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_WasmTableObjectm = Module["__Z19_As_WasmTableObjectm"] = wasmExports["_Z19_As_WasmTableObjectm"];
  __Z19_As_WasmTableObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_WasmTableObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_WasmTableObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_WasmTagObjectm = Module["__Z17_As_WasmTagObjectm"] = wasmExports["_Z17_As_WasmTagObjectm"];
  __Z17_As_WasmTagObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_WasmTagObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_WasmTagObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_WasmTypeInfom = Module["__Z16_As_WasmTypeInfom"] = wasmExports["_Z16_As_WasmTypeInfom"];
  __Z16_As_WasmTypeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_WasmTypeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_WasmTypeInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_WasmValueObjectm = Module["__Z19_As_WasmValueObjectm"] = wasmExports["_Z19_As_WasmValueObjectm"];
  __Z19_As_WasmValueObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_WasmValueObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_WasmValueObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z12_As_WeakCellm = Module["__Z12_As_WeakCellm"] = wasmExports["_Z12_As_WeakCellm"];
  __Z12_As_WeakCellRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z12_As_WeakCellRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z12_As_WeakCellRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_ArrayListm = Module["__Z13_As_ArrayListm"] = wasmExports["_Z13_As_ArrayListm"];
  __Z13_As_ArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_ArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_ArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_ByteArraym = Module["__Z13_As_ByteArraym"] = wasmExports["_Z13_As_ByteArraym"];
  __Z13_As_ByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_ByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_ByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z28_As_ClosureFeedbackCellArraym = Module["__Z28_As_ClosureFeedbackCellArraym"] = wasmExports["_Z28_As_ClosureFeedbackCellArraym"];
  __Z28_As_ClosureFeedbackCellArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z28_As_ClosureFeedbackCellArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z28_As_ClosureFeedbackCellArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_FixedArraym = Module["__Z14_As_FixedArraym"] = wasmExports["_Z14_As_FixedArraym"];
  __Z14_As_FixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_FixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_FixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_FixedDoubleArraym = Module["__Z20_As_FixedDoubleArraym"] = wasmExports["_Z20_As_FixedDoubleArraym"];
  __Z20_As_FixedDoubleArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_FixedDoubleArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_FixedDoubleArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z32_As_ObjectBoilerplateDescriptionm = Module["__Z32_As_ObjectBoilerplateDescriptionm"] = wasmExports["_Z32_As_ObjectBoilerplateDescriptionm"];
  __Z32_As_ObjectBoilerplateDescriptionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z32_As_ObjectBoilerplateDescriptionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z32_As_ObjectBoilerplateDescriptionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_RegExpMatchInfom = Module["__Z19_As_RegExpMatchInfom"] = wasmExports["_Z19_As_RegExpMatchInfom"];
  __Z19_As_RegExpMatchInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_RegExpMatchInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_RegExpMatchInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z22_As_ScriptContextTablem = Module["__Z22_As_ScriptContextTablem"] = wasmExports["_Z22_As_ScriptContextTablem"];
  __Z22_As_ScriptContextTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z22_As_ScriptContextTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z22_As_ScriptContextTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_SloppyArgumentsElementsm = Module["__Z27_As_SloppyArgumentsElementsm"] = wasmExports["_Z27_As_SloppyArgumentsElementsm"];
  __Z27_As_SloppyArgumentsElementsRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_SloppyArgumentsElementsRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_SloppyArgumentsElementsRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_WeakArrayListm = Module["__Z17_As_WeakArrayListm"] = wasmExports["_Z17_As_WeakArrayListm"];
  __Z17_As_WeakArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_WeakArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_WeakArrayListRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_WeakFixedArraym = Module["__Z18_As_WeakFixedArraym"] = wasmExports["_Z18_As_WeakFixedArraym"];
  __Z18_As_WeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_WeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_WeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z29_As_WeakHomomorphicFixedArraym = Module["__Z29_As_WeakHomomorphicFixedArraym"] = wasmExports["_Z29_As_WeakHomomorphicFixedArraym"];
  __Z29_As_WeakHomomorphicFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z29_As_WeakHomomorphicFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z29_As_WeakHomomorphicFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSV8BreakIteratorm = Module["__Z21_As_JSV8BreakIteratorm"] = wasmExports["_Z21_As_JSV8BreakIteratorm"];
  __Z21_As_JSV8BreakIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSV8BreakIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSV8BreakIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_JSCollatorm = Module["__Z14_As_JSCollatorm"] = wasmExports["_Z14_As_JSCollatorm"];
  __Z14_As_JSCollatorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_JSCollatorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_JSCollatorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_JSDateTimeFormatm = Module["__Z20_As_JSDateTimeFormatm"] = wasmExports["_Z20_As_JSDateTimeFormatm"];
  __Z20_As_JSDateTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_JSDateTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_JSDateTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_JSDisplayNamesm = Module["__Z18_As_JSDisplayNamesm"] = wasmExports["_Z18_As_JSDisplayNamesm"];
  __Z18_As_JSDisplayNamesRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_JSDisplayNamesRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_JSDisplayNamesRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_JSDurationFormatm = Module["__Z20_As_JSDurationFormatm"] = wasmExports["_Z20_As_JSDurationFormatm"];
  __Z20_As_JSDurationFormatRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_JSDurationFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_JSDurationFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_JSListFormatm = Module["__Z16_As_JSListFormatm"] = wasmExports["_Z16_As_JSListFormatm"];
  __Z16_As_JSListFormatRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_JSListFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_JSListFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z12_As_JSLocalem = Module["__Z12_As_JSLocalem"] = wasmExports["_Z12_As_JSLocalem"];
  __Z12_As_JSLocaleRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z12_As_JSLocaleRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z12_As_JSLocaleRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_JSNumberFormatm = Module["__Z18_As_JSNumberFormatm"] = wasmExports["_Z18_As_JSNumberFormatm"];
  __Z18_As_JSNumberFormatRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_JSNumberFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_JSNumberFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_JSPluralRulesm = Module["__Z17_As_JSPluralRulesm"] = wasmExports["_Z17_As_JSPluralRulesm"];
  __Z17_As_JSPluralRulesRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_JSPluralRulesRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_JSPluralRulesRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_JSRelativeTimeFormatm = Module["__Z24_As_JSRelativeTimeFormatm"] = wasmExports["_Z24_As_JSRelativeTimeFormatm"];
  __Z24_As_JSRelativeTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_JSRelativeTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_JSRelativeTimeFormatRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_JSSegmentDataObjectm = Module["__Z23_As_JSSegmentDataObjectm"] = wasmExports["_Z23_As_JSSegmentDataObjectm"];
  __Z23_As_JSSegmentDataObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_JSSegmentDataObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_JSSegmentDataObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z37_As_JSSegmentDataObjectWithIsWordLikem = Module["__Z37_As_JSSegmentDataObjectWithIsWordLikem"] = wasmExports["_Z37_As_JSSegmentDataObjectWithIsWordLikem"];
  __Z37_As_JSSegmentDataObjectWithIsWordLikeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z37_As_JSSegmentDataObjectWithIsWordLikeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z37_As_JSSegmentDataObjectWithIsWordLikeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_JSSegmentIteratorm = Module["__Z21_As_JSSegmentIteratorm"] = wasmExports["_Z21_As_JSSegmentIteratorm"];
  __Z21_As_JSSegmentIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_JSSegmentIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_JSSegmentIteratorRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z15_As_JSSegmenterm = Module["__Z15_As_JSSegmenterm"] = wasmExports["_Z15_As_JSSegmenterm"];
  __Z15_As_JSSegmenterRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z15_As_JSSegmenterRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z15_As_JSSegmenterRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_JSSegmentsm = Module["__Z14_As_JSSegmentsm"] = wasmExports["_Z14_As_JSSegmentsm"];
  __Z14_As_JSSegmentsRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_JSSegmentsRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_JSSegmentsRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_TrustedObjectm = Module["__Z17_As_TrustedObjectm"] = wasmExports["_Z17_As_TrustedObjectm"];
  __Z17_As_TrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_TrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_TrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_ExposedTrustedObjectm = Module["__Z24_As_ExposedTrustedObjectm"] = wasmExports["_Z24_As_ExposedTrustedObjectm"];
  __Z24_As_ExposedTrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_ExposedTrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_ExposedTrustedObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_TrustedFixedArrayBasem = Module["__Z25_As_TrustedFixedArrayBasem"] = wasmExports["_Z25_As_TrustedFixedArrayBasem"];
  __Z25_As_TrustedFixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_TrustedFixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_TrustedFixedArrayBaseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_UncompiledDatam = Module["__Z18_As_UncompiledDatam"] = wasmExports["_Z18_As_UncompiledDatam"];
  __Z18_As_UncompiledDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_UncompiledDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_UncompiledDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_WasmFunctionDatam = Module["__Z20_As_WasmFunctionDatam"] = wasmExports["_Z20_As_WasmFunctionDatam"];
  __Z20_As_WasmFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_WasmFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_WasmFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z17_As_BytecodeArraym = Module["__Z17_As_BytecodeArraym"] = wasmExports["_Z17_As_BytecodeArraym"];
  __Z17_As_BytecodeArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z17_As_BytecodeArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z17_As_BytecodeArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z8_As_Codem = Module["__Z8_As_Codem"] = wasmExports["_Z8_As_Codem"];
  __Z8_As_CodeRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z8_As_CodeRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z8_As_CodeRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_DebugInfom = Module["__Z13_As_DebugInfom"] = wasmExports["_Z13_As_DebugInfom"];
  __Z13_As_DebugInfoRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_DebugInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_DebugInfoRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_InstructionStreamm = Module["__Z21_As_InstructionStreamm"] = wasmExports["_Z21_As_InstructionStreamm"];
  __Z21_As_InstructionStreamRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_InstructionStreamRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_InstructionStreamRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z19_As_InterpreterDatam = Module["__Z19_As_InterpreterDatam"] = wasmExports["_Z19_As_InterpreterDatam"];
  __Z19_As_InterpreterDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z19_As_InterpreterDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z19_As_InterpreterDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z34_As_UncompiledDataWithPreparseDatam = Module["__Z34_As_UncompiledDataWithPreparseDatam"] = wasmExports["_Z34_As_UncompiledDataWithPreparseDatam"];
  __Z34_As_UncompiledDataWithPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z34_As_UncompiledDataWithPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z34_As_UncompiledDataWithPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z37_As_UncompiledDataWithoutPreparseDatam = Module["__Z37_As_UncompiledDataWithoutPreparseDatam"] = wasmExports["_Z37_As_UncompiledDataWithoutPreparseDatam"];
  __Z37_As_UncompiledDataWithoutPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z37_As_UncompiledDataWithoutPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z37_As_UncompiledDataWithoutPreparseDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z40_As_UncompiledDataWithPreparseDataAndJobm = Module["__Z40_As_UncompiledDataWithPreparseDataAndJobm"] = wasmExports["_Z40_As_UncompiledDataWithPreparseDataAndJobm"];
  __Z40_As_UncompiledDataWithPreparseDataAndJobRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z40_As_UncompiledDataWithPreparseDataAndJobRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z40_As_UncompiledDataWithPreparseDataAndJobRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z44_As_UncompiledDataWithoutPreparseDataWithJobm = Module["__Z44_As_UncompiledDataWithoutPreparseDataWithJobm"] = wasmExports["_Z44_As_UncompiledDataWithoutPreparseDataWithJobm"];
  __Z44_As_UncompiledDataWithoutPreparseDataWithJobRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z44_As_UncompiledDataWithoutPreparseDataWithJobRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z44_As_UncompiledDataWithoutPreparseDataWithJobRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z29_As_SharedFunctionInfoWrapperm = Module["__Z29_As_SharedFunctionInfoWrapperm"] = wasmExports["_Z29_As_SharedFunctionInfoWrapperm"];
  __Z29_As_SharedFunctionInfoWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z29_As_SharedFunctionInfoWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z29_As_SharedFunctionInfoWrapperRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_ProtectedFixedArraym = Module["__Z23_As_ProtectedFixedArraym"] = wasmExports["_Z23_As_ProtectedFixedArraym"];
  __Z23_As_ProtectedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_ProtectedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_ProtectedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_ProtectedWeakFixedArraym = Module["__Z27_As_ProtectedWeakFixedArraym"] = wasmExports["_Z27_As_ProtectedWeakFixedArraym"];
  __Z27_As_ProtectedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_ProtectedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_ProtectedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z20_As_TrustedByteArraym = Module["__Z20_As_TrustedByteArraym"] = wasmExports["_Z20_As_TrustedByteArraym"];
  __Z20_As_TrustedByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z20_As_TrustedByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z20_As_TrustedByteArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_TrustedFixedArraym = Module["__Z21_As_TrustedFixedArraym"] = wasmExports["_Z21_As_TrustedFixedArraym"];
  __Z21_As_TrustedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_TrustedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_TrustedFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_TrustedForeignm = Module["__Z18_As_TrustedForeignm"] = wasmExports["_Z18_As_TrustedForeignm"];
  __Z18_As_TrustedForeignRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_TrustedForeignRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_TrustedForeignRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z25_As_TrustedWeakFixedArraym = Module["__Z25_As_TrustedWeakFixedArraym"] = wasmExports["_Z25_As_TrustedWeakFixedArraym"];
  __Z25_As_TrustedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z25_As_TrustedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z25_As_TrustedWeakFixedArrayRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_AtomRegExpDatam = Module["__Z18_As_AtomRegExpDatam"] = wasmExports["_Z18_As_AtomRegExpDatam"];
  __Z18_As_AtomRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_AtomRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_AtomRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z16_As_IrRegExpDatam = Module["__Z16_As_IrRegExpDatam"] = wasmExports["_Z16_As_IrRegExpDatam"];
  __Z16_As_IrRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z16_As_IrRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z16_As_IrRegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z14_As_RegExpDatam = Module["__Z14_As_RegExpDatam"] = wasmExports["_Z14_As_RegExpDatam"];
  __Z14_As_RegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z14_As_RegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z14_As_RegExpDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z18_As_WasmImportDatam = Module["__Z18_As_WasmImportDatam"] = wasmExports["_Z18_As_WasmImportDatam"];
  __Z18_As_WasmImportDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z18_As_WasmImportDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z18_As_WasmImportDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_WasmCapiFunctionDatam = Module["__Z24_As_WasmCapiFunctionDatam"] = wasmExports["_Z24_As_WasmCapiFunctionDatam"];
  __Z24_As_WasmCapiFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_WasmCapiFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_WasmCapiFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z21_As_WasmDispatchTablem = Module["__Z21_As_WasmDispatchTablem"] = wasmExports["_Z21_As_WasmDispatchTablem"];
  __Z21_As_WasmDispatchTableRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z21_As_WasmDispatchTableRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z21_As_WasmDispatchTableRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z31_As_WasmDispatchTableForImportsm = Module["__Z31_As_WasmDispatchTableForImportsm"] = wasmExports["_Z31_As_WasmDispatchTableForImportsm"];
  __Z31_As_WasmDispatchTableForImportsRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z31_As_WasmDispatchTableForImportsRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z31_As_WasmDispatchTableForImportsRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z28_As_WasmExportedFunctionDatam = Module["__Z28_As_WasmExportedFunctionDatam"] = wasmExports["_Z28_As_WasmExportedFunctionDatam"];
  __Z28_As_WasmExportedFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z28_As_WasmExportedFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z28_As_WasmExportedFunctionDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z24_As_WasmInternalFunctionm = Module["__Z24_As_WasmInternalFunctionm"] = wasmExports["_Z24_As_WasmInternalFunctionm"];
  __Z24_As_WasmInternalFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z24_As_WasmInternalFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z24_As_WasmInternalFunctionRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z27_As_WasmTrustedInstanceDatam = Module["__Z27_As_WasmTrustedInstanceDatam"] = wasmExports["_Z27_As_WasmTrustedInstanceDatam"];
  __Z27_As_WasmTrustedInstanceDataRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z27_As_WasmTrustedInstanceDataRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z27_As_WasmTrustedInstanceDataRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z23_As_WasmSuspenderObjectm = Module["__Z23_As_WasmSuspenderObjectm"] = wasmExports["_Z23_As_WasmSuspenderObjectm"];
  __Z23_As_WasmSuspenderObjectRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z23_As_WasmSuspenderObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z23_As_WasmSuspenderObjectRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z13_As_Undefinedm = Module["__Z13_As_Undefinedm"] = wasmExports["_Z13_As_Undefinedm"];
  __Z13_As_UndefinedRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z13_As_UndefinedRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z13_As_UndefinedRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z8_As_Nullm = Module["__Z8_As_Nullm"] = wasmExports["_Z8_As_Nullm"];
  __Z8_As_NullRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z8_As_NullRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z8_As_NullRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z8_As_Truem = Module["__Z8_As_Truem"] = wasmExports["_Z8_As_Truem"];
  __Z8_As_TrueRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z8_As_TrueRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z8_As_TrueRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __Z9_As_Falsem = Module["__Z9_As_Falsem"] = wasmExports["_Z9_As_Falsem"];
  __Z9_As_FalseRN2v88internal6TaggedINS0_10HeapObjectEEE = Module["__Z9_As_FalseRN2v88internal6TaggedINS0_10HeapObjectEEE"] = wasmExports["_Z9_As_FalseRN2v88internal6TaggedINS0_10HeapObjectEEE"];
  __v8_internal_Print_Object = Module["__v8_internal_Print_Object"] = wasmExports["_v8_internal_Print_Object"];
  __Z35_v8_internal_Print_Object_To_StringPv = Module["__Z35_v8_internal_Print_Object_To_StringPv"] = wasmExports["_Z35_v8_internal_Print_Object_To_StringPv"];
  __v8_internal_Print_LoadHandler = Module["__v8_internal_Print_LoadHandler"] = wasmExports["_v8_internal_Print_LoadHandler"];
  __v8_internal_Print_StoreHandler = Module["__v8_internal_Print_StoreHandler"] = wasmExports["_v8_internal_Print_StoreHandler"];
  __v8_internal_Print_Code = Module["__v8_internal_Print_Code"] = wasmExports["_v8_internal_Print_Code"];
  __v8_internal_Print_Dispatch_Handle = Module["__v8_internal_Print_Dispatch_Handle"] = wasmExports["_v8_internal_Print_Dispatch_Handle"];
  __v8_internal_Print_OnlyCode = Module["__v8_internal_Print_OnlyCode"] = wasmExports["_v8_internal_Print_OnlyCode"];
  __v8_internal_Print_StackTrace = Module["__v8_internal_Print_StackTrace"] = wasmExports["_v8_internal_Print_StackTrace"];
  __v8_internal_Print_StackTraceConcise = Module["__v8_internal_Print_StackTraceConcise"] = wasmExports["_v8_internal_Print_StackTraceConcise"];
  __Z30_v8_internal_Expand_StackTracePN2v88internal7IsolateE = Module["__Z30_v8_internal_Expand_StackTracePN2v88internal7IsolateE"] = wasmExports["_Z30_v8_internal_Expand_StackTracePN2v88internal7IsolateE"];
  __v8_internal_Print_TransitionTree = Module["__v8_internal_Print_TransitionTree"] = wasmExports["_v8_internal_Print_TransitionTree"];
  __v8_internal_Print_Object_MarkBit = Module["__v8_internal_Print_Object_MarkBit"] = wasmExports["_v8_internal_Print_Object_MarkBit"];
  __v8_internal_Print_FunctionCallbackInfo = Module["__v8_internal_Print_FunctionCallbackInfo"] = wasmExports["_v8_internal_Print_FunctionCallbackInfo"];
  __v8_internal_Print_PropertyCallbackInfo = Module["__v8_internal_Print_PropertyCallbackInfo"] = wasmExports["_v8_internal_Print_PropertyCallbackInfo"];
  __Z39_v8_internal_Simulator_ExecDebugCommandPKc = Module["__Z39_v8_internal_Simulator_ExecDebugCommandPKc"] = wasmExports["_Z39_v8_internal_Simulator_ExecDebugCommandPKc"];
  __cppgc_internal_Uncompress_Member = Module["__cppgc_internal_Uncompress_Member"] = wasmExports["_cppgc_internal_Uncompress_Member"];
  _emscripten_stack_get_current = wasmExports["emscripten_stack_get_current"];
  __Z23_v8_internal_Node_PrintPv = Module["__Z23_v8_internal_Node_PrintPv"] = wasmExports["_Z23_v8_internal_Node_PrintPv"];
  _htonl = wasmExports["htonl"];
  _htons = wasmExports["htons"];
  __emscripten_tls_init = wasmExports["_emscripten_tls_init"];
  __emscripten_thread_init = wasmExports["_emscripten_thread_init"];
  ___set_thread_state = wasmExports["__set_thread_state"];
  __emscripten_thread_crashed = wasmExports["_emscripten_thread_crashed"];
  __emscripten_run_js_on_main_thread_done = wasmExports["_emscripten_run_js_on_main_thread_done"];
  __emscripten_run_js_on_main_thread = wasmExports["_emscripten_run_js_on_main_thread"];
  __emscripten_thread_free_data = wasmExports["_emscripten_thread_free_data"];
  __emscripten_thread_exit = wasmExports["_emscripten_thread_exit"];
  __emscripten_check_mailbox = wasmExports["_emscripten_check_mailbox"];
  _setThrew = wasmExports["setThrew"];
  _emscripten_stack_set_limits = wasmExports["emscripten_stack_set_limits"];
  __emscripten_stack_restore = wasmExports["_emscripten_stack_restore"];
  __emscripten_stack_alloc = wasmExports["_emscripten_stack_alloc"];
  __indirect_function_table = wasmTable = wasmExports["__indirect_function_table"];
}

var wasmImports;

function assignWasmImports() {
  wasmImports = {
    /** @export */ EGL_GetProcAddress: _EGL_GetProcAddress,
    /** @export */ TfLiteIntArrayCreate: _TfLiteIntArrayCreate,
    /** @export */ TfLiteTensorDataFree: _TfLiteTensorDataFree,
    /** @export */ _ZN10iamf_tools3api18IamfDecoderFactory21CreateFromDescriptorsERKNS1_8SettingsEPKhm: __ZN10iamf_tools3api18IamfDecoderFactory21CreateFromDescriptorsERKNS1_8SettingsEPKhm,
    /** @export */ _ZN15partition_alloc8internal4base5debug17CollectStackTraceEPPKvm: __ZN15partition_alloc8internal4base5debug17CollectStackTraceEPPKvm,
    /** @export */ _ZN21SkFontConfigInterface9RefGlobalEv: __ZN21SkFontConfigInterface9RefGlobalEv,
    /** @export */ _ZN4base16MessagePumpEpoll17FdWatchController26StopWatchingFileDescriptorEv: __ZN4base16MessagePumpEpoll17FdWatchController26StopWatchingFileDescriptorEv,
    /** @export */ _ZN4base16MessagePumpEpoll17FdWatchControllerC1ERKNS_8LocationE: __ZN4base16MessagePumpEpoll17FdWatchControllerC1ERKNS_8LocationE,
    /** @export */ _ZN4base16MessagePumpEpoll17FdWatchControllerD1Ev: __ZN4base16MessagePumpEpoll17FdWatchControllerD1Ev,
    /** @export */ _ZN4base16MessagePumpEpoll19WatchFileDescriptorEibiPNS0_17FdWatchControllerEPNS_27WatchableIOMessagePumpPosix9FdWatcherE: __ZN4base16MessagePumpEpoll19WatchFileDescriptorEibiPNS0_17FdWatchControllerEPNS_27WatchableIOMessagePumpPosix9FdWatcherE,
    /** @export */ _ZN4base16MessagePumpEpollC1Ev: __ZN4base16MessagePumpEpollC1Ev,
    /** @export */ _ZN4base5debug14ReadElfBuildIdEPKvbPc: __ZN4base5debug14ReadElfBuildIdEPKvbPc,
    /** @export */ _ZN4base5debug19GetRelocationOffsetEPKv: __ZN4base5debug19GetRelocationOffsetEPKv,
    /** @export */ _ZN4base5debug20GetElfProgramHeadersEPKv: __ZN4base5debug20GetElfProgramHeadersEPKv,
    /** @export */ _ZN4quic21QuicErrorCodeToStringENS_13QuicErrorCodeE: __ZN4quic21QuicErrorCodeToStringENS_13QuicErrorCodeE,
    /** @export */ _ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationi: __ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationi,
    /** @export */ _ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationii: __ZN6tflite17MutableOpResolver10AddBuiltinENS_15BuiltinOperatorEPK18TfLiteRegistrationii,
    /** @export */ _ZN6tflite17MutableOpResolver9AddCustomEPKcPK18TfLiteRegistrationi: __ZN6tflite17MutableOpResolver9AddCustomEPKcPK18TfLiteRegistrationi,
    /** @export */ _ZN6tflite26MaybeCreateXNNPACKDelegateEP13TfLiteContextNS_17XNNPackQS8OptionsE: __ZN6tflite26MaybeCreateXNNPACKDelegateEP13TfLiteContextNS_17XNNPackQS8OptionsE,
    /** @export */ _ZN6tflite3ops7builtin11Register_IFEv: __ZN6tflite3ops7builtin11Register_IFEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_ABSEv: __ZN6tflite3ops7builtin12Register_ABSEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_ADDEv: __ZN6tflite3ops7builtin12Register_ADDEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_COSEv: __ZN6tflite3ops7builtin12Register_COSEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_DIVEv: __ZN6tflite3ops7builtin12Register_DIVEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_ELUEv: __ZN6tflite3ops7builtin12Register_ELUEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_EXPEv: __ZN6tflite3ops7builtin12Register_EXPEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_LOGEv: __ZN6tflite3ops7builtin12Register_LOGEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_MULEv: __ZN6tflite3ops7builtin12Register_MULEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_NEGEv: __ZN6tflite3ops7builtin12Register_NEGEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_PADEv: __ZN6tflite3ops7builtin12Register_PADEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_POWEv: __ZN6tflite3ops7builtin12Register_POWEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_RNNEv: __ZN6tflite3ops7builtin12Register_RNNEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_SINEv: __ZN6tflite3ops7builtin12Register_SINEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_SUBEv: __ZN6tflite3ops7builtin12Register_SUBEv,
    /** @export */ _ZN6tflite3ops7builtin12Register_SUMEv: __ZN6tflite3ops7builtin12Register_SUMEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_CASTEv: __ZN6tflite3ops7builtin13Register_CASTEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_CEILEv: __ZN6tflite3ops7builtin13Register_CEILEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_FILLEv: __ZN6tflite3ops7builtin13Register_FILLEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_GELUEv: __ZN6tflite3ops7builtin13Register_GELUEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_LESSEv: __ZN6tflite3ops7builtin13Register_LESSEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_LSTMEv: __ZN6tflite3ops7builtin13Register_LSTMEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_MEANEv: __ZN6tflite3ops7builtin13Register_MEANEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_PACKEv: __ZN6tflite3ops7builtin13Register_PACKEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_RANKEv: __ZN6tflite3ops7builtin13Register_RANKEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_RELUEv: __ZN6tflite3ops7builtin13Register_RELUEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_SQRTEv: __ZN6tflite3ops7builtin13Register_SQRTEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_SVDFEv: __ZN6tflite3ops7builtin13Register_SVDFEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_TANHEv: __ZN6tflite3ops7builtin13Register_TANHEv,
    /** @export */ _ZN6tflite3ops7builtin13Register_TILEEv: __ZN6tflite3ops7builtin13Register_TILEEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_ADD_NEv: __ZN6tflite3ops7builtin14Register_ADD_NEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_EQUALEv: __ZN6tflite3ops7builtin14Register_EQUALEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_FLOOREv: __ZN6tflite3ops7builtin14Register_FLOOREv,
    /** @export */ _ZN6tflite3ops7builtin14Register_PADV2Ev: __ZN6tflite3ops7builtin14Register_PADV2Ev,
    /** @export */ _ZN6tflite3ops7builtin14Register_PRELUEv: __ZN6tflite3ops7builtin14Register_PRELUEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_RANGEEv: __ZN6tflite3ops7builtin14Register_RANGEEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_RELU6Ev: __ZN6tflite3ops7builtin14Register_RELU6Ev,
    /** @export */ _ZN6tflite3ops7builtin14Register_ROUNDEv: __ZN6tflite3ops7builtin14Register_ROUNDEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_RSQRTEv: __ZN6tflite3ops7builtin14Register_RSQRTEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_SHAPEEv: __ZN6tflite3ops7builtin14Register_SHAPEEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_SLICEEv: __ZN6tflite3ops7builtin14Register_SLICEEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_SPLITEv: __ZN6tflite3ops7builtin14Register_SPLITEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_WHEREEv: __ZN6tflite3ops7builtin14Register_WHEREEv,
    /** @export */ _ZN6tflite3ops7builtin14Register_WHILEEv: __ZN6tflite3ops7builtin14Register_WHILEEv,
    /** @export */ _ZN6tflite3ops7builtin15Register_CUMSUMEv: __ZN6tflite3ops7builtin15Register_CUMSUMEv,
    /** @export */ _ZN6tflite3ops7builtin15Register_GATHEREv: __ZN6tflite3ops7builtin15Register_GATHEREv,
    /** @export */ _ZN6tflite3ops7builtin15Register_SELECTEv: __ZN6tflite3ops7builtin15Register_SELECTEv,
    /** @export */ _ZN6tflite3ops7builtin15Register_SQUAREEv: __ZN6tflite3ops7builtin15Register_SQUAREEv,
    /** @export */ _ZN6tflite3ops7builtin15Register_UNIQUEEv: __ZN6tflite3ops7builtin15Register_UNIQUEEv,
    /** @export */ _ZN6tflite3ops7builtin15Register_UNPACKEv: __ZN6tflite3ops7builtin15Register_UNPACKEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_ARG_MAXEv: __ZN6tflite3ops7builtin16Register_ARG_MAXEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_ARG_MINEv: __ZN6tflite3ops7builtin16Register_ARG_MINEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_CONV_2DEv: __ZN6tflite3ops7builtin16Register_CONV_2DEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_DENSIFYEv: __ZN6tflite3ops7builtin16Register_DENSIFYEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_GREATEREv: __ZN6tflite3ops7builtin16Register_GREATEREv,
    /** @export */ _ZN6tflite3ops7builtin16Register_MAXIMUMEv: __ZN6tflite3ops7builtin16Register_MAXIMUMEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_MINIMUMEv: __ZN6tflite3ops7builtin16Register_MINIMUMEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_ONE_HOTEv: __ZN6tflite3ops7builtin16Register_ONE_HOTEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_RESHAPEEv: __ZN6tflite3ops7builtin16Register_RESHAPEEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_SOFTMAXEv: __ZN6tflite3ops7builtin16Register_SOFTMAXEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_SPLIT_VEv: __ZN6tflite3ops7builtin16Register_SPLIT_VEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_SQUEEZEEv: __ZN6tflite3ops7builtin16Register_SQUEEZEEv,
    /** @export */ _ZN6tflite3ops7builtin16Register_TOPK_V2Ev: __ZN6tflite3ops7builtin16Register_TOPK_V2Ev,
    /** @export */ _ZN6tflite3ops7builtin17Register_LOGISTICEv: __ZN6tflite3ops7builtin17Register_LOGISTICEv,
    /** @export */ _ZN6tflite3ops7builtin17Register_QUANTIZEEv: __ZN6tflite3ops7builtin17Register_QUANTIZEEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_CALL_ONCEEv: __ZN6tflite3ops7builtin18Register_CALL_ONCEEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_FLOOR_DIVEv: __ZN6tflite3ops7builtin18Register_FLOOR_DIVEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_FLOOR_MODEv: __ZN6tflite3ops7builtin18Register_FLOOR_MODEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_GATHER_NDEv: __ZN6tflite3ops7builtin18Register_GATHER_NDEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_NOT_EQUALEv: __ZN6tflite3ops7builtin18Register_NOT_EQUALEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_SELECT_V2Ev: __ZN6tflite3ops7builtin18Register_SELECT_V2Ev,
    /** @export */ _ZN6tflite3ops7builtin18Register_SKIP_GRAMEv: __ZN6tflite3ops7builtin18Register_SKIP_GRAMEv,
    /** @export */ _ZN6tflite3ops7builtin18Register_TRANSPOSEEv: __ZN6tflite3ops7builtin18Register_TRANSPOSEEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_DEQUANTIZEEv: __ZN6tflite3ops7builtin19Register_DEQUANTIZEEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_FAKE_QUANTEv: __ZN6tflite3ops7builtin19Register_FAKE_QUANTEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_HARD_SWISHEv: __ZN6tflite3ops7builtin19Register_HARD_SWISHEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_L2_POOL_2DEv: __ZN6tflite3ops7builtin19Register_L2_POOL_2DEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_LEAKY_RELUEv: __ZN6tflite3ops7builtin19Register_LEAKY_RELUEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_LESS_EQUALEv: __ZN6tflite3ops7builtin19Register_LESS_EQUALEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_LOGICAL_OREv: __ZN6tflite3ops7builtin19Register_LOGICAL_OREv,
    /** @export */ _ZN6tflite3ops7builtin19Register_MIRROR_PADEv: __ZN6tflite3ops7builtin19Register_MIRROR_PADEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_REDUCE_ANYEv: __ZN6tflite3ops7builtin19Register_REDUCE_ANYEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_REDUCE_MAXEv: __ZN6tflite3ops7builtin19Register_REDUCE_MAXEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_REDUCE_MINEv: __ZN6tflite3ops7builtin19Register_REDUCE_MINEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_REVERSE_V2Ev: __ZN6tflite3ops7builtin19Register_REVERSE_V2Ev,
    /** @export */ _ZN6tflite3ops7builtin19Register_SCATTER_NDEv: __ZN6tflite3ops7builtin19Register_SCATTER_NDEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_VAR_HANDLEEv: __ZN6tflite3ops7builtin19Register_VAR_HANDLEEv,
    /** @export */ _ZN6tflite3ops7builtin19Register_ZEROS_LIKEEv: __ZN6tflite3ops7builtin19Register_ZEROS_LIKEEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_EXPAND_DIMSEv: __ZN6tflite3ops7builtin20Register_EXPAND_DIMSEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_LOGICAL_ANDEv: __ZN6tflite3ops7builtin20Register_LOGICAL_ANDEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_LOGICAL_NOTEv: __ZN6tflite3ops7builtin20Register_LOGICAL_NOTEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_LOG_SOFTMAXEv: __ZN6tflite3ops7builtin20Register_LOG_SOFTMAXEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_MATRIX_DIAGEv: __ZN6tflite3ops7builtin20Register_MATRIX_DIAGEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_MAX_POOL_2DEv: __ZN6tflite3ops7builtin20Register_MAX_POOL_2DEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_REDUCE_PRODEv: __ZN6tflite3ops7builtin20Register_REDUCE_PRODEv,
    /** @export */ _ZN6tflite3ops7builtin20Register_SEGMENT_SUMEv: __ZN6tflite3ops7builtin20Register_SEGMENT_SUMEv,
    /** @export */ _ZN6tflite3ops7builtin21Register_BATCH_MATMULEv: __ZN6tflite3ops7builtin21Register_BATCH_MATMULEv,
    /** @export */ _ZN6tflite3ops7builtin21Register_BROADCAST_TOEv: __ZN6tflite3ops7builtin21Register_BROADCAST_TOEv,
    /** @export */ _ZN6tflite3ops7builtin21Register_RELU_N1_TO_1Ev: __ZN6tflite3ops7builtin21Register_RELU_N1_TO_1Ev,
    /** @export */ _ZN6tflite3ops7builtin22Register_CONCATENATIONEv: __ZN6tflite3ops7builtin22Register_CONCATENATIONEv,
    /** @export */ _ZN6tflite3ops7builtin22Register_GREATER_EQUALEv: __ZN6tflite3ops7builtin22Register_GREATER_EQUALEv,
    /** @export */ _ZN6tflite3ops7builtin22Register_READ_VARIABLEEv: __ZN6tflite3ops7builtin22Register_READ_VARIABLEEv,
    /** @export */ _ZN6tflite3ops7builtin22Register_STRIDED_SLICEEv: __ZN6tflite3ops7builtin22Register_STRIDED_SLICEEv,
    /** @export */ _ZN6tflite3ops7builtin23Register_DEPTH_TO_SPACEEv: __ZN6tflite3ops7builtin23Register_DEPTH_TO_SPACEEv,
    /** @export */ _ZN6tflite3ops7builtin23Register_LSH_PROJECTIONEv: __ZN6tflite3ops7builtin23Register_LSH_PROJECTIONEv,
    /** @export */ _ZN6tflite3ops7builtin23Register_RANDOM_UNIFORMEv: __ZN6tflite3ops7builtin23Register_RANDOM_UNIFORMEv,
    /** @export */ _ZN6tflite3ops7builtin23Register_SPACE_TO_DEPTHEv: __ZN6tflite3ops7builtin23Register_SPACE_TO_DEPTHEv,
    /** @export */ _ZN6tflite3ops7builtin23Register_TRANSPOSE_CONVEv: __ZN6tflite3ops7builtin23Register_TRANSPOSE_CONVEv,
    /** @export */ _ZN6tflite3ops7builtin24Register_ASSIGN_VARIABLEEv: __ZN6tflite3ops7builtin24Register_ASSIGN_VARIABLEEv,
    /** @export */ _ZN6tflite3ops7builtin24Register_AVERAGE_POOL_2DEv: __ZN6tflite3ops7builtin24Register_AVERAGE_POOL_2DEv,
    /** @export */ _ZN6tflite3ops7builtin24Register_FULLY_CONNECTEDEv: __ZN6tflite3ops7builtin24Register_FULLY_CONNECTEDEv,
    /** @export */ _ZN6tflite3ops7builtin24Register_MATRIX_SET_DIAGEv: __ZN6tflite3ops7builtin24Register_MATRIX_SET_DIAGEv,
    /** @export */ _ZN6tflite3ops7builtin24Register_RESIZE_BILINEAREv: __ZN6tflite3ops7builtin24Register_RESIZE_BILINEAREv,
    /** @export */ _ZN6tflite3ops7builtin24Register_SPARSE_TO_DENSEEv: __ZN6tflite3ops7builtin24Register_SPARSE_TO_DENSEEv,
    /** @export */ _ZN6tflite3ops7builtin25Register_EMBEDDING_LOOKUPEv: __ZN6tflite3ops7builtin25Register_EMBEDDING_LOOKUPEv,
    /** @export */ _ZN6tflite3ops7builtin25Register_HASHTABLE_LOOKUPEv: __ZN6tflite3ops7builtin25Register_HASHTABLE_LOOKUPEv,
    /** @export */ _ZN6tflite3ops7builtin25Register_L2_NORMALIZATIONEv: __ZN6tflite3ops7builtin25Register_L2_NORMALIZATIONEv,
    /** @export */ _ZN6tflite3ops7builtin25Register_REVERSE_SEQUENCEEv: __ZN6tflite3ops7builtin25Register_REVERSE_SEQUENCEEv,
    /** @export */ _ZN6tflite3ops7builtin26Register_BATCH_TO_SPACE_NDEv: __ZN6tflite3ops7builtin26Register_BATCH_TO_SPACE_NDEv,
    /** @export */ _ZN6tflite3ops7builtin26Register_DEPTHWISE_CONV_2DEv: __ZN6tflite3ops7builtin26Register_DEPTHWISE_CONV_2DEv,
    /** @export */ _ZN6tflite3ops7builtin26Register_SPACE_TO_BATCH_NDEv: __ZN6tflite3ops7builtin26Register_SPACE_TO_BATCH_NDEv,
    /** @export */ _ZN6tflite3ops7builtin27Register_SQUARED_DIFFERENCEEv: __ZN6tflite3ops7builtin27Register_SQUARED_DIFFERENCEEv,
    /** @export */ _ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V4Ev: __ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V4Ev,
    /** @export */ _ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V5Ev: __ZN6tflite3ops7builtin31Register_NON_MAX_SUPPRESSION_V5Ev,
    /** @export */ _ZN6tflite3ops7builtin31Register_RANDOM_STANDARD_NORMALEv: __ZN6tflite3ops7builtin31Register_RANDOM_STANDARD_NORMALEv,
    /** @export */ _ZN6tflite3ops7builtin32Register_EMBEDDING_LOOKUP_SPARSEEv: __ZN6tflite3ops7builtin32Register_EMBEDDING_LOOKUP_SPARSEEv,
    /** @export */ _ZN6tflite3ops7builtin32Register_RESIZE_NEAREST_NEIGHBOREv: __ZN6tflite3ops7builtin32Register_RESIZE_NEAREST_NEIGHBOREv,
    /** @export */ _ZN6tflite3ops7builtin35Register_BIDIRECTIONAL_SEQUENCE_RNNEv: __ZN6tflite3ops7builtin35Register_BIDIRECTIONAL_SEQUENCE_RNNEv,
    /** @export */ _ZN6tflite3ops7builtin36Register_BIDIRECTIONAL_SEQUENCE_LSTMEv: __ZN6tflite3ops7builtin36Register_BIDIRECTIONAL_SEQUENCE_LSTMEv,
    /** @export */ _ZN6tflite3ops7builtin36Register_UNIDIRECTIONAL_SEQUENCE_RNNEv: __ZN6tflite3ops7builtin36Register_UNIDIRECTIONAL_SEQUENCE_RNNEv,
    /** @export */ _ZN6tflite3ops7builtin37Register_LOCAL_RESPONSE_NORMALIZATIONEv: __ZN6tflite3ops7builtin37Register_LOCAL_RESPONSE_NORMALIZATIONEv,
    /** @export */ _ZN6tflite3ops7builtin37Register_UNIDIRECTIONAL_SEQUENCE_LSTMEv: __ZN6tflite3ops7builtin37Register_UNIDIRECTIONAL_SEQUENCE_LSTMEv,
    /** @export */ _ZN6tflite4task4core11BaseOptionsC1EPN6google8protobuf5ArenaE: __ZN6tflite4task4core11BaseOptionsC1EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite4task4core12ExternalFileC1EPN6google8protobuf5ArenaE: __ZN6tflite4task4core12ExternalFileC1EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite4task4core18FileDescriptorMetaC1EPN6google8protobuf5ArenaE: __ZN6tflite4task4core18FileDescriptorMetaC1EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite4task4text12nlclassifier12NLClassifier12ClassifyTextERKNSt3__212basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEE: __ZN6tflite4task4text12nlclassifier12NLClassifier12ClassifyTextERKNSt3__212basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEE,
    /** @export */ _ZN6tflite4task4text12nlclassifier12NLClassifier17CreateFromOptionsERKNS1_19NLClassifierOptionsENSt3__210unique_ptrINS_10OpResolverENS7_14default_deleteIS9_EEEE: __ZN6tflite4task4text12nlclassifier12NLClassifier17CreateFromOptionsERKNS1_19NLClassifierOptionsENSt3__210unique_ptrINS_10OpResolverENS7_14default_deleteIS9_EEEE,
    /** @export */ _ZN6tflite4task4text19NLClassifierOptionsC2EPN6google8protobuf5ArenaE: __ZN6tflite4task4text19NLClassifierOptionsC2EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite4task4text19NLClassifierOptionsD1Ev: __ZN6tflite4task4text19NLClassifierOptionsD1Ev,
    /** @export */ _ZN6tflite5proto11CPUSettingsC1EPN6google8protobuf5ArenaE: __ZN6tflite5proto11CPUSettingsC1EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite5proto14TFLiteSettingsC1EPN6google8protobuf5ArenaE: __ZN6tflite5proto14TFLiteSettingsC1EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite5proto15ComputeSettingsC1EPN6google8protobuf5ArenaE: __ZN6tflite5proto15ComputeSettingsC1EPN6google8protobuf5ArenaE,
    /** @export */ _ZN6tflite8GetInputEPK13TfLiteContextPK10TfLiteNodei: __ZN6tflite8GetInputEPK13TfLiteContextPK10TfLiteNodei,
    /** @export */ _ZN6tflite9GetOutputEP13TfLiteContextPK10TfLiteNodei: __ZN6tflite9GetOutputEP13TfLiteContextPK10TfLiteNodei,
    /** @export */ _ZN6webrtc10ColorSpaceC1ENS0_9PrimaryIDENS0_10TransferIDENS0_8MatrixIDENS0_7RangeIDE: __ZN6webrtc10ColorSpaceC1ENS0_9PrimaryIDENS0_10TransferIDENS0_8MatrixIDENS0_7RangeIDE,
    /** @export */ _ZN6webrtc10ColorSpaceC1EOS0_: __ZN6webrtc10ColorSpaceC1EOS0_,
    /** @export */ _ZN6webrtc10ColorSpaceC1ERKS0_: __ZN6webrtc10ColorSpaceC1ERKS0_,
    /** @export */ _ZN6webrtc10I420Buffer12MutableDataUEv: __ZN6webrtc10I420Buffer12MutableDataUEv,
    /** @export */ _ZN6webrtc10I420Buffer12MutableDataVEv: __ZN6webrtc10I420Buffer12MutableDataVEv,
    /** @export */ _ZN6webrtc10I420Buffer12MutableDataYEv: __ZN6webrtc10I420Buffer12MutableDataYEv,
    /** @export */ _ZN6webrtc10I420Buffer6CreateEii: __ZN6webrtc10I420Buffer6CreateEii,
    /** @export */ _ZN6webrtc10PacketInfoD1Ev: __ZN6webrtc10PacketInfoD1Ev,
    /** @export */ _ZN6webrtc10TimeMicrosEv: __ZN6webrtc10TimeMicrosEv,
    /** @export */ _ZN6webrtc10TruncateIPERKNS_9IPAddressEi: __ZN6webrtc10TruncateIPERKNS_9IPAddressEi,
    /** @export */ _ZN6webrtc10VideoCodecC1Ev: __ZN6webrtc10VideoCodecC1Ev,
    /** @export */ _ZN6webrtc10VideoFrame7Builder12set_rotationENS_13VideoRotationE: __ZN6webrtc10VideoFrame7Builder12set_rotationENS_13VideoRotationE,
    /** @export */ _ZN6webrtc10VideoFrame7Builder15set_color_spaceERKNSt3__28optionalINS_10ColorSpaceEEE: __ZN6webrtc10VideoFrame7Builder15set_color_spaceERKNSt3__28optionalINS_10ColorSpaceEEE,
    /** @export */ _ZN6webrtc10VideoFrame7Builder15set_update_rectERKNSt3__28optionalINS0_10UpdateRectEEE: __ZN6webrtc10VideoFrame7Builder15set_update_rectERKNSt3__28optionalINS0_10UpdateRectEEE,
    /** @export */ _ZN6webrtc10VideoFrame7Builder16set_timestamp_usEx: __ZN6webrtc10VideoFrame7Builder16set_timestamp_usEx,
    /** @export */ _ZN6webrtc10VideoFrame7Builder17set_rtp_timestampEj: __ZN6webrtc10VideoFrame7Builder17set_rtp_timestampEj,
    /** @export */ _ZN6webrtc10VideoFrame7Builder18set_reference_timeERKNSt3__28optionalINS_9TimestampEEE: __ZN6webrtc10VideoFrame7Builder18set_reference_timeERKNSt3__28optionalINS_9TimestampEEE,
    /** @export */ _ZN6webrtc10VideoFrame7Builder22set_video_frame_bufferERKNS_13scoped_refptrINS_16VideoFrameBufferEEE: __ZN6webrtc10VideoFrame7Builder22set_video_frame_bufferERKNS_13scoped_refptrINS_16VideoFrameBufferEEE,
    /** @export */ _ZN6webrtc10VideoFrame7Builder26set_presentation_timestampERKNSt3__28optionalINS_9TimestampEEE: __ZN6webrtc10VideoFrame7Builder26set_presentation_timestampERKNSt3__28optionalINS_9TimestampEEE,
    /** @export */ _ZN6webrtc10VideoFrame7Builder5buildEv: __ZN6webrtc10VideoFrame7Builder5buildEv,
    /** @export */ _ZN6webrtc10VideoFrame7BuilderC1Ev: __ZN6webrtc10VideoFrame7BuilderC1Ev,
    /** @export */ _ZN6webrtc10VideoFrame7BuilderD1Ev: __ZN6webrtc10VideoFrame7BuilderD1Ev,
    /** @export */ _ZN6webrtc10VideoFrameD1Ev: __ZN6webrtc10VideoFrameD1Ev,
    /** @export */ _ZN6webrtc11EnableMediaERNS_33PeerConnectionFactoryDependenciesE: __ZN6webrtc11EnableMediaERNS_33PeerConnectionFactoryDependenciesE,
    /** @export */ _ZN6webrtc11webrtc_impl10RefCounter6IncRefEv: __ZN6webrtc11webrtc_impl10RefCounter6IncRefEv,
    /** @export */ _ZN6webrtc12EncodedImageC1Ev: __ZN6webrtc12EncodedImageC1Ev,
    /** @export */ _ZN6webrtc12EncodedImageD1Ev: __ZN6webrtc12EncodedImageD1Ev,
    /** @export */ _ZN6webrtc12IPIsLoopbackERKNS_9IPAddressE: __ZN6webrtc12IPIsLoopbackERKNS_9IPAddressE,
    /** @export */ _ZN6webrtc12IPIsMacBasedERKNS_9IPAddressE: __ZN6webrtc12IPIsMacBasedERKNS_9IPAddressE,
    /** @export */ _ZN6webrtc12RtcpFeedbackC1ERKS0_: __ZN6webrtc12RtcpFeedbackC1ERKS0_,
    /** @export */ _ZN6webrtc12RtcpFeedbackD1Ev: __ZN6webrtc12RtcpFeedbackD1Ev,
    /** @export */ _ZN6webrtc12RtpExtensionD1Ev: __ZN6webrtc12RtpExtensionD1Ev,
    /** @export */ _ZN6webrtc12SSLCertChainD1Ev: __ZN6webrtc12SSLCertChainD1Ev,
    /** @export */ _ZN6webrtc12VideoEncoder10InitEncodeEPKNS_10VideoCodecEim: __ZN6webrtc12VideoEncoder10InitEncodeEPKNS_10VideoCodecEim,
    /** @export */ _ZN6webrtc12VideoEncoder11EncoderInfoC1ERKS1_: __ZN6webrtc12VideoEncoder11EncoderInfoC1ERKS1_,
    /** @export */ _ZN6webrtc12VideoEncoder11EncoderInfoC1Ev: __ZN6webrtc12VideoEncoder11EncoderInfoC1Ev,
    /** @export */ _ZN6webrtc12VideoEncoder11EncoderInfoD1Ev: __ZN6webrtc12VideoEncoder11EncoderInfoD1Ev,
    /** @export */ _ZN6webrtc12VideoEncoder11OnRttUpdateEx: __ZN6webrtc12VideoEncoder11OnRttUpdateEx,
    /** @export */ _ZN6webrtc12VideoEncoder15ScalingSettingsC1ENS1_4KOffE: __ZN6webrtc12VideoEncoder15ScalingSettingsC1ENS1_4KOffE,
    /** @export */ _ZN6webrtc12VideoEncoder15ScalingSettingsC1Eii: __ZN6webrtc12VideoEncoder15ScalingSettingsC1Eii,
    /** @export */ _ZN6webrtc12VideoEncoder15ScalingSettingsD1Ev: __ZN6webrtc12VideoEncoder15ScalingSettingsD1Ev,
    /** @export */ _ZN6webrtc12VideoEncoder18OnLossNotificationERKNS0_16LossNotificationE: __ZN6webrtc12VideoEncoder18OnLossNotificationERKNS0_16LossNotificationE,
    /** @export */ _ZN6webrtc12VideoEncoder21RateControlParametersC1ERKNS_22VideoBitrateAllocationEd: __ZN6webrtc12VideoEncoder21RateControlParametersC1ERKNS_22VideoBitrateAllocationEd,
    /** @export */ _ZN6webrtc12VideoEncoder21RateControlParametersD1Ev: __ZN6webrtc12VideoEncoder21RateControlParametersD1Ev,
    /** @export */ _ZN6webrtc12VideoEncoder22OnPacketLossRateUpdateEf: __ZN6webrtc12VideoEncoder22OnPacketLossRateUpdateEf,
    /** @export */ _ZN6webrtc12VideoEncoder24SetFecControllerOverrideEPNS_21FecControllerOverrideE: __ZN6webrtc12VideoEncoder24SetFecControllerOverrideEPNS_21FecControllerOverrideE,
    /** @export */ _ZN6webrtc13CryptoOptions32EphemeralKeyExchangeCipherGroups8AddFirstEt: __ZN6webrtc13CryptoOptions32EphemeralKeyExchangeCipherGroups8AddFirstEt,
    /** @export */ _ZN6webrtc13CryptoOptionsC1Ev: __ZN6webrtc13CryptoOptionsC1Ev,
    /** @export */ _ZN6webrtc13IPIsLinkLocalERKNS_9IPAddressE: __ZN6webrtc13IPIsLinkLocalERKNS_9IPAddressE,
    /** @export */ _ZN6webrtc13InitializeSSLEv: __ZN6webrtc13InitializeSSLEv,
    /** @export */ _ZN6webrtc13PortAllocator10InitializeEv: __ZN6webrtc13PortAllocator10InitializeEv,
    /** @export */ _ZN6webrtc13PortAllocator16SetConfigurationERKNSt3__23setINS_13SocketAddressENS1_4lessIS3_EENS1_9allocatorIS3_EEEERKNS1_6vectorINS_17RelayServerConfigENS6_ISC_EEEEiNS_15PortPrunePolicyEPNS_14TurnCustomizerERKNS1_8optionalIiEE: __ZN6webrtc13PortAllocator16SetConfigurationERKNSt3__23setINS_13SocketAddressENS1_4lessIS3_EENS1_9allocatorIS3_EEEERKNS1_6vectorINS_17RelayServerConfigENS6_ISC_EEEEiNS_15PortPrunePolicyEPNS_14TurnCustomizerERKNS1_8optionalIiEE,
    /** @export */ _ZN6webrtc13PortAllocator20DiscardCandidatePoolEv: __ZN6webrtc13PortAllocator20DiscardCandidatePoolEv,
    /** @export */ _ZN6webrtc13PortAllocator35GetCandidateStatsFromPooledSessionsEPNSt3__26vectorINS_14CandidateStatsENS1_9allocatorIS3_EEEE: __ZN6webrtc13PortAllocator35GetCandidateStatsFromPooledSessionsEPNSt3__26vectorINS_14CandidateStatsENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc13PortAllocator35set_restrict_ice_credentials_changeEb: __ZN6webrtc13PortAllocator35set_restrict_ice_credentials_changeEb,
    /** @export */ _ZN6webrtc13PriorityValueC1ENS_8PriorityE: __ZN6webrtc13PriorityValueC1ENS_8PriorityE,
    /** @export */ _ZN6webrtc13RtpParametersC1ERKS0_: __ZN6webrtc13RtpParametersC1ERKS0_,
    /** @export */ _ZN6webrtc13RtpParametersC1Ev: __ZN6webrtc13RtpParametersC1Ev,
    /** @export */ _ZN6webrtc13RtpParametersD1Ev: __ZN6webrtc13RtpParametersD1Ev,
    /** @export */ _ZN6webrtc13SocketAddress13SetResolvedIPERKNS_9IPAddressE: __ZN6webrtc13SocketAddress13SetResolvedIPERKNS_9IPAddressE,
    /** @export */ _ZN6webrtc13SocketAddressC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEi: __ZN6webrtc13SocketAddressC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEi,
    /** @export */ _ZN6webrtc13SocketAddressC1ERKS0_: __ZN6webrtc13SocketAddressC1ERKS0_,
    /** @export */ _ZN6webrtc13SocketAddressC1Ev: __ZN6webrtc13SocketAddressC1Ev,
    /** @export */ _ZN6webrtc13SocketAddressaSERKS0_: __ZN6webrtc13SocketAddressaSERKS0_,
    /** @export */ _ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterC1EPS0_: __ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterC1EPS0_,
    /** @export */ _ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterD1Ev: __ZN6webrtc13TaskQueueBase22CurrentTaskQueueSetterD1Ev,
    /** @export */ _ZN6webrtc13TaskQueueBase7CurrentEv: __ZN6webrtc13TaskQueueBase7CurrentEv,
    /** @export */ _ZN6webrtc13ThreadManager16SetCurrentThreadEPNS_6ThreadE: __ZN6webrtc13ThreadManager16SetCurrentThreadEPNS_6ThreadE,
    /** @export */ _ZN6webrtc13ThreadManager3AddEPNS_6ThreadE: __ZN6webrtc13ThreadManager3AddEPNS_6ThreadE,
    /** @export */ _ZN6webrtc13ThreadManager6RemoveEPNS_6ThreadE: __ZN6webrtc13ThreadManager6RemoveEPNS_6ThreadE,
    /** @export */ _ZN6webrtc13ThreadManager8InstanceEv: __ZN6webrtc13ThreadManager8InstanceEv,
    /** @export */ _ZN6webrtc14AecDumpFactory6CreateEP8_IO_FILExPNS_13TaskQueueBaseE: __ZN6webrtc14AecDumpFactory6CreateEP8_IO_FILExPNS_13TaskQueueBaseE,
    /** @export */ _ZN6webrtc14NetworkManager24SubscribeNetworksChangedEPvN4absl12AnyInvocableIFvvEEE: __ZN6webrtc14NetworkManager24SubscribeNetworksChangedEPvN4absl12AnyInvocableIFvvEEE,
    /** @export */ _ZN6webrtc14NetworkManager26UnsubscribeNetworksChangedEPv: __ZN6webrtc14NetworkManager26UnsubscribeNetworksChangedEPv,
    /** @export */ _ZN6webrtc14RTCCertificate7FromPEMERKNS_17RTCCertificatePEME: __ZN6webrtc14RTCCertificate7FromPEMERKNS_17RTCCertificatePEME,
    /** @export */ _ZN6webrtc14RTCCertificateD1Ev: __ZN6webrtc14RTCCertificateD1Ev,
    /** @export */ _ZN6webrtc14RTCStatsReport13ConstIteratorD1Ev: __ZN6webrtc14RTCStatsReport13ConstIteratorD1Ev,
    /** @export */ _ZN6webrtc14RTCStatsReport13ConstIteratorppEv: __ZN6webrtc14RTCStatsReport13ConstIteratorppEv,
    /** @export */ _ZN6webrtc14RTCStatsReport6CreateENS_9TimestampE: __ZN6webrtc14RTCStatsReport6CreateENS_9TimestampE,
    /** @export */ _ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE: __ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE,
    /** @export */ _ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEESt16initializer_listINS1_4pairIS5_S5_EEE: __ZN6webrtc14SdpVideoFormatC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEESt16initializer_listINS1_4pairIS5_S5_EEE,
    /** @export */ _ZN6webrtc14SdpVideoFormatC1EOS0_: __ZN6webrtc14SdpVideoFormatC1EOS0_,
    /** @export */ _ZN6webrtc14SdpVideoFormatC1ERKS0_: __ZN6webrtc14SdpVideoFormatC1ERKS0_,
    /** @export */ _ZN6webrtc14SdpVideoFormatD1Ev: __ZN6webrtc14SdpVideoFormatD1Ev,
    /** @export */ _ZN6webrtc14SdpVideoFormataSEOS0_: __ZN6webrtc14SdpVideoFormataSEOS0_,
    /** @export */ _ZN6webrtc14SdpVideoFormataSERKS0_: __ZN6webrtc14SdpVideoFormataSERKS0_,
    /** @export */ _ZN6webrtc14SentPacketInfoC1Exx: __ZN6webrtc14SentPacketInfoC1Exx,
    /** @export */ _ZN6webrtc14VideoSinkWantsC1Ev: __ZN6webrtc14VideoSinkWantsC1Ev,
    /** @export */ _ZN6webrtc14VideoSinkWantsD1Ev: __ZN6webrtc14VideoSinkWantsD1Ev,
    /** @export */ _ZN6webrtc15AudioDecoderL1611SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc15AudioDecoderL1611SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc15AudioDecoderL1616MakeAudioDecoderERKNS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE: __ZN6webrtc15AudioDecoderL1616MakeAudioDecoderERKNS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE,
    /** @export */ _ZN6webrtc15AudioEncoderL1611SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc15AudioEncoderL1611SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc15AudioEncoderL1616MakeAudioEncoderERKNS0_6ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE: __ZN6webrtc15AudioEncoderL1616MakeAudioEncoderERKNS0_6ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE,
    /** @export */ _ZN6webrtc15AudioEncoderL1617QueryAudioEncoderERKNS0_6ConfigE: __ZN6webrtc15AudioEncoderL1617QueryAudioEncoderERKNS0_6ConfigE,
    /** @export */ _ZN6webrtc15CloneAudioFrameEPNS_32TransformableAudioFrameInterfaceE: __ZN6webrtc15CloneAudioFrameEPNS_32TransformableAudioFrameInterfaceE,
    /** @export */ _ZN6webrtc15CloneVideoFrameEPNS_32TransformableVideoFrameInterfaceE: __ZN6webrtc15CloneVideoFrameEPNS_32TransformableVideoFrameInterfaceE,
    /** @export */ _ZN6webrtc15RtpCapabilitiesD1Ev: __ZN6webrtc15RtpCapabilitiesD1Ev,
    /** @export */ _ZN6webrtc15SdpTypeToStringENS_7SdpTypeE: __ZN6webrtc15SdpTypeToStringENS_7SdpTypeE,
    /** @export */ _ZN6webrtc16AudioDecoderG71111SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc16AudioDecoderG71111SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc16AudioDecoderG71116MakeAudioDecoderERKNS0_6ConfigE: __ZN6webrtc16AudioDecoderG71116MakeAudioDecoderERKNS0_6ConfigE,
    /** @export */ _ZN6webrtc16AudioDecoderG71123AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE: __ZN6webrtc16AudioDecoderG71123AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc16AudioDecoderG72211SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc16AudioDecoderG72211SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc16AudioDecoderG72216MakeAudioDecoderENS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE: __ZN6webrtc16AudioDecoderG72216MakeAudioDecoderENS0_6ConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE,
    /** @export */ _ZN6webrtc16AudioDecoderG72223AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE: __ZN6webrtc16AudioDecoderG72223AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc16AudioDecoderOpus11SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc16AudioDecoderOpus11SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc16AudioDecoderOpus16MakeAudioDecoderERKNS_11EnvironmentENS_22AudioDecoderOpusConfigE: __ZN6webrtc16AudioDecoderOpus16MakeAudioDecoderERKNS_11EnvironmentENS_22AudioDecoderOpusConfigE,
    /** @export */ _ZN6webrtc16AudioDecoderOpus23AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE: __ZN6webrtc16AudioDecoderOpus23AppendSupportedDecodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc16AudioEncoderG71111SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc16AudioEncoderG71111SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc16AudioEncoderG71116MakeAudioEncoderERKNS0_6ConfigEi: __ZN6webrtc16AudioEncoderG71116MakeAudioEncoderERKNS0_6ConfigEi,
    /** @export */ _ZN6webrtc16AudioEncoderG71117QueryAudioEncoderERKNS0_6ConfigE: __ZN6webrtc16AudioEncoderG71117QueryAudioEncoderERKNS0_6ConfigE,
    /** @export */ _ZN6webrtc16AudioEncoderG71123AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE: __ZN6webrtc16AudioEncoderG71123AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc16AudioEncoderG72211SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc16AudioEncoderG72211SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc16AudioEncoderG72216MakeAudioEncoderERKNS_22AudioEncoderG722ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE: __ZN6webrtc16AudioEncoderG72216MakeAudioEncoderERKNS_22AudioEncoderG722ConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE,
    /** @export */ _ZN6webrtc16AudioEncoderG72217QueryAudioEncoderERKNS_22AudioEncoderG722ConfigE: __ZN6webrtc16AudioEncoderG72217QueryAudioEncoderERKNS_22AudioEncoderG722ConfigE,
    /** @export */ _ZN6webrtc16AudioEncoderG72223AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE: __ZN6webrtc16AudioEncoderG72223AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc16AudioEncoderOpus11SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc16AudioEncoderOpus11SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc16AudioEncoderOpus16MakeAudioEncoderERKNS_11EnvironmentENS_22AudioEncoderOpusConfigERKNS_19AudioEncoderFactory7OptionsE: __ZN6webrtc16AudioEncoderOpus16MakeAudioEncoderERKNS_11EnvironmentENS_22AudioEncoderOpusConfigERKNS_19AudioEncoderFactory7OptionsE,
    /** @export */ _ZN6webrtc16AudioEncoderOpus17QueryAudioEncoderERKNS_22AudioEncoderOpusConfigE: __ZN6webrtc16AudioEncoderOpus17QueryAudioEncoderERKNS_22AudioEncoderOpusConfigE,
    /** @export */ _ZN6webrtc16AudioEncoderOpus23AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE: __ZN6webrtc16AudioEncoderOpus23AppendSupportedEncodersEPNSt3__26vectorINS_14AudioCodecSpecENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc16CreateH264FormatENS_11H264ProfileENS_9H264LevelERKNSt3__212basic_stringIcNS2_11char_traitsIcEENS2_9allocatorIcEEEEb: __ZN6webrtc16CreateH264FormatENS_11H264ProfileENS_9H264LevelERKNSt3__212basic_stringIcNS2_11char_traitsIcEENS2_9allocatorIcEEEEb,
    /** @export */ _ZN6webrtc16GenericFrameInfoC1ERKS0_: __ZN6webrtc16GenericFrameInfoC1ERKS0_,
    /** @export */ _ZN6webrtc16GenericFrameInfoD1Ev: __ZN6webrtc16GenericFrameInfoD1Ev,
    /** @export */ _ZN6webrtc16InterfaceAddressaSERKS0_: __ZN6webrtc16InterfaceAddressaSERKS0_,
    /** @export */ _ZN6webrtc16ReceivedIpPacketC1ENSt3__24spanIKhLm4294967295EEERKNS_13SocketAddressENS1_8optionalINS_9TimestampEEENS_10EcnMarkingENS0_14DecryptionInfoE: __ZN6webrtc16ReceivedIpPacketC1ENSt3__24spanIKhLm4294967295EEERKNS_13SocketAddressENS1_8optionalINS_9TimestampEEENS_10EcnMarkingENS0_14DecryptionInfoE,
    /** @export */ _ZN6webrtc16TimestampAligner18TranslateTimestampExx: __ZN6webrtc16TimestampAligner18TranslateTimestampExx,
    /** @export */ _ZN6webrtc16TimestampAlignerC1Ev: __ZN6webrtc16TimestampAlignerC1Ev,
    /** @export */ _ZN6webrtc16TimestampAlignerD1Ev: __ZN6webrtc16TimestampAlignerD1Ev,
    /** @export */ _ZN6webrtc16VideoFrameBuffer12CropAndScaleEiiiiii: __ZN6webrtc16VideoFrameBuffer12CropAndScaleEiiiiii,
    /** @export */ _ZN6webrtc16VideoFrameBuffer20GetMappedFrameBufferENSt3__24spanINS0_4TypeELm4294967295EEE: __ZN6webrtc16VideoFrameBuffer20GetMappedFrameBufferENSt3__24spanINS0_4TypeELm4294967295EEE,
    /** @export */ _ZN6webrtc16VideoFrameBuffer24PrepareMappedBufferAsyncEmmNS_13scoped_refptrINS0_20PreparedFrameHandlerEEEm: __ZN6webrtc16VideoFrameBuffer24PrepareMappedBufferAsyncEmmNS_13scoped_refptrINS0_20PreparedFrameHandlerEEEm,
    /** @export */ _ZN6webrtc17AsyncPacketSocket20NotifyPacketReceivedERKNS_16ReceivedIpPacketE: __ZN6webrtc17AsyncPacketSocket20NotifyPacketReceivedERKNS_16ReceivedIpPacketE,
    /** @export */ _ZN6webrtc17AsyncPacketSocketD2Ev: __ZN6webrtc17AsyncPacketSocketD2Ev,
    /** @export */ _ZN6webrtc17CodecSpecificInfoC1Ev: __ZN6webrtc17CodecSpecificInfoC1Ev,
    /** @export */ _ZN6webrtc17CodecSpecificInfoD1Ev: __ZN6webrtc17CodecSpecificInfoD1Ev,
    /** @export */ _ZN6webrtc17CopyOnWriteBuffer3SetENSt3__24spanIKhLm4294967295EEE: __ZN6webrtc17CopyOnWriteBuffer3SetENSt3__24spanIKhLm4294967295EEE,
    /** @export */ _ZN6webrtc17CopyOnWriteBufferC1EOS0_: __ZN6webrtc17CopyOnWriteBufferC1EOS0_,
    /** @export */ _ZN6webrtc17CopyOnWriteBufferC1ERKS0_: __ZN6webrtc17CopyOnWriteBufferC1ERKS0_,
    /** @export */ _ZN6webrtc17CopyOnWriteBufferC2Emm: __ZN6webrtc17CopyOnWriteBufferC2Emm,
    /** @export */ _ZN6webrtc17CopyOnWriteBufferD1Ev: __ZN6webrtc17CopyOnWriteBufferD1Ev,
    /** @export */ _ZN6webrtc17DisableRtcUseH264Ev: __ZN6webrtc17DisableRtcUseH264Ev,
    /** @export */ _ZN6webrtc17RelayServerConfigD1Ev: __ZN6webrtc17RelayServerConfigD1Ev,
    /** @export */ _ZN6webrtc17SdpTypeFromStringERKNSt3__212basic_stringIcNS0_11char_traitsIcEENS0_9allocatorIcEEEE: __ZN6webrtc17SdpTypeFromStringERKNSt3__212basic_stringIcNS0_11char_traitsIcEENS0_9allocatorIcEEEE,
    /** @export */ _ZN6webrtc18BasicPortAllocator10SetVpnListERKNSt3__26vectorINS_11NetworkMaskENS1_9allocatorIS3_EEEE: __ZN6webrtc18BasicPortAllocator10SetVpnListERKNSt3__26vectorINS_11NetworkMaskENS1_9allocatorIS3_EEEE,
    /** @export */ _ZN6webrtc18BasicPortAllocator20SetNetworkIgnoreMaskEi: __ZN6webrtc18BasicPortAllocator20SetNetworkIgnoreMaskEi,
    /** @export */ _ZN6webrtc18BasicPortAllocator21CreateSessionInternalENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEiS5_S5_: __ZN6webrtc18BasicPortAllocator21CreateSessionInternalENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEiS5_S5_,
    /** @export */ _ZN6webrtc18BasicPortAllocatorC2ERKNS_11EnvironmentEPNS_14NetworkManagerEPNS_19PacketSocketFactoryEPNS_14TurnCustomizerEPNS_25RelayPortFactoryInterfaceENSt3__210unique_ptrINS_44LocalNetworkAccessPermissionFactoryInterfaceENSC_14default_deleteISE_EEEE: __ZN6webrtc18BasicPortAllocatorC2ERKNS_11EnvironmentEPNS_14NetworkManagerEPNS_19PacketSocketFactoryEPNS_14TurnCustomizerEPNS_25RelayPortFactoryInterfaceENSt3__210unique_ptrINS_44LocalNetworkAccessPermissionFactoryInterfaceENSC_14default_deleteISE_EEEE,
    /** @export */ _ZN6webrtc18BasicPortAllocatorD2Ev: __ZN6webrtc18BasicPortAllocatorD2Ev,
    /** @export */ _ZN6webrtc18CreateIceCandidateENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEEiRKNS0_12basic_stringIcS3_NS0_9allocatorIcEEEEPNS_13SdpParseErrorE: __ZN6webrtc18CreateIceCandidateENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEEiRKNS0_12basic_stringIcS3_NS0_9allocatorIcEEEEPNS_13SdpParseErrorE,
    /** @export */ _ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrIKNS_15FieldTrialsViewENS1_14default_deleteIS4_EEEE: __ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrIKNS_15FieldTrialsViewENS1_14default_deleteIS4_EEEE,
    /** @export */ _ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrINS_16TaskQueueFactoryENS1_14default_deleteIS3_EEEE: __ZN6webrtc18EnvironmentFactory3SetENSt3__210unique_ptrINS_16TaskQueueFactoryENS1_14default_deleteIS3_EEEE,
    /** @export */ _ZN6webrtc18H264SupportedLevelEif: __ZN6webrtc18H264SupportedLevelEif,
    /** @export */ _ZN6webrtc18NetworkManagerBase15IsVpnMacAddressENSt3__24spanIKhLm4294967295EEE: __ZN6webrtc18NetworkManagerBase15IsVpnMacAddressENSt3__24spanIKhLm4294967295EEE,
    /** @export */ _ZN6webrtc18NetworkManagerBase16MergeNetworkListENSt3__26vectorINS1_10unique_ptrINS_7NetworkENS1_14default_deleteIS4_EEEENS1_9allocatorIS7_EEEEPb: __ZN6webrtc18NetworkManagerBase16MergeNetworkListENSt3__26vectorINS1_10unique_ptrINS_7NetworkENS1_14default_deleteIS4_EEEENS1_9allocatorIS7_EEEEPb,
    /** @export */ _ZN6webrtc18NetworkManagerBase21GetAnyAddressNetworksEv: __ZN6webrtc18NetworkManagerBase21GetAnyAddressNetworksEv,
    /** @export */ _ZN6webrtc18NetworkManagerBase27set_default_local_addressesERKNS_9IPAddressES3_: __ZN6webrtc18NetworkManagerBase27set_default_local_addressesERKNS_9IPAddressES3_,
    /** @export */ _ZN6webrtc18NetworkManagerBaseC2Ev: __ZN6webrtc18NetworkManagerBaseC2Ev,
    /** @export */ _ZN6webrtc18RtpCodecCapabilityC1Ev: __ZN6webrtc18RtpCodecCapabilityC1Ev,
    /** @export */ _ZN6webrtc18RtpCodecParametersC1ERKS0_: __ZN6webrtc18RtpCodecParametersC1ERKS0_,
    /** @export */ _ZN6webrtc18RtpTransceiverInitC1ERKS0_: __ZN6webrtc18RtpTransceiverInitC1ERKS0_,
    /** @export */ _ZN6webrtc18RtpTransceiverInitC1Ev: __ZN6webrtc18RtpTransceiverInitC1Ev,
    /** @export */ _ZN6webrtc18RtpTransceiverInitD1Ev: __ZN6webrtc18RtpTransceiverInitD1Ev,
    /** @export */ _ZN6webrtc18VP9ProfileToStringENS_10VP9ProfileE: __ZN6webrtc18VP9ProfileToStringENS_10VP9ProfileE,
    /** @export */ _ZN6webrtc18VideoFrameMetadata10SetFrameIdENSt3__28optionalIxEE: __ZN6webrtc18VideoFrameMetadata10SetFrameIdENSt3__28optionalIxEE,
    /** @export */ _ZN6webrtc18VideoFrameMetadata15SetDependenciesENSt3__28optionalINS1_4spanIKxLm4294967295EEEEE: __ZN6webrtc18VideoFrameMetadata15SetDependenciesENSt3__28optionalINS1_4spanIKxLm4294967295EEEEE,
    /** @export */ _ZN6webrtc18VideoFrameMetadata15SetSpatialIndexEi: __ZN6webrtc18VideoFrameMetadata15SetSpatialIndexEi,
    /** @export */ _ZN6webrtc18VideoFrameMetadata16SetTemporalIndexEi: __ZN6webrtc18VideoFrameMetadata16SetTemporalIndexEi,
    /** @export */ _ZN6webrtc18VideoFrameMetadata7SetSsrcEj: __ZN6webrtc18VideoFrameMetadata7SetSsrcEj,
    /** @export */ _ZN6webrtc18VideoFrameMetadata8SetCsrcsENSt3__26vectorIjNS1_9allocatorIjEEEE: __ZN6webrtc18VideoFrameMetadata8SetCsrcsENSt3__26vectorIjNS1_9allocatorIjEEEE,
    /** @export */ _ZN6webrtc18VideoFrameMetadata8SetWidthEt: __ZN6webrtc18VideoFrameMetadata8SetWidthEt,
    /** @export */ _ZN6webrtc18VideoFrameMetadata9SetHeightEt: __ZN6webrtc18VideoFrameMetadata9SetHeightEt,
    /** @export */ _ZN6webrtc18callback_list_impl21CallbackListReceivers7ForeachENS_12FunctionViewIFvRNS_15UntypedFunctionEEEE: __ZN6webrtc18callback_list_impl21CallbackListReceivers7ForeachENS_12FunctionViewIFvRNS_15UntypedFunctionEEEE,
    /** @export */ _ZN6webrtc18callback_list_impl21CallbackListReceiversC1Ev: __ZN6webrtc18callback_list_impl21CallbackListReceiversC1Ev,
    /** @export */ _ZN6webrtc18callback_list_impl21CallbackListReceiversD1Ev: __ZN6webrtc18callback_list_impl21CallbackListReceiversD1Ev,
    /** @export */ _ZN6webrtc18webrtc_checks_impl22UnreachableCodeReachedEv: __ZN6webrtc18webrtc_checks_impl22UnreachableCodeReachedEv,
    /** @export */ _ZN6webrtc18webrtc_checks_impl8FatalLogEPKciS2_PKNS0_12CheckArgTypeEz: __ZN6webrtc18webrtc_checks_impl8FatalLogEPKciS2_PKNS0_12CheckArgTypeEz,
    /** @export */ _ZN6webrtc19AudioTrackInterface14GetSignalLevelEPi: __ZN6webrtc19AudioTrackInterface14GetSignalLevelEPi,
    /** @export */ _ZN6webrtc19AudioTrackInterface17GetAudioProcessorEv: __ZN6webrtc19AudioTrackInterface17GetAudioProcessorEv,
    /** @export */ _ZN6webrtc19I420BufferInterface6ToI420Ev: __ZN6webrtc19I420BufferInterface6ToI420Ev,
    /** @export */ _ZN6webrtc19NV12BufferInterface12CropAndScaleEiiiiii: __ZN6webrtc19NV12BufferInterface12CropAndScaleEiiiiii,
    /** @export */ _ZN6webrtc19SSLCertificateStatsD1Ev: __ZN6webrtc19SSLCertificateStatsD1Ev,
    /** @export */ _ZN6webrtc20AudioProcessingStatsC1ERKS0_: __ZN6webrtc20AudioProcessingStatsC1ERKS0_,
    /** @export */ _ZN6webrtc20AudioProcessingStatsC1Ev: __ZN6webrtc20AudioProcessingStatsC1Ev,
    /** @export */ _ZN6webrtc20AudioProcessingStatsD1Ev: __ZN6webrtc20AudioProcessingStatsD1Ev,
    /** @export */ _ZN6webrtc20DataChannelInterface16MaxSendQueueSizeEv: __ZN6webrtc20DataChannelInterface16MaxSendQueueSizeEv,
    /** @export */ _ZN6webrtc20DecodedImageCallback7DecodedERNS_10VideoFrameEx: __ZN6webrtc20DecodedImageCallback7DecodedERNS_10VideoFrameEx,
    /** @export */ _ZN6webrtc20IceTransportInternal21SubscribeRoleConflictEPvN4absl12AnyInvocableIFvPS0_EEE: __ZN6webrtc20IceTransportInternal21SubscribeRoleConflictEPvN4absl12AnyInvocableIFvPS0_EEE,
    /** @export */ _ZN6webrtc20IceTransportInternal25AddGatheringStateCallbackEPKvN4absl12AnyInvocableIFvPS0_EEE: __ZN6webrtc20IceTransportInternal25AddGatheringStateCallbackEPKvN4absl12AnyInvocableIFvPS0_EEE,
    /** @export */ _ZN6webrtc20IceTransportInternal26SubscribeCandidateGatheredEPvN4absl12AnyInvocableIFvPS0_RKNS_9CandidateEEEE: __ZN6webrtc20IceTransportInternal26SubscribeCandidateGatheredEPvN4absl12AnyInvocableIFvPS0_RKNS_9CandidateEEEE,
    /** @export */ _ZN6webrtc20IceTransportInternal28RemoveGatheringStateCallbackEPKv: __ZN6webrtc20IceTransportInternal28RemoveGatheringStateCallbackEPKv,
    /** @export */ _ZN6webrtc20IceTransportInternal33SubscribeIceTransportStateChangedEPvN4absl12AnyInvocableIFvPS0_EEE: __ZN6webrtc20IceTransportInternal33SubscribeIceTransportStateChangedEPvN4absl12AnyInvocableIFvPS0_EEE,
    /** @export */ _ZN6webrtc20PhysicalSocketServerC1Ev: __ZN6webrtc20PhysicalSocketServerC1Ev,
    /** @export */ _ZN6webrtc21ParseSdpForVP9ProfileERKNS_17CodecParameterMapE: __ZN6webrtc21ParseSdpForVP9ProfileERKNS_17CodecParameterMapE,
    /** @export */ _ZN6webrtc21RtpEncodingParametersC1ERKS0_: __ZN6webrtc21RtpEncodingParametersC1ERKS0_,
    /** @export */ _ZN6webrtc21RtpEncodingParametersC1Ev: __ZN6webrtc21RtpEncodingParametersC1Ev,
    /** @export */ _ZN6webrtc21RtpEncodingParametersD1Ev: __ZN6webrtc21RtpEncodingParametersD1Ev,
    /** @export */ _ZN6webrtc22GetAdapterTypeFromNameENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE: __ZN6webrtc22GetAdapterTypeFromNameENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE,
    /** @export */ _ZN6webrtc22ParseIceServersOrErrorERKNSt3__26vectorINS_23PeerConnectionInterface9IceServerENS0_9allocatorIS3_EEEEPNS0_3setINS_13SocketAddressENS0_4lessISA_EENS4_ISA_EEEEPNS1_INS_17RelayServerConfigENS4_ISG_EEEE: __ZN6webrtc22ParseIceServersOrErrorERKNSt3__26vectorINS_23PeerConnectionInterface9IceServerENS0_9allocatorIS3_EEEEPNS0_3setINS_13SocketAddressENS0_4lessISA_EENS4_ISA_EEEEPNS1_INS_17RelayServerConfigENS4_ISG_EEEE,
    /** @export */ _ZN6webrtc22VideoBitrateAllocation10SetBitrateEmmj: __ZN6webrtc22VideoBitrateAllocation10SetBitrateEmmj,
    /** @export */ _ZN6webrtc22VideoBitrateAllocationC1Ev: __ZN6webrtc22VideoBitrateAllocationC1Ev,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource10AdaptFrameEiixPiS1_S1_S1_S1_S1_: __ZN6webrtc23AdaptedVideoTrackSource10AdaptFrameEiixPiS1_S1_S1_S1_S1_,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE: __ZN6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource14OnFrameDroppedEv: __ZN6webrtc23AdaptedVideoTrackSource14OnFrameDroppedEv,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE: __ZN6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource18ProcessConstraintsERKNS_27VideoTrackSourceConstraintsE: __ZN6webrtc23AdaptedVideoTrackSource18ProcessConstraintsERKNS_27VideoTrackSourceConstraintsE,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource7OnFrameERKNS_10VideoFrameE: __ZN6webrtc23AdaptedVideoTrackSource7OnFrameERKNS_10VideoFrameE,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSource8GetStatsEPNS_25VideoTrackSourceInterface5StatsE: __ZN6webrtc23AdaptedVideoTrackSource8GetStatsEPNS_25VideoTrackSourceInterface5StatsE,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSourceC2Ei: __ZN6webrtc23AdaptedVideoTrackSourceC2Ei,
    /** @export */ _ZN6webrtc23AdaptedVideoTrackSourceD2Ev: __ZN6webrtc23AdaptedVideoTrackSourceD2Ev,
    /** @export */ _ZN6webrtc23FakeVideoDecoderFactoryC1Ev: __ZN6webrtc23FakeVideoDecoderFactoryC1Ev,
    /** @export */ _ZN6webrtc23PacketTransportInternal28SubscribeNetworkRouteChangedEPvN4absl12AnyInvocableIFvNSt3__28optionalINS_12NetworkRouteEEEEEE: __ZN6webrtc23PacketTransportInternal28SubscribeNetworkRouteChangedEPvN4absl12AnyInvocableIFvNSt3__28optionalINS_12NetworkRouteEEEEEE,
    /** @export */ _ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1ERKS1_: __ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1ERKS1_,
    /** @export */ _ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1Ev: __ZN6webrtc23PeerConnectionInterface16RTCConfigurationC1Ev,
    /** @export */ _ZN6webrtc23PeerConnectionInterface16RTCConfigurationD1Ev: __ZN6webrtc23PeerConnectionInterface16RTCConfigurationD1Ev,
    /** @export */ _ZN6webrtc23PeerConnectionInterface9IceServerC1ERKS1_: __ZN6webrtc23PeerConnectionInterface9IceServerC1ERKS1_,
    /** @export */ _ZN6webrtc23PeerConnectionInterface9IceServerC1Ev: __ZN6webrtc23PeerConnectionInterface9IceServerC1Ev,
    /** @export */ _ZN6webrtc23PeerConnectionInterface9IceServerD1Ev: __ZN6webrtc23PeerConnectionInterface9IceServerD1Ev,
    /** @export */ _ZN6webrtc23RTCCertificateGenerator19GenerateCertificateERKNS_9KeyParamsERKNSt3__28optionalIyEE: __ZN6webrtc23RTCCertificateGenerator19GenerateCertificateERKNS_9KeyParamsERKNSt3__28optionalIyEE,
    /** @export */ _ZN6webrtc23SimulcastEncoderAdapterC1ERKNS_11EnvironmentEPNS_19VideoEncoderFactoryES5_RKNS_14SdpVideoFormatE: __ZN6webrtc23SimulcastEncoderAdapterC1ERKNS_11EnvironmentEPNS_19VideoEncoderFactoryES5_RKNS_14SdpVideoFormatE,
    /** @export */ _ZN6webrtc23SimulcastToSvcConverter12ConvertFrameERNS_12EncodedImageERNS_17CodecSpecificInfoE: __ZN6webrtc23SimulcastToSvcConverter12ConvertFrameERNS_12EncodedImageERNS_17CodecSpecificInfoE,
    /** @export */ _ZN6webrtc23SimulcastToSvcConverter13EncodeStartedEb: __ZN6webrtc23SimulcastToSvcConverter13EncodeStartedEb,
    /** @export */ _ZN6webrtc23SimulcastToSvcConverter17IsConfigSupportedERKNS_10VideoCodecE: __ZN6webrtc23SimulcastToSvcConverter17IsConfigSupportedERKNS_10VideoCodecE,
    /** @export */ _ZN6webrtc23SimulcastToSvcConverterC1ERKNS_10VideoCodecE: __ZN6webrtc23SimulcastToSvcConverterC1ERKNS_10VideoCodecE,
    /** @export */ _ZN6webrtc24AsyncSocketPacketOptionsC1ERKS0_: __ZN6webrtc24AsyncSocketPacketOptionsC1ERKS0_,
    /** @export */ _ZN6webrtc24AsyncSocketPacketOptionsD1Ev: __ZN6webrtc24AsyncSocketPacketOptionsD1Ev,
    /** @export */ _ZN6webrtc24CreateDatagramConnectionERKNS_11EnvironmentENSt3__210unique_ptrINS_13PortAllocatorENS3_14default_deleteIS5_EEEENS3_17basic_string_viewIcNS3_11char_traitsIcEEEEbNS_13scoped_refptrINS_14RTCCertificateEEENS4_INS_18DatagramConnection8ObserverENS6_ISH_EEEENSG_12WireProtocolE: __ZN6webrtc24CreateDatagramConnectionERKNS_11EnvironmentENSt3__210unique_ptrINS_13PortAllocatorENS3_14default_deleteIS5_EEEENS3_17basic_string_viewIcNS3_11char_traitsIcEEEEbNS_13scoped_refptrINS_14RTCCertificateEEENS4_INS_18DatagramConnection8ObserverENS6_ISH_EEEENSG_12WireProtocolE,
    /** @export */ _ZN6webrtc24CreateOutgoingAudioFrameENS_32TransformableAudioFrameInterface9FrameTypeENS_11PayloadTypeEjPKhmNSt3__28optionalIyEEjRKNS5_6vectorIjNS5_9allocatorIjEEEERKNS5_12basic_stringIcNS5_11char_traitsIcEENS9_IcEEEENS6_ItEENS6_IhEE: __ZN6webrtc24CreateOutgoingAudioFrameENS_32TransformableAudioFrameInterface9FrameTypeENS_11PayloadTypeEjPKhmNSt3__28optionalIyEEjRKNS5_6vectorIjNS5_9allocatorIjEEEERKNS5_12basic_stringIcNS5_11char_traitsIcEENS9_IcEEEENS6_ItEENS6_IhEE,
    /** @export */ _ZN6webrtc24CreateOutgoingVideoFrameENS_14VideoFrameTypeENS_11PayloadTypeEjNSt3__24spanIKhLm4294967295EEENS2_8optionalIxEERKNS2_6vectorIjNS2_9allocatorIjEEEENS_14VideoCodecTypeENS6_INS_9TimestampEEEtt: __ZN6webrtc24CreateOutgoingVideoFrameENS_14VideoFrameTypeENS_11PayloadTypeEjNSt3__24spanIKhLm4294967295EEENS2_8optionalIxEERKNS2_6vectorIjNS2_9allocatorIjEEEENS_14VideoCodecTypeENS6_INS_9TimestampEEEtt,
    /** @export */ _ZN6webrtc24CreateSessionDescriptionENS_7SdpTypeENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEPNS_13SdpParseErrorE: __ZN6webrtc24CreateSessionDescriptionENS_7SdpTypeENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEEPNS_13SdpParseErrorE,
    /** @export */ _ZN6webrtc24DtlsTransportInformationC1ENS_18DtlsTransportStateE: __ZN6webrtc24DtlsTransportInformationC1ENS_18DtlsTransportStateE,
    /** @export */ _ZN6webrtc24DtlsTransportInformationC1ERKS0_: __ZN6webrtc24DtlsTransportInformationC1ERKS0_,
    /** @export */ _ZN6webrtc24DtlsTransportInformationaSERKS0_: __ZN6webrtc24DtlsTransportInformationaSERKS0_,
    /** @export */ _ZN6webrtc24PayloadStringToCodecTypeENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE: __ZN6webrtc24PayloadStringToCodecTypeENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE,
    /** @export */ _ZN6webrtc24SctpTransportInformationC1ENS_18SctpTransportStateE: __ZN6webrtc24SctpTransportInformationC1ENS_18SctpTransportStateE,
    /** @export */ _ZN6webrtc24SctpTransportInformationD1Ev: __ZN6webrtc24SctpTransportInformationD1Ev,
    /** @export */ _ZN6webrtc25ScalabilityModeFromStringENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE: __ZN6webrtc25ScalabilityModeFromStringENSt3__217basic_string_viewIcNS0_11char_traitsIcEEEE,
    /** @export */ _ZN6webrtc26CreateScalabilityStructureENS_15ScalabilityModeE: __ZN6webrtc26CreateScalabilityStructureENS_15ScalabilityModeE,
    /** @export */ _ZN6webrtc26H264ProfileLevelIdToStringERKNS_18H264ProfileLevelIdE: __ZN6webrtc26H264ProfileLevelIdToStringERKNS_18H264ProfileLevelIdE,
    /** @export */ _ZN6webrtc26PeerConnectionDependenciesC1EOS0_: __ZN6webrtc26PeerConnectionDependenciesC1EOS0_,
    /** @export */ _ZN6webrtc26PeerConnectionDependenciesC1EPNS_22PeerConnectionObserverE: __ZN6webrtc26PeerConnectionDependenciesC1EPNS_22PeerConnectionObserverE,
    /** @export */ _ZN6webrtc26PeerConnectionDependenciesD1Ev: __ZN6webrtc26PeerConnectionDependenciesD1Ev,
    /** @export */ _ZN6webrtc27CreateVideoTrackSourceProxyEPNS_6ThreadES1_PNS_25VideoTrackSourceInterfaceE: __ZN6webrtc27CreateVideoTrackSourceProxyEPNS_6ThreadES1_PNS_25VideoTrackSourceInterfaceE,
    /** @export */ _ZN6webrtc27SessionDescriptionInterfaceD1Ev: __ZN6webrtc27SessionDescriptionInterfaceD1Ev,
    /** @export */ _ZN6webrtc28AudioDecoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc28AudioDecoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc28AudioDecoderMultiChannelOpus16MakeAudioDecoderENS_34AudioDecoderMultiChannelOpusConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE: __ZN6webrtc28AudioDecoderMultiChannelOpus16MakeAudioDecoderENS_34AudioDecoderMultiChannelOpusConfigENSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE,
    /** @export */ _ZN6webrtc28AudioEncoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE: __ZN6webrtc28AudioEncoderMultiChannelOpus11SdpToConfigERKNS_14SdpAudioFormatE,
    /** @export */ _ZN6webrtc28AudioEncoderMultiChannelOpus16MakeAudioEncoderENS_34AudioEncoderMultiChannelOpusConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE: __ZN6webrtc28AudioEncoderMultiChannelOpus16MakeAudioEncoderENS_34AudioEncoderMultiChannelOpusConfigEiNSt3__28optionalINS_16AudioCodecPairIdEEEPKNS_15FieldTrialsViewE,
    /** @export */ _ZN6webrtc28AudioEncoderMultiChannelOpus17QueryAudioEncoderERKNS_34AudioEncoderMultiChannelOpusConfigE: __ZN6webrtc28AudioEncoderMultiChannelOpus17QueryAudioEncoderERKNS_34AudioEncoderMultiChannelOpusConfigE,
    /** @export */ _ZN6webrtc28RtpHeaderExtensionCapabilityC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEENS_20RtpHeaderExtensionIdENS_23RtpTransceiverDirectionE: __ZN6webrtc28RtpHeaderExtensionCapabilityC1ENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEENS_20RtpHeaderExtensionIdENS_23RtpTransceiverDirectionE,
    /** @export */ _ZN6webrtc28RtpHeaderExtensionCapabilityD1Ev: __ZN6webrtc28RtpHeaderExtensionCapabilityD1Ev,
    /** @export */ _ZN6webrtc29BuiltinAudioProcessingBuilder5BuildERKNS_11EnvironmentE: __ZN6webrtc29BuiltinAudioProcessingBuilder5BuildERKNS_11EnvironmentE,
    /** @export */ _ZN6webrtc29ParseSdpForH264ProfileLevelIdERKNS_17CodecParameterMapE: __ZN6webrtc29ParseSdpForH264ProfileLevelIdERKNS_17CodecParameterMapE,
    /** @export */ _ZN6webrtc32SocketAddressFromSockAddrStorageERK16sockaddr_storagePNS_13SocketAddressE: __ZN6webrtc32SocketAddressFromSockAddrStorageERK16sockaddr_storagePNS_13SocketAddressE,
    /** @export */ _ZN6webrtc33CreateNeuralResidualEchoEstimatorEPKN6tflite4impl15FlatBufferModelEPKNS0_10OpResolverE: __ZN6webrtc33CreateNeuralResidualEchoEstimatorEPKN6tflite4impl15FlatBufferModelEPKNS0_10OpResolverE,
    /** @export */ _ZN6webrtc33PeerConnectionFactoryDependenciesC1EOS0_: __ZN6webrtc33PeerConnectionFactoryDependenciesC1EOS0_,
    /** @export */ _ZN6webrtc33PeerConnectionFactoryDependenciesC1Ev: __ZN6webrtc33PeerConnectionFactoryDependenciesC1Ev,
    /** @export */ _ZN6webrtc33PeerConnectionFactoryDependenciesD1Ev: __ZN6webrtc33PeerConnectionFactoryDependenciesD1Ev,
    /** @export */ _ZN6webrtc34CreateModularPeerConnectionFactoryENS_33PeerConnectionFactoryDependenciesE: __ZN6webrtc34CreateModularPeerConnectionFactoryENS_33PeerConnectionFactoryDependenciesE,
    /** @export */ _ZN6webrtc36CreateH264ConstrainedBaselineProfileERKNS_14SdpVideoFormatE: __ZN6webrtc36CreateH264ConstrainedBaselineProfileERKNS_14SdpVideoFormatE,
    /** @export */ _ZN6webrtc38CreateNeuralResidualEchoEstimatorAsyncERKNS_11EnvironmentENS_13scoped_refptrINS_17TfliteModelHandleEEENSt3__210unique_ptrIN6tflite10OpResolverENS6_14default_deleteIS9_EEEE: __ZN6webrtc38CreateNeuralResidualEchoEstimatorAsyncERKNS_11EnvironmentENS_13scoped_refptrINS_17TfliteModelHandleEEENSt3__210unique_ptrIN6tflite10OpResolverENS6_14default_deleteIS9_EEEE,
    /** @export */ _ZN6webrtc41CreateVideoDecoderSoftwareFallbackWrapperERKNS_11EnvironmentENSt3__210unique_ptrINS_12VideoDecoderENS3_14default_deleteIS5_EEEES8_: __ZN6webrtc41CreateVideoDecoderSoftwareFallbackWrapperERKNS_11EnvironmentENSt3__210unique_ptrINS_12VideoDecoderENS3_14default_deleteIS5_EEEES8_,
    /** @export */ _ZN6webrtc4H26413ParseNaluTypeEh: __ZN6webrtc4H26413ParseNaluTypeEh,
    /** @export */ _ZN6webrtc4H26415FindNaluIndicesENSt3__24spanIKhLm4294967295EEE: __ZN6webrtc4H26415FindNaluIndicesENSt3__24spanIKhLm4294967295EEE,
    /** @export */ _ZN6webrtc51AddH264ConstrainedBaselineProfileToSupportedFormatsEPNSt3__26vectorINS_14SdpVideoFormatENS0_9allocatorIS2_EEEE: __ZN6webrtc51AddH264ConstrainedBaselineProfileToSupportedFormatsEPNSt3__26vectorINS_14SdpVideoFormatENS0_9allocatorIS2_EEEE,
    /** @export */ _ZN6webrtc5Clock16GetRealTimeClockEv: __ZN6webrtc5Clock16GetRealTimeClockEv,
    /** @export */ _ZN6webrtc6Thread13UnwrapCurrentEv: __ZN6webrtc6Thread13UnwrapCurrentEv,
    /** @export */ _ZN6webrtc6Thread15SafeWrapCurrentEv: __ZN6webrtc6Thread15SafeWrapCurrentEv,
    /** @export */ _ZN6webrtc6Thread30IsProcessingMessagesForTestingEv: __ZN6webrtc6Thread30IsProcessingMessagesForTestingEv,
    /** @export */ _ZN6webrtc6Thread6DeleteEv: __ZN6webrtc6Thread6DeleteEv,
    /** @export */ _ZN6webrtc6ThreadC2ENSt3__210unique_ptrINS_12SocketServerENS1_14default_deleteIS3_EEEE: __ZN6webrtc6ThreadC2ENSt3__210unique_ptrINS_12SocketServerENS1_14default_deleteIS3_EEEE,
    /** @export */ _ZN6webrtc6ThreadD2Ev: __ZN6webrtc6ThreadD2Ev,
    /** @export */ _ZN6webrtc7NetworkD1Ev: __ZN6webrtc7NetworkD1Ev,
    /** @export */ _ZN6webrtc8ResourceC2Ev: __ZN6webrtc8ResourceC2Ev,
    /** @export */ _ZN6webrtc8ResourceD2Ev: __ZN6webrtc8ResourceD2Ev,
    /** @export */ _ZN6webrtc8RtpCodecC1ERKS0_: __ZN6webrtc8RtpCodecC1ERKS0_,
    /** @export */ _ZN6webrtc8RtpCodecC1Ev: __ZN6webrtc8RtpCodecC1Ev,
    /** @export */ _ZN6webrtc8RtpCodecC2ERKS0_: __ZN6webrtc8RtpCodecC2ERKS0_,
    /** @export */ _ZN6webrtc8RtpCodecD1Ev: __ZN6webrtc8RtpCodecD1Ev,
    /** @export */ _ZN6webrtc8ToStringENS_12RTCErrorTypeE: __ZN6webrtc8ToStringENS_12RTCErrorTypeE,
    /** @export */ _ZN6webrtc9Candidate20ParseCandidateStringENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE: __ZN6webrtc9Candidate20ParseCandidateStringENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEE,
    /** @export */ _ZN6webrtc9Candidate6AssignERNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEENS1_17basic_string_viewIcS4_EE: __ZN6webrtc9Candidate6AssignERNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEENS1_17basic_string_viewIcS4_EE,
    /** @export */ _ZN6webrtc9CandidateC1Ev: __ZN6webrtc9CandidateC1Ev,
    /** @export */ _ZN6webrtc9KeyParams3RSAEii: __ZN6webrtc9KeyParams3RSAEii,
    /** @export */ _ZN6webrtc9KeyParams5ECDSAENS_7ECCurveE: __ZN6webrtc9KeyParams5ECDSAENS_7ECCurveE,
    /** @export */ _ZN6webrtc9SpsParser8ParseSpsENSt3__24spanIKhLm4294967295EEE: __ZN6webrtc9SpsParser8ParseSpsENSt3__24spanIKhLm4294967295EEE,
    /** @export */ _ZN6webrtc9SpsParser8SpsStateD1Ev: __ZN6webrtc9SpsParser8SpsStateD1Ev,
    /** @export */ _ZNK6tflite17MutableOpResolver24MayContainUserDefinedOpsEv: __ZNK6tflite17MutableOpResolver24MayContainUserDefinedOpsEv,
    /** @export */ _ZNK6tflite17MutableOpResolver6FindOpENS_15BuiltinOperatorEi: __ZNK6tflite17MutableOpResolver6FindOpENS_15BuiltinOperatorEi,
    /** @export */ _ZNK6tflite17MutableOpResolver6FindOpEPKci: __ZNK6tflite17MutableOpResolver6FindOpEPKci,
    /** @export */ _ZNK6webrtc10ColorSpace5rangeEv: __ZNK6webrtc10ColorSpace5rangeEv,
    /** @export */ _ZNK6webrtc10ColorSpace6matrixEv: __ZNK6webrtc10ColorSpace6matrixEv,
    /** @export */ _ZNK6webrtc10ColorSpace8AsStringEv: __ZNK6webrtc10ColorSpace8AsStringEv,
    /** @export */ _ZNK6webrtc10ColorSpace8transferEv: __ZNK6webrtc10ColorSpace8transferEv,
    /** @export */ _ZNK6webrtc10ColorSpace9primariesEv: __ZNK6webrtc10ColorSpace9primariesEv,
    /** @export */ _ZNK6webrtc10VideoCodec19GetFrameDropEnabledEv: __ZNK6webrtc10VideoCodec19GetFrameDropEnabledEv,
    /** @export */ _ZNK6webrtc10VideoCodec3VP9Ev: __ZNK6webrtc10VideoCodec3VP9Ev,
    /** @export */ _ZNK6webrtc10VideoFrame14render_time_msEv: __ZNK6webrtc10VideoFrame14render_time_msEv,
    /** @export */ _ZNK6webrtc10VideoFrame18video_frame_bufferEv: __ZNK6webrtc10VideoFrame18video_frame_bufferEv,
    /** @export */ _ZNK6webrtc10VideoFrame4sizeEv: __ZNK6webrtc10VideoFrame4sizeEv,
    /** @export */ _ZNK6webrtc11ContentInfo17media_descriptionEv: __ZNK6webrtc11ContentInfo17media_descriptionEv,
    /** @export */ _ZNK6webrtc12EncodedImage21SpatialLayerFrameSizeEi: __ZNK6webrtc12EncodedImage21SpatialLayerFrameSizeEi,
    /** @export */ _ZNK6webrtc12IceCandidate8ToStringEv: __ZNK6webrtc12IceCandidate8ToStringEv,
    /** @export */ _ZNK6webrtc12VideoAdapter15GetMaxFramerateEv: __ZNK6webrtc12VideoAdapter15GetMaxFramerateEv,
    /** @export */ _ZNK6webrtc12VideoAdapter15GetTargetPixelsEv: __ZNK6webrtc12VideoAdapter15GetTargetPixelsEv,
    /** @export */ _ZNK6webrtc12VideoDecoder18ImplementationNameEv: __ZNK6webrtc12VideoDecoder18ImplementationNameEv,
    /** @export */ _ZNK6webrtc13SocketAddress12IsLoopbackIPEv: __ZNK6webrtc13SocketAddress12IsLoopbackIPEv,
    /** @export */ _ZNK6webrtc13SocketAddress14IsUnresolvedIPEv: __ZNK6webrtc13SocketAddress14IsUnresolvedIPEv,
    /** @export */ _ZNK6webrtc13SocketAddress15HostAsURIStringEv: __ZNK6webrtc13SocketAddress15HostAsURIStringEv,
    /** @export */ _ZNK6webrtc13SocketAddress16GetIPAddressTypeEv: __ZNK6webrtc13SocketAddress16GetIPAddressTypeEv,
    /** @export */ _ZNK6webrtc13SocketAddress17ToSockAddrStorageEP16sockaddr_storage: __ZNK6webrtc13SocketAddress17ToSockAddrStorageEP16sockaddr_storage,
    /** @export */ _ZNK6webrtc13SocketAddress4portEv: __ZNK6webrtc13SocketAddress4portEv,
    /** @export */ _ZNK6webrtc13SocketAddress5IsNilEv: __ZNK6webrtc13SocketAddress5IsNilEv,
    /** @export */ _ZNK6webrtc13SocketAddress6ipaddrEv: __ZNK6webrtc13SocketAddress6ipaddrEv,
    /** @export */ _ZNK6webrtc14NetworkManager16GetMdnsResponderEv: __ZNK6webrtc14NetworkManager16GetMdnsResponderEv,
    /** @export */ _ZNK6webrtc14RTCCertificate17GetSSLCertificateEv: __ZNK6webrtc14RTCCertificate17GetSSLCertificateEv,
    /** @export */ _ZNK6webrtc14RTCCertificate5ToPEMEv: __ZNK6webrtc14RTCCertificate5ToPEMEv,
    /** @export */ _ZNK6webrtc14RTCCertificate7ExpiresEv: __ZNK6webrtc14RTCCertificate7ExpiresEv,
    /** @export */ _ZNK6webrtc14RTCStatsReport13ConstIteratordeEv: __ZNK6webrtc14RTCStatsReport13ConstIteratordeEv,
    /** @export */ _ZNK6webrtc14RTCStatsReport13ConstIteratorneERKS1_: __ZNK6webrtc14RTCStatsReport13ConstIteratorneERKS1_,
    /** @export */ _ZNK6webrtc14RTCStatsReport3GetERKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE: __ZNK6webrtc14RTCStatsReport3GetERKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE,
    /** @export */ _ZNK6webrtc14RTCStatsReport3endEv: __ZNK6webrtc14RTCStatsReport3endEv,
    /** @export */ _ZNK6webrtc14RTCStatsReport5beginEv: __ZNK6webrtc14RTCStatsReport5beginEv,
    /** @export */ _ZNK6webrtc14SSLCertificate8GetStatsEv: __ZNK6webrtc14SSLCertificate8GetStatsEv,
    /** @export */ _ZNK6webrtc14SdpVideoFormat11IsSameCodecERKS0_: __ZNK6webrtc14SdpVideoFormat11IsSameCodecERKS0_,
    /** @export */ _ZNK6webrtc14SdpVideoFormat13IsCodecInListENSt3__24spanIKS0_Lm4294967295EEE: __ZNK6webrtc14SdpVideoFormat13IsCodecInListENSt3__24spanIKS0_Lm4294967295EEE,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer22storage_representationEv: __ZNK6webrtc16VideoFrameBuffer22storage_representationEv,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetI010Ev: __ZNK6webrtc16VideoFrameBuffer7GetI010Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetI210Ev: __ZNK6webrtc16VideoFrameBuffer7GetI210Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetI410Ev: __ZNK6webrtc16VideoFrameBuffer7GetI410Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetI420Ev: __ZNK6webrtc16VideoFrameBuffer7GetI420Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetI422Ev: __ZNK6webrtc16VideoFrameBuffer7GetI422Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetI444Ev: __ZNK6webrtc16VideoFrameBuffer7GetI444Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer7GetNV12Ev: __ZNK6webrtc16VideoFrameBuffer7GetNV12Ev,
    /** @export */ _ZNK6webrtc16VideoFrameBuffer8GetI420AEv: __ZNK6webrtc16VideoFrameBuffer8GetI420AEv,
    /** @export */ _ZNK6webrtc18BasicPortAllocator22MdnsObfuscationEnabledEv: __ZNK6webrtc18BasicPortAllocator22MdnsObfuscationEnabledEv,
    /** @export */ _ZNK6webrtc18EnvironmentFactory6CreateEv: __ZNK6webrtc18EnvironmentFactory6CreateEv,
    /** @export */ _ZNK6webrtc18NetworkManagerBase11GetNetworksEv: __ZNK6webrtc18NetworkManagerBase11GetNetworksEv,
    /** @export */ _ZNK6webrtc18NetworkManagerBase13CreateNetworkENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEES5_RKNS_9IPAddressEiNS_11AdapterTypeE: __ZNK6webrtc18NetworkManagerBase13CreateNetworkENSt3__217basic_string_viewIcNS1_11char_traitsIcEEEES5_RKNS_9IPAddressEiNS_11AdapterTypeE,
    /** @export */ _ZNK6webrtc18NetworkManagerBase22GetDefaultLocalAddressEiPNS_9IPAddressE: __ZNK6webrtc18NetworkManagerBase22GetDefaultLocalAddressEiPNS_9IPAddressE,
    /** @export */ _ZNK6webrtc18NetworkManagerBase22enumeration_permissionEv: __ZNK6webrtc18NetworkManagerBase22enumeration_permissionEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata10GetFrameIdEv: __ZNK6webrtc18VideoFrameMetadata10GetFrameIdEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata15GetDependenciesEv: __ZNK6webrtc18VideoFrameMetadata15GetDependenciesEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata15GetSpatialIndexEv: __ZNK6webrtc18VideoFrameMetadata15GetSpatialIndexEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata16GetTemporalIndexEv: __ZNK6webrtc18VideoFrameMetadata16GetTemporalIndexEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata7GetSsrcEv: __ZNK6webrtc18VideoFrameMetadata7GetSsrcEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata8GetCsrcsEv: __ZNK6webrtc18VideoFrameMetadata8GetCsrcsEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata8GetWidthEv: __ZNK6webrtc18VideoFrameMetadata8GetWidthEv,
    /** @export */ _ZNK6webrtc18VideoFrameMetadata9GetHeightEv: __ZNK6webrtc18VideoFrameMetadata9GetHeightEv,
    /** @export */ _ZNK6webrtc19I420BufferInterface11ChromaWidthEv: __ZNK6webrtc19I420BufferInterface11ChromaWidthEv,
    /** @export */ _ZNK6webrtc19I420BufferInterface12ChromaHeightEv: __ZNK6webrtc19I420BufferInterface12ChromaHeightEv,
    /** @export */ _ZNK6webrtc19I420BufferInterface4typeEv: __ZNK6webrtc19I420BufferInterface4typeEv,
    /** @export */ _ZNK6webrtc19I420BufferInterface7GetI420Ev: __ZNK6webrtc19I420BufferInterface7GetI420Ev,
    /** @export */ _ZNK6webrtc19NV12BufferInterface11ChromaWidthEv: __ZNK6webrtc19NV12BufferInterface11ChromaWidthEv,
    /** @export */ _ZNK6webrtc19NV12BufferInterface12ChromaHeightEv: __ZNK6webrtc19NV12BufferInterface12ChromaHeightEv,
    /** @export */ _ZNK6webrtc19NV12BufferInterface4typeEv: __ZNK6webrtc19NV12BufferInterface4typeEv,
    /** @export */ _ZNK6webrtc20I420ABufferInterface4typeEv: __ZNK6webrtc20I420ABufferInterface4typeEv,
    /** @export */ _ZNK6webrtc22InternalDecoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatEbNSt3__28optionalINS_10ResolutionEEE: __ZNK6webrtc22InternalDecoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatEbNSt3__28optionalINS_10ResolutionEEE,
    /** @export */ _ZNK6webrtc22InternalDecoderFactory19GetSupportedFormatsEv: __ZNK6webrtc22InternalDecoderFactory19GetSupportedFormatsEv,
    /** @export */ _ZNK6webrtc22InternalEncoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatENSt3__28optionalINS4_12basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEEEENS5_INS_10ResolutionEEE: __ZNK6webrtc22InternalEncoderFactory17QueryCodecSupportERKNS_14SdpVideoFormatENSt3__28optionalINS4_12basic_stringIcNS4_11char_traitsIcEENS4_9allocatorIcEEEEEENS5_INS_10ResolutionEEE,
    /** @export */ _ZNK6webrtc22InternalEncoderFactory19GetSupportedFormatsEv: __ZNK6webrtc22InternalEncoderFactory19GetSupportedFormatsEv,
    /** @export */ _ZNK6webrtc22VideoBitrateAllocation10GetBitrateEmm: __ZNK6webrtc22VideoBitrateAllocation10GetBitrateEmm,
    /** @export */ _ZNK6webrtc22VideoBitrateAllocation8ToStringEv: __ZNK6webrtc22VideoBitrateAllocation8ToStringEv,
    /** @export */ _ZNK6webrtc23SimulcastToSvcConverter9GetConfigEv: __ZNK6webrtc23SimulcastToSvcConverter9GetConfigEv,
    /** @export */ _ZNK6webrtc27SessionDescriptionInterface5CloneEv: __ZNK6webrtc27SessionDescriptionInterface5CloneEv,
    /** @export */ _ZNK6webrtc27SessionDescriptionInterface8ToStringEv: __ZNK6webrtc27SessionDescriptionInterface8ToStringEv,
    /** @export */ _ZNK6webrtc7Network5CloneEv: __ZNK6webrtc7Network5CloneEv,
    /** @export */ _ZNK6webrtc8RTCError7messageEv: __ZNK6webrtc8RTCError7messageEv,
    /** @export */ _ZNK6webrtc8RTCStats10AttributesEv: __ZNK6webrtc8RTCStats10AttributesEv,
    /** @export */ _ZNK6webrtc8RtpCodec9mime_typeEv: __ZNK6webrtc8RtpCodec9mime_typeEv,
    /** @export */ _ZNK6webrtc9Attribute4nameEv: __ZNK6webrtc9Attribute4nameEv,
    /** @export */ _ZNK6webrtc9Attribute8ToStringEv: __ZNK6webrtc9Attribute8ToStringEv,
    /** @export */ _ZNK6webrtc9Attribute9has_valueEv: __ZNK6webrtc9Attribute9has_valueEv,
    /** @export */ _ZNK6webrtc9Candidate20ToCandidateAttributeEb: __ZNK6webrtc9Candidate20ToCandidateAttributeEb,
    /** @export */ _ZNK6webrtc9Candidate9type_nameEv: __ZNK6webrtc9Candidate9type_nameEv,
    /** @export */ _ZNK6webrtc9IPAddress17ToSensitiveStringEv: __ZNK6webrtc9IPAddress17ToSensitiveStringEv,
    /** @export */ _ZNK6webrtc9IPAddress5IsNilEv: __ZNK6webrtc9IPAddress5IsNilEv,
    /** @export */ _ZNK6webrtc9IPAddress8ToStringEv: __ZNK6webrtc9IPAddress8ToStringEv,
    /** @export */ _ZNK6webrtc9KeyParams10rsa_paramsEv: __ZNK6webrtc9KeyParams10rsa_paramsEv,
    /** @export */ _ZNK6webrtc9KeyParams7IsValidEv: __ZNK6webrtc9KeyParams7IsValidEv,
    /** @export */ _ZThn4_NK6webrtc14NetworkManager16GetMdnsResponderEv: __ZThn4_NK6webrtc14NetworkManager16GetMdnsResponderEv,
    /** @export */ _ZThn8_N6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE: __ZThn8_N6webrtc23AdaptedVideoTrackSource10RemoveSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEE,
    /** @export */ _ZThn8_N6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE: __ZThn8_N6webrtc23AdaptedVideoTrackSource15AddOrUpdateSinkEPNS_18VideoSinkInterfaceINS_10VideoFrameEEERKNS_14VideoSinkWantsE,
    /** @export */ __call_sighandler: ___call_sighandler,
    /** @export */ __pthread_create_js: ___pthread_create_js,
    /** @export */ __syscall_chmod: ___syscall_chmod,
    /** @export */ __syscall_dup: ___syscall_dup,
    /** @export */ __syscall_faccessat: ___syscall_faccessat,
    /** @export */ __syscall_fchmod: ___syscall_fchmod,
    /** @export */ __syscall_fchown32: ___syscall_fchown32,
    /** @export */ __syscall_fcntl64: ___syscall_fcntl64,
    /** @export */ __syscall_fstat64: ___syscall_fstat64,
    /** @export */ __syscall_ftruncate64: ___syscall_ftruncate64,
    /** @export */ __syscall_getcwd: ___syscall_getcwd,
    /** @export */ __syscall_geteuid32: ___syscall_geteuid32,
    /** @export */ __syscall_ioctl: ___syscall_ioctl,
    /** @export */ __syscall_lstat64: ___syscall_lstat64,
    /** @export */ __syscall_mkdirat: ___syscall_mkdirat,
    /** @export */ __syscall_newfstatat: ___syscall_newfstatat,
    /** @export */ __syscall_openat: ___syscall_openat,
    /** @export */ __syscall_poll: ___syscall_poll,
    /** @export */ __syscall_poll_nonblocking: ___syscall_poll_nonblocking,
    /** @export */ __syscall_readlinkat: ___syscall_readlinkat,
    /** @export */ __syscall_recvmsg: ___syscall_recvmsg,
    /** @export */ __syscall_rmdir: ___syscall_rmdir,
    /** @export */ __syscall_sendmsg: ___syscall_sendmsg,
    /** @export */ __syscall_sendto: ___syscall_sendto,
    /** @export */ __syscall_shutdown: ___syscall_shutdown,
    /** @export */ __syscall_stat64: ___syscall_stat64,
    /** @export */ __syscall_uname: ___syscall_uname,
    /** @export */ __syscall_unlinkat: ___syscall_unlinkat,
    /** @export */ __syscall_utimensat: ___syscall_utimensat,
    /** @export */ _abort_js: __abort_js,
    /** @export */ _emscripten_init_main_thread_js: __emscripten_init_main_thread_js,
    /** @export */ _emscripten_notify_mailbox_postmessage: __emscripten_notify_mailbox_postmessage,
    /** @export */ _emscripten_receive_on_main_thread_js: __emscripten_receive_on_main_thread_js,
    /** @export */ _emscripten_runtime_keepalive_clear: __emscripten_runtime_keepalive_clear,
    /** @export */ _emscripten_thread_cleanup: __emscripten_thread_cleanup,
    /** @export */ _emscripten_thread_mailbox_await: __emscripten_thread_mailbox_await,
    /** @export */ _emscripten_thread_set_strongref: __emscripten_thread_set_strongref,
    /** @export */ _emscripten_throw_longjmp: __emscripten_throw_longjmp,
    /** @export */ _gmtime_js: __gmtime_js,
    /** @export */ _localtime_js: __localtime_js,
    /** @export */ _mktime_js: __mktime_js,
    /** @export */ _mmap_js: __mmap_js,
    /** @export */ _munmap_js: __munmap_js,
    /** @export */ _timegm_js: __timegm_js,
    /** @export */ _tzset_js: __tzset_js,
    /** @export */ clock_time_get: _clock_time_get,
    /** @export */ emscripten_check_blocking_allowed: _emscripten_check_blocking_allowed,
    /** @export */ emscripten_date_now: _emscripten_date_now,
    /** @export */ emscripten_errn: _emscripten_errn,
    /** @export */ emscripten_exit_with_live_runtime: _emscripten_exit_with_live_runtime,
    /** @export */ emscripten_get_callstack: _emscripten_get_callstack,
    /** @export */ emscripten_get_heap_max: _emscripten_get_heap_max,
    /** @export */ emscripten_get_now: _emscripten_get_now,
    /** @export */ emscripten_glActiveTexture: _emscripten_glActiveTexture,
    /** @export */ emscripten_glAttachShader: _emscripten_glAttachShader,
    /** @export */ emscripten_glBeginQuery: _emscripten_glBeginQuery,
    /** @export */ emscripten_glBeginTransformFeedback: _emscripten_glBeginTransformFeedback,
    /** @export */ emscripten_glBindAttribLocation: _emscripten_glBindAttribLocation,
    /** @export */ emscripten_glBindBuffer: _emscripten_glBindBuffer,
    /** @export */ emscripten_glBindBufferBase: _emscripten_glBindBufferBase,
    /** @export */ emscripten_glBindBufferRange: _emscripten_glBindBufferRange,
    /** @export */ emscripten_glBindFramebuffer: _emscripten_glBindFramebuffer,
    /** @export */ emscripten_glBindRenderbuffer: _emscripten_glBindRenderbuffer,
    /** @export */ emscripten_glBindSampler: _emscripten_glBindSampler,
    /** @export */ emscripten_glBindTexture: _emscripten_glBindTexture,
    /** @export */ emscripten_glBindTransformFeedback: _emscripten_glBindTransformFeedback,
    /** @export */ emscripten_glBindVertexArray: _emscripten_glBindVertexArray,
    /** @export */ emscripten_glBlendColor: _emscripten_glBlendColor,
    /** @export */ emscripten_glBlendEquation: _emscripten_glBlendEquation,
    /** @export */ emscripten_glBlendEquationSeparate: _emscripten_glBlendEquationSeparate,
    /** @export */ emscripten_glBlendFunc: _emscripten_glBlendFunc,
    /** @export */ emscripten_glBlendFuncSeparate: _emscripten_glBlendFuncSeparate,
    /** @export */ emscripten_glBlitFramebuffer: _emscripten_glBlitFramebuffer,
    /** @export */ emscripten_glBufferData: _emscripten_glBufferData,
    /** @export */ emscripten_glBufferSubData: _emscripten_glBufferSubData,
    /** @export */ emscripten_glCheckFramebufferStatus: _emscripten_glCheckFramebufferStatus,
    /** @export */ emscripten_glClear: _emscripten_glClear,
    /** @export */ emscripten_glClearBufferfi: _emscripten_glClearBufferfi,
    /** @export */ emscripten_glClearBufferfv: _emscripten_glClearBufferfv,
    /** @export */ emscripten_glClearBufferiv: _emscripten_glClearBufferiv,
    /** @export */ emscripten_glClearBufferuiv: _emscripten_glClearBufferuiv,
    /** @export */ emscripten_glClearColor: _emscripten_glClearColor,
    /** @export */ emscripten_glClearDepthf: _emscripten_glClearDepthf,
    /** @export */ emscripten_glClearStencil: _emscripten_glClearStencil,
    /** @export */ emscripten_glClientWaitSync: _emscripten_glClientWaitSync,
    /** @export */ emscripten_glColorMask: _emscripten_glColorMask,
    /** @export */ emscripten_glCompileShader: _emscripten_glCompileShader,
    /** @export */ emscripten_glCompressedTexImage2D: _emscripten_glCompressedTexImage2D,
    /** @export */ emscripten_glCompressedTexImage3D: _emscripten_glCompressedTexImage3D,
    /** @export */ emscripten_glCompressedTexSubImage2D: _emscripten_glCompressedTexSubImage2D,
    /** @export */ emscripten_glCompressedTexSubImage3D: _emscripten_glCompressedTexSubImage3D,
    /** @export */ emscripten_glCopyBufferSubData: _emscripten_glCopyBufferSubData,
    /** @export */ emscripten_glCopyTexImage2D: _emscripten_glCopyTexImage2D,
    /** @export */ emscripten_glCopyTexSubImage2D: _emscripten_glCopyTexSubImage2D,
    /** @export */ emscripten_glCopyTexSubImage3D: _emscripten_glCopyTexSubImage3D,
    /** @export */ emscripten_glCreateProgram: _emscripten_glCreateProgram,
    /** @export */ emscripten_glCreateShader: _emscripten_glCreateShader,
    /** @export */ emscripten_glCullFace: _emscripten_glCullFace,
    /** @export */ emscripten_glDeleteBuffers: _emscripten_glDeleteBuffers,
    /** @export */ emscripten_glDeleteFramebuffers: _emscripten_glDeleteFramebuffers,
    /** @export */ emscripten_glDeleteProgram: _emscripten_glDeleteProgram,
    /** @export */ emscripten_glDeleteQueries: _emscripten_glDeleteQueries,
    /** @export */ emscripten_glDeleteRenderbuffers: _emscripten_glDeleteRenderbuffers,
    /** @export */ emscripten_glDeleteSamplers: _emscripten_glDeleteSamplers,
    /** @export */ emscripten_glDeleteShader: _emscripten_glDeleteShader,
    /** @export */ emscripten_glDeleteSync: _emscripten_glDeleteSync,
    /** @export */ emscripten_glDeleteTextures: _emscripten_glDeleteTextures,
    /** @export */ emscripten_glDeleteTransformFeedbacks: _emscripten_glDeleteTransformFeedbacks,
    /** @export */ emscripten_glDeleteVertexArrays: _emscripten_glDeleteVertexArrays,
    /** @export */ emscripten_glDepthFunc: _emscripten_glDepthFunc,
    /** @export */ emscripten_glDepthMask: _emscripten_glDepthMask,
    /** @export */ emscripten_glDepthRangef: _emscripten_glDepthRangef,
    /** @export */ emscripten_glDetachShader: _emscripten_glDetachShader,
    /** @export */ emscripten_glDisable: _emscripten_glDisable,
    /** @export */ emscripten_glDisableVertexAttribArray: _emscripten_glDisableVertexAttribArray,
    /** @export */ emscripten_glDrawArrays: _emscripten_glDrawArrays,
    /** @export */ emscripten_glDrawArraysInstanced: _emscripten_glDrawArraysInstanced,
    /** @export */ emscripten_glDrawBuffers: _emscripten_glDrawBuffers,
    /** @export */ emscripten_glDrawElements: _emscripten_glDrawElements,
    /** @export */ emscripten_glDrawElementsInstanced: _emscripten_glDrawElementsInstanced,
    /** @export */ emscripten_glDrawRangeElements: _emscripten_glDrawRangeElements,
    /** @export */ emscripten_glEnable: _emscripten_glEnable,
    /** @export */ emscripten_glEnableVertexAttribArray: _emscripten_glEnableVertexAttribArray,
    /** @export */ emscripten_glEndQuery: _emscripten_glEndQuery,
    /** @export */ emscripten_glEndTransformFeedback: _emscripten_glEndTransformFeedback,
    /** @export */ emscripten_glFenceSync: _emscripten_glFenceSync,
    /** @export */ emscripten_glFinish: _emscripten_glFinish,
    /** @export */ emscripten_glFlush: _emscripten_glFlush,
    /** @export */ emscripten_glFramebufferRenderbuffer: _emscripten_glFramebufferRenderbuffer,
    /** @export */ emscripten_glFramebufferTexture2D: _emscripten_glFramebufferTexture2D,
    /** @export */ emscripten_glFramebufferTextureLayer: _emscripten_glFramebufferTextureLayer,
    /** @export */ emscripten_glFrontFace: _emscripten_glFrontFace,
    /** @export */ emscripten_glGenBuffers: _emscripten_glGenBuffers,
    /** @export */ emscripten_glGenFramebuffers: _emscripten_glGenFramebuffers,
    /** @export */ emscripten_glGenQueries: _emscripten_glGenQueries,
    /** @export */ emscripten_glGenRenderbuffers: _emscripten_glGenRenderbuffers,
    /** @export */ emscripten_glGenSamplers: _emscripten_glGenSamplers,
    /** @export */ emscripten_glGenTextures: _emscripten_glGenTextures,
    /** @export */ emscripten_glGenTransformFeedbacks: _emscripten_glGenTransformFeedbacks,
    /** @export */ emscripten_glGenVertexArrays: _emscripten_glGenVertexArrays,
    /** @export */ emscripten_glGenerateMipmap: _emscripten_glGenerateMipmap,
    /** @export */ emscripten_glGetActiveAttrib: _emscripten_glGetActiveAttrib,
    /** @export */ emscripten_glGetActiveUniform: _emscripten_glGetActiveUniform,
    /** @export */ emscripten_glGetActiveUniformBlockName: _emscripten_glGetActiveUniformBlockName,
    /** @export */ emscripten_glGetActiveUniformBlockiv: _emscripten_glGetActiveUniformBlockiv,
    /** @export */ emscripten_glGetActiveUniformsiv: _emscripten_glGetActiveUniformsiv,
    /** @export */ emscripten_glGetAttachedShaders: _emscripten_glGetAttachedShaders,
    /** @export */ emscripten_glGetAttribLocation: _emscripten_glGetAttribLocation,
    /** @export */ emscripten_glGetBooleanv: _emscripten_glGetBooleanv,
    /** @export */ emscripten_glGetBufferParameteri64v: _emscripten_glGetBufferParameteri64v,
    /** @export */ emscripten_glGetBufferParameteriv: _emscripten_glGetBufferParameteriv,
    /** @export */ emscripten_glGetError: _emscripten_glGetError,
    /** @export */ emscripten_glGetFloatv: _emscripten_glGetFloatv,
    /** @export */ emscripten_glGetFragDataLocation: _emscripten_glGetFragDataLocation,
    /** @export */ emscripten_glGetFramebufferAttachmentParameteriv: _emscripten_glGetFramebufferAttachmentParameteriv,
    /** @export */ emscripten_glGetInteger64i_v: _emscripten_glGetInteger64i_v,
    /** @export */ emscripten_glGetInteger64v: _emscripten_glGetInteger64v,
    /** @export */ emscripten_glGetIntegeri_v: _emscripten_glGetIntegeri_v,
    /** @export */ emscripten_glGetIntegerv: _emscripten_glGetIntegerv,
    /** @export */ emscripten_glGetInternalformativ: _emscripten_glGetInternalformativ,
    /** @export */ emscripten_glGetProgramInfoLog: _emscripten_glGetProgramInfoLog,
    /** @export */ emscripten_glGetProgramiv: _emscripten_glGetProgramiv,
    /** @export */ emscripten_glGetQueryObjectuiv: _emscripten_glGetQueryObjectuiv,
    /** @export */ emscripten_glGetQueryiv: _emscripten_glGetQueryiv,
    /** @export */ emscripten_glGetRenderbufferParameteriv: _emscripten_glGetRenderbufferParameteriv,
    /** @export */ emscripten_glGetSamplerParameterfv: _emscripten_glGetSamplerParameterfv,
    /** @export */ emscripten_glGetSamplerParameteriv: _emscripten_glGetSamplerParameteriv,
    /** @export */ emscripten_glGetShaderInfoLog: _emscripten_glGetShaderInfoLog,
    /** @export */ emscripten_glGetShaderPrecisionFormat: _emscripten_glGetShaderPrecisionFormat,
    /** @export */ emscripten_glGetShaderSource: _emscripten_glGetShaderSource,
    /** @export */ emscripten_glGetShaderiv: _emscripten_glGetShaderiv,
    /** @export */ emscripten_glGetString: _emscripten_glGetString,
    /** @export */ emscripten_glGetStringi: _emscripten_glGetStringi,
    /** @export */ emscripten_glGetSynciv: _emscripten_glGetSynciv,
    /** @export */ emscripten_glGetTexParameterfv: _emscripten_glGetTexParameterfv,
    /** @export */ emscripten_glGetTexParameteriv: _emscripten_glGetTexParameteriv,
    /** @export */ emscripten_glGetTransformFeedbackVarying: _emscripten_glGetTransformFeedbackVarying,
    /** @export */ emscripten_glGetUniformBlockIndex: _emscripten_glGetUniformBlockIndex,
    /** @export */ emscripten_glGetUniformIndices: _emscripten_glGetUniformIndices,
    /** @export */ emscripten_glGetUniformLocation: _emscripten_glGetUniformLocation,
    /** @export */ emscripten_glGetUniformfv: _emscripten_glGetUniformfv,
    /** @export */ emscripten_glGetUniformiv: _emscripten_glGetUniformiv,
    /** @export */ emscripten_glGetUniformuiv: _emscripten_glGetUniformuiv,
    /** @export */ emscripten_glGetVertexAttribIiv: _emscripten_glGetVertexAttribIiv,
    /** @export */ emscripten_glGetVertexAttribIuiv: _emscripten_glGetVertexAttribIuiv,
    /** @export */ emscripten_glGetVertexAttribPointerv: _emscripten_glGetVertexAttribPointerv,
    /** @export */ emscripten_glGetVertexAttribfv: _emscripten_glGetVertexAttribfv,
    /** @export */ emscripten_glGetVertexAttribiv: _emscripten_glGetVertexAttribiv,
    /** @export */ emscripten_glHint: _emscripten_glHint,
    /** @export */ emscripten_glInvalidateFramebuffer: _emscripten_glInvalidateFramebuffer,
    /** @export */ emscripten_glInvalidateSubFramebuffer: _emscripten_glInvalidateSubFramebuffer,
    /** @export */ emscripten_glIsBuffer: _emscripten_glIsBuffer,
    /** @export */ emscripten_glIsEnabled: _emscripten_glIsEnabled,
    /** @export */ emscripten_glIsFramebuffer: _emscripten_glIsFramebuffer,
    /** @export */ emscripten_glIsProgram: _emscripten_glIsProgram,
    /** @export */ emscripten_glIsQuery: _emscripten_glIsQuery,
    /** @export */ emscripten_glIsRenderbuffer: _emscripten_glIsRenderbuffer,
    /** @export */ emscripten_glIsSampler: _emscripten_glIsSampler,
    /** @export */ emscripten_glIsShader: _emscripten_glIsShader,
    /** @export */ emscripten_glIsSync: _emscripten_glIsSync,
    /** @export */ emscripten_glIsTexture: _emscripten_glIsTexture,
    /** @export */ emscripten_glIsTransformFeedback: _emscripten_glIsTransformFeedback,
    /** @export */ emscripten_glIsVertexArray: _emscripten_glIsVertexArray,
    /** @export */ emscripten_glLineWidth: _emscripten_glLineWidth,
    /** @export */ emscripten_glLinkProgram: _emscripten_glLinkProgram,
    /** @export */ emscripten_glPauseTransformFeedback: _emscripten_glPauseTransformFeedback,
    /** @export */ emscripten_glPixelStorei: _emscripten_glPixelStorei,
    /** @export */ emscripten_glPolygonOffset: _emscripten_glPolygonOffset,
    /** @export */ emscripten_glReadBuffer: _emscripten_glReadBuffer,
    /** @export */ emscripten_glReadPixels: _emscripten_glReadPixels,
    /** @export */ emscripten_glReleaseShaderCompiler: _emscripten_glReleaseShaderCompiler,
    /** @export */ emscripten_glRenderbufferStorage: _emscripten_glRenderbufferStorage,
    /** @export */ emscripten_glRenderbufferStorageMultisample: _emscripten_glRenderbufferStorageMultisample,
    /** @export */ emscripten_glResumeTransformFeedback: _emscripten_glResumeTransformFeedback,
    /** @export */ emscripten_glSampleCoverage: _emscripten_glSampleCoverage,
    /** @export */ emscripten_glSamplerParameterf: _emscripten_glSamplerParameterf,
    /** @export */ emscripten_glSamplerParameterfv: _emscripten_glSamplerParameterfv,
    /** @export */ emscripten_glSamplerParameteri: _emscripten_glSamplerParameteri,
    /** @export */ emscripten_glSamplerParameteriv: _emscripten_glSamplerParameteriv,
    /** @export */ emscripten_glScissor: _emscripten_glScissor,
    /** @export */ emscripten_glShaderBinary: _emscripten_glShaderBinary,
    /** @export */ emscripten_glShaderSource: _emscripten_glShaderSource,
    /** @export */ emscripten_glStencilFunc: _emscripten_glStencilFunc,
    /** @export */ emscripten_glStencilFuncSeparate: _emscripten_glStencilFuncSeparate,
    /** @export */ emscripten_glStencilMask: _emscripten_glStencilMask,
    /** @export */ emscripten_glStencilMaskSeparate: _emscripten_glStencilMaskSeparate,
    /** @export */ emscripten_glStencilOp: _emscripten_glStencilOp,
    /** @export */ emscripten_glStencilOpSeparate: _emscripten_glStencilOpSeparate,
    /** @export */ emscripten_glTexImage2D: _emscripten_glTexImage2D,
    /** @export */ emscripten_glTexImage3D: _emscripten_glTexImage3D,
    /** @export */ emscripten_glTexParameterf: _emscripten_glTexParameterf,
    /** @export */ emscripten_glTexParameterfv: _emscripten_glTexParameterfv,
    /** @export */ emscripten_glTexParameteri: _emscripten_glTexParameteri,
    /** @export */ emscripten_glTexParameteriv: _emscripten_glTexParameteriv,
    /** @export */ emscripten_glTexStorage2D: _emscripten_glTexStorage2D,
    /** @export */ emscripten_glTexStorage3D: _emscripten_glTexStorage3D,
    /** @export */ emscripten_glTexSubImage2D: _emscripten_glTexSubImage2D,
    /** @export */ emscripten_glTexSubImage3D: _emscripten_glTexSubImage3D,
    /** @export */ emscripten_glTransformFeedbackVaryings: _emscripten_glTransformFeedbackVaryings,
    /** @export */ emscripten_glUniform1f: _emscripten_glUniform1f,
    /** @export */ emscripten_glUniform1fv: _emscripten_glUniform1fv,
    /** @export */ emscripten_glUniform1i: _emscripten_glUniform1i,
    /** @export */ emscripten_glUniform1iv: _emscripten_glUniform1iv,
    /** @export */ emscripten_glUniform1ui: _emscripten_glUniform1ui,
    /** @export */ emscripten_glUniform1uiv: _emscripten_glUniform1uiv,
    /** @export */ emscripten_glUniform2f: _emscripten_glUniform2f,
    /** @export */ emscripten_glUniform2fv: _emscripten_glUniform2fv,
    /** @export */ emscripten_glUniform2i: _emscripten_glUniform2i,
    /** @export */ emscripten_glUniform2iv: _emscripten_glUniform2iv,
    /** @export */ emscripten_glUniform2ui: _emscripten_glUniform2ui,
    /** @export */ emscripten_glUniform2uiv: _emscripten_glUniform2uiv,
    /** @export */ emscripten_glUniform3f: _emscripten_glUniform3f,
    /** @export */ emscripten_glUniform3fv: _emscripten_glUniform3fv,
    /** @export */ emscripten_glUniform3i: _emscripten_glUniform3i,
    /** @export */ emscripten_glUniform3iv: _emscripten_glUniform3iv,
    /** @export */ emscripten_glUniform3ui: _emscripten_glUniform3ui,
    /** @export */ emscripten_glUniform3uiv: _emscripten_glUniform3uiv,
    /** @export */ emscripten_glUniform4f: _emscripten_glUniform4f,
    /** @export */ emscripten_glUniform4fv: _emscripten_glUniform4fv,
    /** @export */ emscripten_glUniform4i: _emscripten_glUniform4i,
    /** @export */ emscripten_glUniform4iv: _emscripten_glUniform4iv,
    /** @export */ emscripten_glUniform4ui: _emscripten_glUniform4ui,
    /** @export */ emscripten_glUniform4uiv: _emscripten_glUniform4uiv,
    /** @export */ emscripten_glUniformBlockBinding: _emscripten_glUniformBlockBinding,
    /** @export */ emscripten_glUniformMatrix2fv: _emscripten_glUniformMatrix2fv,
    /** @export */ emscripten_glUniformMatrix2x3fv: _emscripten_glUniformMatrix2x3fv,
    /** @export */ emscripten_glUniformMatrix2x4fv: _emscripten_glUniformMatrix2x4fv,
    /** @export */ emscripten_glUniformMatrix3fv: _emscripten_glUniformMatrix3fv,
    /** @export */ emscripten_glUniformMatrix3x2fv: _emscripten_glUniformMatrix3x2fv,
    /** @export */ emscripten_glUniformMatrix3x4fv: _emscripten_glUniformMatrix3x4fv,
    /** @export */ emscripten_glUniformMatrix4fv: _emscripten_glUniformMatrix4fv,
    /** @export */ emscripten_glUniformMatrix4x2fv: _emscripten_glUniformMatrix4x2fv,
    /** @export */ emscripten_glUniformMatrix4x3fv: _emscripten_glUniformMatrix4x3fv,
    /** @export */ emscripten_glUseProgram: _emscripten_glUseProgram,
    /** @export */ emscripten_glValidateProgram: _emscripten_glValidateProgram,
    /** @export */ emscripten_glVertexAttrib1f: _emscripten_glVertexAttrib1f,
    /** @export */ emscripten_glVertexAttrib1fv: _emscripten_glVertexAttrib1fv,
    /** @export */ emscripten_glVertexAttrib2f: _emscripten_glVertexAttrib2f,
    /** @export */ emscripten_glVertexAttrib2fv: _emscripten_glVertexAttrib2fv,
    /** @export */ emscripten_glVertexAttrib3f: _emscripten_glVertexAttrib3f,
    /** @export */ emscripten_glVertexAttrib3fv: _emscripten_glVertexAttrib3fv,
    /** @export */ emscripten_glVertexAttrib4f: _emscripten_glVertexAttrib4f,
    /** @export */ emscripten_glVertexAttrib4fv: _emscripten_glVertexAttrib4fv,
    /** @export */ emscripten_glVertexAttribDivisor: _emscripten_glVertexAttribDivisor,
    /** @export */ emscripten_glVertexAttribI4i: _emscripten_glVertexAttribI4i,
    /** @export */ emscripten_glVertexAttribI4iv: _emscripten_glVertexAttribI4iv,
    /** @export */ emscripten_glVertexAttribI4ui: _emscripten_glVertexAttribI4ui,
    /** @export */ emscripten_glVertexAttribI4uiv: _emscripten_glVertexAttribI4uiv,
    /** @export */ emscripten_glVertexAttribIPointer: _emscripten_glVertexAttribIPointer,
    /** @export */ emscripten_glVertexAttribPointer: _emscripten_glVertexAttribPointer,
    /** @export */ emscripten_glViewport: _emscripten_glViewport,
    /** @export */ emscripten_glWaitSync: _emscripten_glWaitSync,
    /** @export */ emscripten_has_asyncify: _emscripten_has_asyncify,
    /** @export */ emscripten_num_logical_cores: _emscripten_num_logical_cores,
    /** @export */ emscripten_pc_get_function: _emscripten_pc_get_function,
    /** @export */ emscripten_resize_heap: _emscripten_resize_heap,
    /** @export */ emscripten_stack_snapshot: _emscripten_stack_snapshot,
    /** @export */ emscripten_stack_unwind_buffer: _emscripten_stack_unwind_buffer,
    /** @export */ emscripten_webgl_make_context_current: _emscripten_webgl_make_context_current,
    /** @export */ emscripten_webgpu_get_device: _emscripten_webgpu_get_device,
    /** @export */ emwgpuAdapterRequestDevice: _emwgpuAdapterRequestDevice,
    /** @export */ emwgpuBufferDestroy: _emwgpuBufferDestroy,
    /** @export */ emwgpuBufferGetConstMappedRange: _emwgpuBufferGetConstMappedRange,
    /** @export */ emwgpuBufferGetMappedRange: _emwgpuBufferGetMappedRange,
    /** @export */ emwgpuBufferMapAsync: _emwgpuBufferMapAsync,
    /** @export */ emwgpuBufferUnmap: _emwgpuBufferUnmap,
    /** @export */ emwgpuDelete: _emwgpuDelete,
    /** @export */ emwgpuDeviceCreateBuffer: _emwgpuDeviceCreateBuffer,
    /** @export */ emwgpuDeviceCreateComputePipelineAsync: _emwgpuDeviceCreateComputePipelineAsync,
    /** @export */ emwgpuDeviceCreateRenderPipelineAsync: _emwgpuDeviceCreateRenderPipelineAsync,
    /** @export */ emwgpuDeviceCreateShaderModule: _emwgpuDeviceCreateShaderModule,
    /** @export */ emwgpuDeviceDestroy: _emwgpuDeviceDestroy,
    /** @export */ emwgpuDevicePopErrorScope: _emwgpuDevicePopErrorScope,
    /** @export */ emwgpuInstanceRequestAdapter: _emwgpuInstanceRequestAdapter,
    /** @export */ emwgpuQueueOnSubmittedWorkDone: _emwgpuQueueOnSubmittedWorkDone,
    /** @export */ emwgpuSetLabel: _emwgpuSetLabel,
    /** @export */ emwgpuShaderModuleGetCompilationInfo: _emwgpuShaderModuleGetCompilationInfo,
    /** @export */ emwgpuWaitAny: _emwgpuWaitAny,
    /** @export */ environ_get: _environ_get,
    /** @export */ environ_sizes_get: _environ_sizes_get,
    /** @export */ exit: _exit,
    /** @export */ fd_close: _fd_close,
    /** @export */ fd_fdstat_get: _fd_fdstat_get,
    /** @export */ fd_pread: _fd_pread,
    /** @export */ fd_pwrite: _fd_pwrite,
    /** @export */ fd_read: _fd_read,
    /** @export */ fd_seek: _fd_seek,
    /** @export */ fd_sync: _fd_sync,
    /** @export */ fd_write: _fd_write,
    /** @export */ invoke_ii,
    /** @export */ invoke_iii,
    /** @export */ invoke_iiii,
    /** @export */ invoke_iiiii,
    /** @export */ invoke_iiiiiii,
    /** @export */ invoke_v,
    /** @export */ invoke_vi,
    /** @export */ invoke_vii,
    /** @export */ invoke_viii,
    /** @export */ invoke_viiii,
    /** @export */ manganese_fill_place,
    /** @export */ manganese_js_ask_permission,
    /** @export */ manganese_js_audio_start,
    /** @export */ manganese_js_audio_stop,
    /** @export */ manganese_js_callers,
    /** @export */ manganese_js_can_play,
    /** @export */ manganese_js_cancel,
    /** @export */ manganese_js_canvas_texture,
    /** @export */ manganese_js_choose_files,
    /** @export */ manganese_js_clipboard_ask,
    /** @export */ manganese_js_clipboard_write,
    /** @export */ manganese_js_close_notification,
    /** @export */ manganese_js_committed,
    /** @export */ manganese_js_console,
    /** @export */ manganese_js_consumed,
    /** @export */ manganese_js_context_menu,
    /** @export */ manganese_js_cookies_save,
    /** @export */ manganese_js_create_webgl,
    /** @export */ manganese_js_cursor,
    /** @export */ manganese_js_delete_webgl,
    /** @export */ manganese_js_devtools,
    /** @export */ manganese_js_dialog,
    /** @export */ manganese_js_download,
    /** @export */ manganese_js_drag_effect,
    /** @export */ manganese_js_drag_started,
    /** @export */ manganese_js_fetch,
    /** @export */ manganese_js_frame_drawn,
    /** @export */ manganese_js_fresh_stack,
    /** @export */ manganese_js_fs,
    /** @export */ manganese_js_fullscreen,
    /** @export */ manganese_js_gpu_behind,
    /** @export */ manganese_js_has_compositor_thread,
    /** @export */ manganese_js_has_gpu,
    /** @export */ manganese_js_has_threads,
    /** @export */ manganese_js_history,
    /** @export */ manganese_js_icon,
    /** @export */ manganese_js_idb,
    /** @export */ manganese_js_idle_threads,
    /** @export */ manganese_js_input_done,
    /** @export */ manganese_js_is_type_supported,
    /** @export */ manganese_js_keep_code,
    /** @export */ manganese_js_location,
    /** @export */ manganese_js_media_command,
    /** @export */ manganese_js_media_create,
    /** @export */ manganese_js_media_data,
    /** @export */ manganese_js_media_pixels,
    /** @export */ manganese_js_media_ranges,
    /** @export */ manganese_js_media_send,
    /** @export */ manganese_js_media_taken,
    /** @export */ manganese_js_media_time,
    /** @export */ manganese_js_media_upload,
    /** @export */ manganese_js_most_webgl,
    /** @export */ manganese_js_notify,
    /** @export */ manganese_js_out_of_memory,
    /** @export */ manganese_js_pdf,
    /** @export */ manganese_js_prepare_thread,
    /** @export */ manganese_js_running_threads,
    /** @export */ manganese_js_sent_upload,
    /** @export */ manganese_js_source,
    /** @export */ manganese_js_source_append,
    /** @export */ manganese_js_storage_load,
    /** @export */ manganese_js_storage_save,
    /** @export */ manganese_js_tab_message,
    /** @export */ manganese_js_tab_shown,
    /** @export */ manganese_js_title,
    /** @export */ manganese_js_wait_for_work,
    /** @export */ manganese_js_wake,
    /** @export */ manganese_js_want_font,
    /** @export */ manganese_js_webgl_extensions,
    /** @export */ manganese_js_webgl_lost,
    /** @export */ manganese_js_webgl_read_buffer,
    /** @export */ manganese_js_websocket_abort,
    /** @export */ manganese_js_websocket_close,
    /** @export */ manganese_js_websocket_connect,
    /** @export */ manganese_js_websocket_consumed,
    /** @export */ manganese_js_websocket_send,
    /** @export */ manganese_keep_missing,
    /** @export */ manganese_load_piece,
    /** @export */ manganese_look_at,
    /** @export */ manganese_own_missing,
    /** @export */ memory: wasmMemory,
    /** @export */ opus_encode_float: _opus_encode_float,
    /** @export */ opus_encoder_create: _opus_encoder_create,
    /** @export */ opus_encoder_ctl: _opus_encoder_ctl,
    /** @export */ opus_encoder_destroy: _opus_encoder_destroy,
    /** @export */ opus_multistream_decode_float: _opus_multistream_decode_float,
    /** @export */ opus_multistream_decoder_create: _opus_multistream_decoder_create,
    /** @export */ opus_multistream_decoder_ctl: _opus_multistream_decoder_ctl,
    /** @export */ opus_multistream_decoder_destroy: _opus_multistream_decoder_destroy,
    /** @export */ opus_repacketizer_cat: _opus_repacketizer_cat,
    /** @export */ opus_repacketizer_create: _opus_repacketizer_create,
    /** @export */ opus_repacketizer_destroy: _opus_repacketizer_destroy,
    /** @export */ opus_repacketizer_init: _opus_repacketizer_init,
    /** @export */ opus_repacketizer_out: _opus_repacketizer_out,
    /** @export */ opus_strerror: _opus_strerror,
    /** @export */ proc_exit: _proc_exit,
    /** @export */ random_get: _random_get,
    /** @export */ wgpuAdapterGetFeatures: _wgpuAdapterGetFeatures,
    /** @export */ wgpuAdapterGetInfo: _wgpuAdapterGetInfo,
    /** @export */ wgpuAdapterGetLimits: _wgpuAdapterGetLimits,
    /** @export */ wgpuAdapterHasFeature: _wgpuAdapterHasFeature,
    /** @export */ wgpuAdapterPropertiesMemoryHeapsFreeMembers: _wgpuAdapterPropertiesMemoryHeapsFreeMembers,
    /** @export */ wgpuBufferGetSize: _wgpuBufferGetSize,
    /** @export */ wgpuBufferGetUsage: _wgpuBufferGetUsage,
    /** @export */ wgpuCommandEncoderBeginComputePass: _wgpuCommandEncoderBeginComputePass,
    /** @export */ wgpuCommandEncoderBeginRenderPass: _wgpuCommandEncoderBeginRenderPass,
    /** @export */ wgpuCommandEncoderClearBuffer: _wgpuCommandEncoderClearBuffer,
    /** @export */ wgpuCommandEncoderCopyBufferToBuffer: _wgpuCommandEncoderCopyBufferToBuffer,
    /** @export */ wgpuCommandEncoderCopyBufferToTexture: _wgpuCommandEncoderCopyBufferToTexture,
    /** @export */ wgpuCommandEncoderCopyTextureToBuffer: _wgpuCommandEncoderCopyTextureToBuffer,
    /** @export */ wgpuCommandEncoderCopyTextureToTexture: _wgpuCommandEncoderCopyTextureToTexture,
    /** @export */ wgpuCommandEncoderFinish: _wgpuCommandEncoderFinish,
    /** @export */ wgpuCommandEncoderInjectValidationError: _wgpuCommandEncoderInjectValidationError,
    /** @export */ wgpuCommandEncoderInsertDebugMarker: _wgpuCommandEncoderInsertDebugMarker,
    /** @export */ wgpuCommandEncoderPopDebugGroup: _wgpuCommandEncoderPopDebugGroup,
    /** @export */ wgpuCommandEncoderPushDebugGroup: _wgpuCommandEncoderPushDebugGroup,
    /** @export */ wgpuCommandEncoderResolveQuerySet: _wgpuCommandEncoderResolveQuerySet,
    /** @export */ wgpuCommandEncoderWriteTimestamp: _wgpuCommandEncoderWriteTimestamp,
    /** @export */ wgpuComputePassEncoderDispatchWorkgroups: _wgpuComputePassEncoderDispatchWorkgroups,
    /** @export */ wgpuComputePassEncoderDispatchWorkgroupsIndirect: _wgpuComputePassEncoderDispatchWorkgroupsIndirect,
    /** @export */ wgpuComputePassEncoderEnd: _wgpuComputePassEncoderEnd,
    /** @export */ wgpuComputePassEncoderInsertDebugMarker: _wgpuComputePassEncoderInsertDebugMarker,
    /** @export */ wgpuComputePassEncoderPopDebugGroup: _wgpuComputePassEncoderPopDebugGroup,
    /** @export */ wgpuComputePassEncoderPushDebugGroup: _wgpuComputePassEncoderPushDebugGroup,
    /** @export */ wgpuComputePassEncoderSetBindGroup: _wgpuComputePassEncoderSetBindGroup,
    /** @export */ wgpuComputePassEncoderSetImmediates: _wgpuComputePassEncoderSetImmediates,
    /** @export */ wgpuComputePassEncoderSetPipeline: _wgpuComputePassEncoderSetPipeline,
    /** @export */ wgpuComputePassEncoderSetResourceTable: _wgpuComputePassEncoderSetResourceTable,
    /** @export */ wgpuComputePassEncoderWriteTimestamp: _wgpuComputePassEncoderWriteTimestamp,
    /** @export */ wgpuComputePipelineGetBindGroupLayout: _wgpuComputePipelineGetBindGroupLayout,
    /** @export */ wgpuDawnWireClientTextureRelease: _wgpuDawnWireClientTextureRelease,
    /** @export */ wgpuDeviceCreateBindGroup: _wgpuDeviceCreateBindGroup,
    /** @export */ wgpuDeviceCreateBindGroupLayout: _wgpuDeviceCreateBindGroupLayout,
    /** @export */ wgpuDeviceCreateCommandEncoder: _wgpuDeviceCreateCommandEncoder,
    /** @export */ wgpuDeviceCreateComputePipeline: _wgpuDeviceCreateComputePipeline,
    /** @export */ wgpuDeviceCreateErrorExternalTexture: _wgpuDeviceCreateErrorExternalTexture,
    /** @export */ wgpuDeviceCreateErrorShaderModule: _wgpuDeviceCreateErrorShaderModule,
    /** @export */ wgpuDeviceCreateErrorTexture: _wgpuDeviceCreateErrorTexture,
    /** @export */ wgpuDeviceCreateExternalTexture: _wgpuDeviceCreateExternalTexture,
    /** @export */ wgpuDeviceCreatePipelineLayout: _wgpuDeviceCreatePipelineLayout,
    /** @export */ wgpuDeviceCreateQuerySet: _wgpuDeviceCreateQuerySet,
    /** @export */ wgpuDeviceCreateRenderBundleEncoder: _wgpuDeviceCreateRenderBundleEncoder,
    /** @export */ wgpuDeviceCreateRenderPipeline: _wgpuDeviceCreateRenderPipeline,
    /** @export */ wgpuDeviceCreateResourceTable: _wgpuDeviceCreateResourceTable,
    /** @export */ wgpuDeviceCreateSampler: _wgpuDeviceCreateSampler,
    /** @export */ wgpuDeviceCreateTexture: _wgpuDeviceCreateTexture,
    /** @export */ wgpuDeviceGetAdapter: _wgpuDeviceGetAdapter,
    /** @export */ wgpuDeviceGetFeatures: _wgpuDeviceGetFeatures,
    /** @export */ wgpuDeviceGetLimits: _wgpuDeviceGetLimits,
    /** @export */ wgpuDeviceHasFeature: _wgpuDeviceHasFeature,
    /** @export */ wgpuDeviceInjectError: _wgpuDeviceInjectError,
    /** @export */ wgpuDevicePushErrorScope: _wgpuDevicePushErrorScope,
    /** @export */ wgpuDeviceSetLoggingCallback: _wgpuDeviceSetLoggingCallback,
    /** @export */ wgpuDeviceValidateTextureDescriptor: _wgpuDeviceValidateTextureDescriptor,
    /** @export */ wgpuExternalTextureExpire: _wgpuExternalTextureExpire,
    /** @export */ wgpuExternalTextureRefresh: _wgpuExternalTextureRefresh,
    /** @export */ wgpuQuerySetDestroy: _wgpuQuerySetDestroy,
    /** @export */ wgpuQuerySetGetCount: _wgpuQuerySetGetCount,
    /** @export */ wgpuQuerySetGetType: _wgpuQuerySetGetType,
    /** @export */ wgpuQueueCopyExternalTextureForBrowser: _wgpuQueueCopyExternalTextureForBrowser,
    /** @export */ wgpuQueueCopyTextureForBrowser: _wgpuQueueCopyTextureForBrowser,
    /** @export */ wgpuQueueSubmit: _wgpuQueueSubmit,
    /** @export */ wgpuQueueWriteBuffer: _wgpuQueueWriteBuffer,
    /** @export */ wgpuQueueWriteTexture: _wgpuQueueWriteTexture,
    /** @export */ wgpuRenderBundleEncoderDraw: _wgpuRenderBundleEncoderDraw,
    /** @export */ wgpuRenderBundleEncoderDrawIndexed: _wgpuRenderBundleEncoderDrawIndexed,
    /** @export */ wgpuRenderBundleEncoderDrawIndexedIndirect: _wgpuRenderBundleEncoderDrawIndexedIndirect,
    /** @export */ wgpuRenderBundleEncoderDrawIndirect: _wgpuRenderBundleEncoderDrawIndirect,
    /** @export */ wgpuRenderBundleEncoderFinish: _wgpuRenderBundleEncoderFinish,
    /** @export */ wgpuRenderBundleEncoderInsertDebugMarker: _wgpuRenderBundleEncoderInsertDebugMarker,
    /** @export */ wgpuRenderBundleEncoderPopDebugGroup: _wgpuRenderBundleEncoderPopDebugGroup,
    /** @export */ wgpuRenderBundleEncoderPushDebugGroup: _wgpuRenderBundleEncoderPushDebugGroup,
    /** @export */ wgpuRenderBundleEncoderSetBindGroup: _wgpuRenderBundleEncoderSetBindGroup,
    /** @export */ wgpuRenderBundleEncoderSetImmediates: _wgpuRenderBundleEncoderSetImmediates,
    /** @export */ wgpuRenderBundleEncoderSetIndexBuffer: _wgpuRenderBundleEncoderSetIndexBuffer,
    /** @export */ wgpuRenderBundleEncoderSetPipeline: _wgpuRenderBundleEncoderSetPipeline,
    /** @export */ wgpuRenderBundleEncoderSetVertexBuffer: _wgpuRenderBundleEncoderSetVertexBuffer,
    /** @export */ wgpuRenderPassEncoderBeginOcclusionQuery: _wgpuRenderPassEncoderBeginOcclusionQuery,
    /** @export */ wgpuRenderPassEncoderDraw: _wgpuRenderPassEncoderDraw,
    /** @export */ wgpuRenderPassEncoderDrawIndexed: _wgpuRenderPassEncoderDrawIndexed,
    /** @export */ wgpuRenderPassEncoderDrawIndexedIndirect: _wgpuRenderPassEncoderDrawIndexedIndirect,
    /** @export */ wgpuRenderPassEncoderDrawIndirect: _wgpuRenderPassEncoderDrawIndirect,
    /** @export */ wgpuRenderPassEncoderEnd: _wgpuRenderPassEncoderEnd,
    /** @export */ wgpuRenderPassEncoderEndOcclusionQuery: _wgpuRenderPassEncoderEndOcclusionQuery,
    /** @export */ wgpuRenderPassEncoderExecuteBundles: _wgpuRenderPassEncoderExecuteBundles,
    /** @export */ wgpuRenderPassEncoderInsertDebugMarker: _wgpuRenderPassEncoderInsertDebugMarker,
    /** @export */ wgpuRenderPassEncoderMultiDrawIndexedIndirect: _wgpuRenderPassEncoderMultiDrawIndexedIndirect,
    /** @export */ wgpuRenderPassEncoderMultiDrawIndirect: _wgpuRenderPassEncoderMultiDrawIndirect,
    /** @export */ wgpuRenderPassEncoderPopDebugGroup: _wgpuRenderPassEncoderPopDebugGroup,
    /** @export */ wgpuRenderPassEncoderPushDebugGroup: _wgpuRenderPassEncoderPushDebugGroup,
    /** @export */ wgpuRenderPassEncoderSetBindGroup: _wgpuRenderPassEncoderSetBindGroup,
    /** @export */ wgpuRenderPassEncoderSetBlendConstant: _wgpuRenderPassEncoderSetBlendConstant,
    /** @export */ wgpuRenderPassEncoderSetImmediates: _wgpuRenderPassEncoderSetImmediates,
    /** @export */ wgpuRenderPassEncoderSetIndexBuffer: _wgpuRenderPassEncoderSetIndexBuffer,
    /** @export */ wgpuRenderPassEncoderSetPipeline: _wgpuRenderPassEncoderSetPipeline,
    /** @export */ wgpuRenderPassEncoderSetResourceTable: _wgpuRenderPassEncoderSetResourceTable,
    /** @export */ wgpuRenderPassEncoderSetScissorRect: _wgpuRenderPassEncoderSetScissorRect,
    /** @export */ wgpuRenderPassEncoderSetStencilReference: _wgpuRenderPassEncoderSetStencilReference,
    /** @export */ wgpuRenderPassEncoderSetVertexBuffer: _wgpuRenderPassEncoderSetVertexBuffer,
    /** @export */ wgpuRenderPassEncoderSetViewport: _wgpuRenderPassEncoderSetViewport,
    /** @export */ wgpuRenderPassEncoderWriteTimestamp: _wgpuRenderPassEncoderWriteTimestamp,
    /** @export */ wgpuRenderPipelineGetBindGroupLayout: _wgpuRenderPipelineGetBindGroupLayout,
    /** @export */ wgpuResourceTableDestroy: _wgpuResourceTableDestroy,
    /** @export */ wgpuResourceTableGetSize: _wgpuResourceTableGetSize,
    /** @export */ wgpuResourceTableInsert: _wgpuResourceTableInsert,
    /** @export */ wgpuResourceTableRelease: _wgpuResourceTableRelease,
    /** @export */ wgpuResourceTableRemove: _wgpuResourceTableRemove,
    /** @export */ wgpuResourceTableSetLabel: _wgpuResourceTableSetLabel,
    /** @export */ wgpuResourceTableUpdate: _wgpuResourceTableUpdate,
    /** @export */ wgpuTextureCreateErrorView: _wgpuTextureCreateErrorView,
    /** @export */ wgpuTextureCreateView: _wgpuTextureCreateView,
    /** @export */ wgpuTextureDestroy: _wgpuTextureDestroy,
    /** @export */ wgpuTextureGetDepthOrArrayLayers: _wgpuTextureGetDepthOrArrayLayers,
    /** @export */ wgpuTextureGetDimension: _wgpuTextureGetDimension,
    /** @export */ wgpuTextureGetFormat: _wgpuTextureGetFormat,
    /** @export */ wgpuTextureGetHeight: _wgpuTextureGetHeight,
    /** @export */ wgpuTextureGetMipLevelCount: _wgpuTextureGetMipLevelCount,
    /** @export */ wgpuTextureGetSampleCount: _wgpuTextureGetSampleCount,
    /** @export */ wgpuTextureGetTextureBindingViewDimension: _wgpuTextureGetTextureBindingViewDimension,
    /** @export */ wgpuTextureGetUsage: _wgpuTextureGetUsage,
    /** @export */ wgpuTextureGetWidth: _wgpuTextureGetWidth
  };
}

function invoke_ii(index, a1) {
  var sp = stackSave();
  try {
    return getWasmTableEntry(index)(a1);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_iii(index, a1, a2) {
  var sp = stackSave();
  try {
    return getWasmTableEntry(index)(a1, a2);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_vi(index, a1) {
  var sp = stackSave();
  try {
    getWasmTableEntry(index)(a1);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_viii(index, a1, a2, a3) {
  var sp = stackSave();
  try {
    getWasmTableEntry(index)(a1, a2, a3);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_iiii(index, a1, a2, a3) {
  var sp = stackSave();
  try {
    return getWasmTableEntry(index)(a1, a2, a3);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_vii(index, a1, a2) {
  var sp = stackSave();
  try {
    getWasmTableEntry(index)(a1, a2);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_viiii(index, a1, a2, a3, a4) {
  var sp = stackSave();
  try {
    getWasmTableEntry(index)(a1, a2, a3, a4);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_iiiii(index, a1, a2, a3, a4) {
  var sp = stackSave();
  try {
    return getWasmTableEntry(index)(a1, a2, a3, a4);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_v(index) {
  var sp = stackSave();
  try {
    getWasmTableEntry(index)();
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

function invoke_iiiiiii(index, a1, a2, a3, a4, a5, a6) {
  var sp = stackSave();
  try {
    return getWasmTableEntry(index)(a1, a2, a3, a4, a5, a6);
  } catch (e) {
    stackRestore(sp);
    if (!(e instanceof EmscriptenEH)) throw e;
    _setThrew(1, 0);
  }
}

// include: postamble.js
// === Auto-generated postamble setup entry stuff ===
// include: runtime_pthread.js
// Pthread Web Worker handling code.
// This code runs only on pthread web workers and handles pthread setup
// and communication with the main thread via postMessage.
var startWorker;

if (ENVIRONMENT_IS_PTHREAD) {
  // Thread-local guard variable for one-time init of the JS state
  var initializedJS = false;
  // Turn unhandled rejected promises into errors so that the main thread will be
  // notified about them.
  self.onunhandledrejection = e => {
    throw e.reason || e;
  };
  function handleMessage(e) {
    try {
      var msgData = e.data;
      //dbg('msgData: ' + Object.keys(msgData));
      var cmd = msgData.cmd;
      if (cmd == CMD_LOAD) {
        // Preload command that is called once per worker to parse and load the Emscripten code.
        // Until we initialize the runtime, queue up any further incoming messages.
        let messageQueue = [];
        self.onmessage = e => messageQueue.push(e);
        // And add a callback for when the runtime is initialized.
        startWorker = () => {
          // Notify the main thread that this thread has loaded.
          postMessage({
            cmd: CMD_LOADED
          });
          // Process any messages that were queued before the thread was ready.
          for (let msg of messageQueue) {
            handleMessage(msg);
          }
          // Restore the real message handler.
          self.onmessage = handleMessage;
        };
        // Use `const` here to ensure that the variable is scoped only to
        // that iteration, allowing safe reference from a closure.
        for (const handler of msgData.handlers) {
          // If the main module has a handler for a certain event, but no
          // handler exists on the pthread worker, then proxy that handler
          // back to the main thread.
          if (!Module[handler] || Module[handler].proxy) {
            Module[handler] = (...args) => {
              postMessage({
                cmd: CMD_CALL_HANDLER,
                handler,
                args
              });
            };
            // Rebind the out / err handlers if needed
            if (handler == "print") out = Module[handler];
            if (handler == "printErr") err = Module[handler];
          }
        }
        wasmMemory = msgData.wasmMemory;
        updateMemoryViews();
        wasmModule = msgData.wasmModule;
        createWasm();
        run();
        startWorker();
      } else if (cmd == CMD_RUN) {
        // Call inside JS module to set up the stack frame for this pthread in JS module scope.
        // This needs to be the first thing that we do, as we cannot call to any C/C++ functions
        // until the thread stack is initialized.
        establishStackSpace(msgData.pthread_ptr);
        // Pass the thread address to wasm to store it for fast access.
        __emscripten_thread_init(msgData.pthread_ptr, /*is_main=*/ 0, /*is_runtime=*/ 0, /*can_block=*/ 1, 0, 0);
        PThread.threadInitTLS();
        // Await mailbox notifications with `Atomics.waitAsync` so we can start
        // using the fast `Atomics.notify` notification path.
        __emscripten_thread_mailbox_await(msgData.pthread_ptr);
        if (!initializedJS) {
          initializedJS = true;
        }
        try {
          invokeEntryPoint(msgData.start_routine, msgData.arg);
        } catch (ex) {
          if (ex != "unwind") {
            // The pthread "crashed".  Do not call `_emscripten_thread_exit` (which
            // would make this thread joinable).  Instead, re-throw the exception
            // and let the top level handler propagate it back to the main thread.
            throw ex;
          }
        }
      } else if (cmd == CMD_CHECK_MAILBOX) {
        if (initializedJS) {
          checkMailbox();
        }
      } else if (cmd) {
        // The received message looks like something that should be handled by this message
        // handler, (since there is a cmd field present), but is not one of the
        // recognized commands:
        err(`worker: received unknown command ${cmd}`);
        err(msgData);
      }
    } catch (ex) {
      if (runtimeInitialized) __emscripten_thread_crashed();
      throw ex;
    }
  }
  self.onmessage = handleMessage;
}

// ENVIRONMENT_IS_PTHREAD
// end include: runtime_pthread.js
async function run() {
  if ((ENVIRONMENT_IS_PTHREAD)) {
    initRuntime();
    return;
  }
  preRun();
  if (runDependencies) {
    await resolveRunDependencies();
  }
  if (ABORT) return;
  initRuntime();
  postRun();
}

var wasmExports;

if ((!(ENVIRONMENT_IS_PTHREAD))) {
  // Call createWasm on startup if we are the main thread.
  // Worker threads call this once they receive the module via postMessage
  // In modularize mode the generated code is within a factory function so we
  // can use await here (since it's not top-level-await).
  wasmExports = await createWasm();
  await run();
}

// end include: postamble.js
// include: ../../third_party/blink/renderer/manganese/threads.js
// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.
// Linked into the engine's module, whose names are used here. A thread of the
// engine's has as little stack as the main one, so its entry is called in a way
// that can be suspended as well, and recursion goes on from an empty stack. See
// v8/include/manganese-stack.h, and shell/calls.js for the main thread.
if (!ENVIRONMENT_IS_PTHREAD) {
  // For the host: resolves to the Worker of a thread, which the next one that is
  // started will be, if nothing else starts one.
  Module["prepareThread"] = async () => {
    const worker = PThread.allocateUnusedWorker();
    await PThread.loadWasmModuleToWorker(worker);
    return worker;
  };
}

if (ENVIRONMENT_IS_PTHREAD && typeof WebAssembly.Suspending === "function" && typeof WebAssembly.promising === "function") {
  // For the compositor's thread: see compositor_thread.cc. What it waits for may
  // come from the browser too, which then calls the engine in the meantime.
  let turn;
  // That thread is suspended while the browser calls back, after which it would
  // count as ended, and its stack be freed.
  let keepAlive = false;
  // Before the module's imports are gathered.
  manganese_js_wait_for_work = new WebAssembly.Suspending(async (word, ms, yielding) => {
    if (yielding) {
      turn ??= new MessageChannel;
      await new Promise(resolve => {
        turn.port1.onmessage = resolve;
        turn.port2.postMessage(0);
      });
    }
    if (ms <= 0) return;
    await Atomics.waitAsync(new Int32Array(wasmMemory.buffer), word >>> 2, 0, ms).value;
  });
  // The host's own messages have no `cmd`. The first brings what that thread
  // needs from it.
  addEventListener("message", async ({data}) => {
    if (!data.compositor) return;
    keepAlive = true;
    const {serve} = await (import(data.compositor));
    await serve(data, Module, () => (({
      frame: _manganese_video_frame,
      ready: _manganese_gpu_ready,
      timing: on => UTF8ToString(_manganese_timing(on)),
      times: () => new Float64Array(wasmMemory.buffer, _manganese_timing_times() >>> 0, 12).slice(),
      touches: () => [ ...new Int32Array(wasmMemory.buffer, _manganese_touches() >>> 0, 2) ],
      scrolled: () => _manganese_scrolled(),
      input: _manganese_compositor_input,
      malloc: _malloc,
      free: _free,
      get buffer() {
        return wasmMemory.buffer;
      }
    })));
  });
  let runOnStack;
  manganese_js_fresh_stack = new WebAssembly.Suspending(async (run, data) => {
    await undefined;
    // The stack is empty from here.
    runOnStack ??= WebAssembly.promising(_manganese_run_on_stack);
    await runOnStack(run, data);
  });
  invokeEntryPoint = (entry, argument) => {
    runtimeKeepaliveCounter = keepAlive ? 1 : 0;
    noExitRuntime = 0;
    _manganese_start_stack_limit();
    _manganese_look();
    // So that it is found. See pieces.js.
    WebAssembly.promising(getWasmTableEntry(entry))(argument).then(result => __emscripten_thread_exit(result));
  };
}

// Each thread that has ended is kept for the next one, with all its memory.
// A few are enough.
if (!ENVIRONMENT_IS_PTHREAD) {
  const keep = PThread.returnWorkerToPool;
  PThread.returnWorkerToPool = worker => {
    keep(worker);
    if (PThread.unusedWorkers.length > 2) {
      // The one that has just come, as others can be promised (workers.cc).
      terminateWorker(PThread.unusedWorkers.pop());
    }
  };
}

// The engine's memory never shrinks, so what made it grow is worth knowing. Says
// how far and for what, by the numbers of the functions: a build of the same
// version has their names. Any thread may be the one. For the memory report.
{
  // Not emscripten_resize_heap, which the engine has been given by now.
  const grow = growMemory;
  growMemory = size => {
    const before = wasmMemory.buffer.byteLength;
    const grown = grow(size);
    // In a piece (pieces.js) they have names, by their number before it was split.
    const functions = [ ...(new Error).stack.matchAll(/\b(f\d+)\b.*|wasm-function\[(\d+)\]/g) ].map(match => match[1] ?? match[2]);
    const all = functions.filter((one, i) => one !== functions[i - 1]);
    err(`Memory grew from ${before >> 20} to ${wasmMemory.buffer.byteLength >> 20} MB: ${all.slice(0, 24).join(" ")}`);
    return grown;
  };
}

// end include: ../../third_party/blink/renderer/manganese/threads.js
// include: ../../third_party/blink/renderer/manganese/pieces.js
// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.
// Linked into the engine's module. The engine is published without the functions
// that hardly ever run, as a browser keeps several times a function's size for
// each. They are in pieces, compressed, in the engine's memory, which every
// thread sees; a thread makes an instance of one when it first needs it. See
// tools/split/split.cc.
// In memory: how many there are, then for each where it ends, from the last of
// these numbers on, and its size once inflated; then the pieces.
// The DEFLATE format, RFC 1951: it has to be done when this returns, which
// what browsers have for it cannot.
function makeInflate() {
  const tableFor = lengths => {
    const counts = new Uint16Array(16);
    for (const length of lengths) ++counts[length];
    counts[0] = 0;
    const first = new Uint16Array(17);
    for (let i = 1; i < 16; ++i) first[i + 1] = first[i] + counts[i];
    const symbols = new Uint16Array(lengths.length);
    lengths.forEach((length, symbol) => {
      if (length) symbols[first[length]++] = symbol;
    });
    // By the next nine bits: a symbol, and how many bits it took. Longer ones are
    // looked for bit by bit.
    const quick = new Uint16Array(512);
    let code = 0, index = 0;
    for (let length = 1; length <= 9; ++length) {
      for (let i = 0; i < counts[length]; ++i, ++code, ++index) {
        let reversed = 0;
        for (let bit = 0; bit < length; ++bit) {
          reversed |= (code >> bit & 1) << (length - 1 - bit);
        }
        for (;reversed < 512; reversed += 1 << length) {
          quick[reversed] = symbols[index] << 4 | length;
        }
      }
      code <<= 1;
    }
    return {
      counts,
      symbols,
      quick
    };
  };
  const LENGTHS = [ 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258 ];
  const LENGTH_BITS = [ 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0 ];
  const DISTANCES = [ 1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577 ];
  const ORDER = [ 16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15 ];
  let fixed;
  return (from, size) => {
    const to = new Uint8Array(size);
    let at = 0, held = 0, count = 0, out = 0;
    const bits = n => {
      while (count < n) {
        held |= from[at++] << count;
        count += 8;
      }
      const value = held & (1 << n) - 1;
      held >>>= n;
      count -= n;
      return value;
    };
    const symbol = ({counts, symbols, quick}) => {
      while (count < 15 && at < from.length) {
        held |= from[at++] << count;
        count += 8;
      }
      const found = quick[held & 511];
      if (found) {
        held >>>= found & 15;
        count -= found & 15;
        return found >> 4;
      }
      for (let length = 1, code = 0, first = 0, index = 0; length < 16; ++length) {
        code |= held >> (length - 1) & 1;
        if (code - first < counts[length]) {
          held >>>= length;
          count -= length;
          return symbols[index + code - first];
        }
        index += counts[length];
        first = first + counts[length] << 1;
        code <<= 1;
      }
      throw new Error("a broken piece of the engine");
    };
    for (let last = 0; !last; ) {
      last = bits(1);
      const kind = bits(2);
      let literals, distances;
      if (kind === 0) {
        at -= count >> 3;
        held = count = 0;
        const length = from[at] | from[at + 1] << 8;
        to.set(from.subarray(at + 4, at + 4 + length), out);
        at += 4 + length;
        out += length;
        continue;
      } else if (kind === 1) {
        fixed ??= [ tableFor(Uint8Array.from({
          length: 288
        }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)), tableFor(new Uint8Array(30).fill(5)) ];
        [literals, distances] = fixed;
      } else {
        const literal_count = bits(5) + 257;
        const distance_count = bits(5) + 1;
        const lengths = new Uint8Array(19);
        for (let n = bits(4) + 4, i = 0; i < n; ++i) lengths[ORDER[i]] = bits(3);
        const table = tableFor(lengths);
        const all = new Uint8Array(literal_count + distance_count);
        for (let i = 0; i < all.length; ) {
          const next = symbol(table);
          if (next < 16) {
            all[i++] = next;
          } else {
            const value = next === 16 ? all[i - 1] : 0;
            const times = next === 16 ? 3 + bits(2) : next === 17 ? 3 + bits(3) : 11 + bits(7);
            all.fill(value, i, i += times);
          }
        }
        literals = tableFor(all.subarray(0, literal_count));
        distances = tableFor(all.subarray(literal_count));
      }
      for (;;) {
        const next = symbol(literals);
        if (next < 256) {
          to[out++] = next;
        } else if (next === 256) {
          break;
        } else {
          const length = LENGTHS[next - 257] + bits(LENGTH_BITS[next - 257]);
          const far = symbol(distances);
          const distance = DISTANCES[far] + bits(far < 4 ? 0 : (far >> 1) - 1);
          for (let i = 0; i < length; ++i, ++out) to[out] = to[out - distance];
        }
      }
    }
    return to;
  };
}

// What follows is used while the engine starts, before this is reached: so there
// are only functions here, and variables that are set when they are first used.
var inflate, madePieces, ownMissing;

// This thread's own list of what its table lacks (pieces.cc). From here on the
// host's calls by way of the table look there too.
function lookForFunctions(own) {
  ownMissing = own;
  const get = getWasmTableEntry;
  getWasmTableEntry = pointer => {
    if (new Uint8Array(wasmMemory.buffer)[(ownMissing >>> 0) + pointer]) {
      _manganese_find_function(pointer);
    }
    return get(pointer);
  };
}

function loadPiece(number) {
  madePieces ??= new Set;
  if (madePieces.has(number)) return;
  // Called by way of an old pointer.
  const start = performance.now();
  const {buffer} = wasmMemory;
  const address = new Uint32Array(buffer, _manganese_pieces(0) >>> 0, 1)[0];
  const count = new Uint32Array(buffer, address, 1)[0];
  const numbers = new Uint32Array(buffer, address + 4, count * 2);
  const data = address + 4 + count * 8;
  const from = number ? numbers[number * 2 - 2] : 0;
  inflate ??= makeInflate();
  const bytes = inflate(new Uint8Array(buffer, data + from, numbers[number * 2] - from), numbers[number * 2 + 1]);
  // As in shell/unshare.js. The memory is the first thing imported, as "e" "m",
  // and its flags come right after.
  // Where memory cannot be shared there may be no such type.
  if (buffer instanceof ArrayBuffer) {
    let at = 8;
    while (bytes[at] !== 2) {
      let size = 0, shift = 0;
      do {
        size |= (bytes[++at] & 127) << shift;
        shift += 7;
      } while (bytes[at] & 128);
      at += size + 1;
    }
    while (bytes[at] !== 101 || bytes[at + 2] !== 109) ++at;
    bytes[at + 4] &= ~2;
  }
  new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    e: {
      m: wasmMemory,
      t: wasmTable,
      l: _manganese_look()
    }
  });
  madePieces.add(number);
  Module["onPiece"]?.(number, performance.now() - start, bytes.length);
}


  return Module;
}

// Export using a UMD style export, or ES6 exports if selected
export default Module;

// Create code for detecting if we are running in a pthread.
// Normally this detection is done when the module is itself run but
// when running in MODULARIZE mode we need use this to know if we should
// run the module constructor on startup (true only for pthreads).
var isPthread = globalThis.name == 'em-pthread';
// In order to support both web and node we also need to detect node here.
var isNode = globalThis.process?.versions?.node && globalThis.process?.type != 'renderer';
if (isNode) isPthread = (await import('node:worker_threads')).workerData === 'em-pthread'

isPthread && Module();

