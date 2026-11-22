# Trace Quiz Core

A UI-independent core that executes Python in a browser module worker, records what actually happened, and produces deterministic multiple-choice questions. The same Python recorder and JavaScript question generator power the browser and Node CLI. There is no AI service, model call, application backend, or automatic package installer in the execution path.

The HTML page is a developer smoke test, not a product UI.

## Install and run

All project dependencies are installed through npm. No pip, browser installer, or CDN setup is required. The CPython comparison tests use the existing `python3` executable.

```sh
npm ci
npm test
npm run test:cli
npm run test:browser
npm run serve
```

Open `http://127.0.0.1:4173`. The server only serves static files; it does not receive or execute learner code. Chromium for the automated test is bundled in the npm development dependency `@sparticuz/chromium`; do not run `playwright install`.

```sh
node cli.mjs quiz fixtures/running_sum.py --json --entry running_sum --args '[5]'
node cli.mjs quiz your-script.py --json
```

The first command returns five questions, answers, source lines, evidence, replay ranges, and the execution record as one JSON object. A file without `--entry` executes its top-level code. `--entry` executes the file and then calls the named function with positional JSON-array arguments. Top-level side effects therefore run once before the entry call.

Optional CLI flags: `--seed 197`, `--index-url <asset-directory>`, `--max-steps 100000`, `--timeout-ms 3000`, and `--hard-timeout-ms 8000`. Exit codes are 0 for a completed execution, 2 for a Python error or truncated record, and 1 for invalid CLI input, initialization failure, or worker termination. JSON errors remain machine-readable on stdout.

## Components and integration

| File | Responsibility |
| --- | --- |
| `recorder.py` | `sys.settrace`, snapshots, call identity, limits, short English error messages |
| `quiz.mjs` | Pure ES module: `generateQuiz(record, {seed, count})` and `gradeQuiz(quiz, answers, record)` |
| `runtime.mjs` | Shared Pyodide initialization and JSON bridge |
| `worker.mjs` | Browser module-worker `init` / `run` protocol |
| `client.mjs` | Promise API, stop/restart, startup timeout, main-thread execution deadline |
| `node-runner.mjs`, `cli.mjs` | Same recorder and generator in a terminable Node worker thread |
| `index.html`, `demo.mjs`, `server.mjs` | Minimal local smoke page and static server |
| `fixtures/`, `tests/` | 18 example functions, edge cases, independent CPython answer oracle, CLI and browser tests |

```js
import { QuizWorkerClient } from './client.mjs';
import { gradeQuiz } from './quiz.mjs';

const client = new QuizWorkerClient({
  // Optional. Default: ./node_modules/pyodide/ relative to runtime.mjs.
  indexURL: new URL('/assets/pyodide/', location.origin).href,
  hardTimeoutMs: 8000,
});
const { record, quiz } = await client.run({
  source: 'def f(n):\n    total = 0\n    for i in range(n):\n        total += i\n    return total',
  entry: 'f',
  args: [5],
  limits: { maxSteps: 100000, timeoutMs: 3000 },
}, { seed: 197 });

// Choices are zero-based option indices. Missing answers are marked incorrect.
const grade = gradeQuiz(quiz, { q1: 0 }, record);
// Incorrect results contain replaySteps as well as evidence and an inclusive range.
client.stop();                 // Rejects a pending run and discards the old worker.
await client.restart();        // Creates and initializes a fresh Pyodide instance.
client.stop();
```

For deployment, copy the matching `pyodide.mjs`, `pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip`, and `pyodide-lock.json` from the pinned npm package to the configured directory. Keep all runtime files on the same version. The smoke server's CSP permits same-origin assets. An external asset origin would require corresponding hosting CSP/CORS configuration; that deployment is unverified. The test verifies an explicit same-origin `indexURL`. The page also accepts `?indexURL=<directory-URL>`.

The raw worker accepts `{type:'init', indexURL}` and responds with `{type:'ready', pythonVersion}`. Then send `{type:'run', id, payload:{source, entry, args, limits}, seed}`. The reply is `{type:'result', id, record, quiz}` or `{type:'error', id, message}`. Only one run is accepted at a time through the client. No backend is needed.

## Record semantics

`schemaVersion` is 1. Step indices are zero-based; source line numbers are Python's one-based numbers, with line 0 possible on a module call event. Only frames compiled from the submitted source filename are recorded; imported library internals are excluded.

Each step contains `step`, `line`, `event` (`call`, `line`, `return`, or `exception`), `locals`, `callId`, `function`, `functionId`, `invocation`, `depth`, and `parentCallId`. `functionId` includes the qualified name and definition line; `invocation` counts that function's calls. This distinguishes recursion and repeated calls.

A `line` snapshot is **before** that line executes. A `return` step separately stores `returnValue` and `returnKind`; exceptional unwinding is not treated as a normal returned value. Exception steps include the exception type and a bounded message, including handled exceptions. Thus a propagated exception may appear in more than one frame.

Snapshots contain `{type, repr, truncated}` with copied strings, not references to live objects. Later list/dictionary mutations do not change old records. Defaults: 180 Unicode characters per representation, 32 container entries, nesting depth 4, 256 visited value nodes, and 64 locals per step. Custom objects use type markers without invoking their `__repr__`; sets use a size marker to avoid hash-order differences. Truncated or opaque values are excluded from value questions. Output is limited to 8,192 characters each for stdout and stderr.

The step cap is clamped to 100,000. The default cooperative time limit is 3,000 ms and the default recorded call-depth limit is 128. Limits are checked at trace callbacks; a slow native call, garbage collection, or serialization can exceed the configured time. The browser's main thread and CLI's parent thread separately enforce an 8,000 ms execution deadline. Initialization has a separate 60,000 ms deadline. A hard worker termination loses that run's in-flight trace; cooperative cutoffs return the recorded prefix, `status:'truncated'`, a reason, and the last recorded step.

## Questions, answers, and replay

Implemented types are line-event count, function-call-event count, exception-event count, returned value, local value before a line, list contents, and value after a completed loop iteration returns to the header. Loop iteration counts are cumulative within that function call. Break/return exits and same-line loop bodies are excluded from loop-end questions. There is no dedicated branch-choice question generator; branch/loop example programs still produce other supported question types.

Value distractors come from actual nearby observations of the same variable or function with the same type. Count distractors use `n-1`, `n+1`, and `n+2`. When three distinct distractors cannot be supported, that candidate is omitted. Questions are selected with a seeded PRNG, prefer different types, and never pad the result with duplicates. An identical record and seed produce an identical quiz. Arbitrary Python involving randomness, clocks, or environment differences is not made deterministic by the quiz seed.

Every question provides `answer`, four distinct `options`, `correctIndex`, a machine-readable `target`, `evidence.steps`, `evidence.lines`, and inclusive `replay.start` / `replay.end`. Count evidence contains all counted events. Its short replay range surrounds the final evidence event, rather than pretending that one window proves the whole count. Value questions anchor their range at the observed state. Counts on a truncated trace explicitly concern the recorded run; `partialTrace` flags the incomplete execution.

Five questions are returned when there are enough supported facts. Otherwise the API returns the available questions plus an English `reason`. In the recorded tests, a one-line assignment produced 1 question, a three-line program without loops produced 3, and a syntax error produced 0 with a reason. `gradeQuiz` returns correct/total counts and the relevant saved replay steps for each incorrect answer. Replay is inspection of recorded state, not re-execution of Python side effects.

## Measured verification

These results come from the commands and saved stdout/JSON in `results/`, on 2026-11-22. They are observations from this environment, not cross-platform performance promises. No competition page, Devpost page, web search, or external application was consulted.

`npm view pyodide dist-tags version --json` reported `latest: 314.0.8`; that exact version is pinned in `package.json` and `package-lock.json`. The registry response is saved in `results/npm-version.json`. Tested versions: Node v26.13.0, npm 11.20.0, Pyodide Python 3.14.2, host CPython 3.14.4, Playwright 1.65.1, and Chromium 153.0.8010.0. Dependency output is in `results/dependencies.log`.

| Command / check | Observed output | Result |
| --- | --- | --- |
| `npm ci` | Added 24 packages; audited 25; npm reported 0 vulnerabilities | Passed; output saved in `results/install.stdout.log` |
| `npm test` — 18 example functions | 18/18 complete records matched, excluding only elapsed duration; each produced 5 questions | Passed |
| `npm test` — all comparable cases | 32/32 matched; the time-cutoff case compares an equal-length trace prefix | Passed |
| `npm test` — independent answer oracle | 121/121 generated answers matched CPython; 815 assertions also checked determinism, choices, observed distractors, grading, and replay | Passed |
| `npm run test:cli` | 7/7 CLI scenarios passed; all 14 generated answers independently matched CPython | Passed |
| `npm run test:browser` | 5 questions rendered; 5/5 browser answers independently matched CPython; correct grading 5/5, one wrong 4/5, 7 saved replay steps | Passed |
| `npm run test:browser` — configurable URL | Explicit same-origin `indexURL` produced 5 questions | Passed |
| `npm run test:browser` — observed network | 53 requests, 0 external requests, 0 non-GET requests, 0 request bodies, 0 page errors | Passed for tested runs |

The 18 fixtures cover for-loops, nested loops, while, break/continue, factorial and Fibonacci recursion, aliased list mutation, dictionaries, strings, handled and unhandled exceptions, list and dictionary comprehensions, branches, closures, tuple unpacking, loop-else, and a standard-library import. Per-fixture step counts and matches are in `results/core.json`.

The independent oracle is `tests/cpython_oracle.py`. The test harness invokes `python3 -S tests/cpython_oracle.py` with JSON on stdin. It runs the exact same recorder, but independently counts events and reads/validates answer states in Python; it does not import or call the JS generator. Loop-end targets are independently checked by partitioning the CPython events at loop-header visits. For the wall-clock cutoff case, CPython uses the observed Pyodide step count as its cap, since two interpreters cannot be expected to produce the same number of events in a fixed number of milliseconds. That prefix's generated question is also checked, rather than omitted from the answer denominator.

| `npm test` edge case | Observed output / number | Result |
| --- | --- | --- |
| `while True: pass`, request 200,000 steps | Stopped at exactly 100,000; `Execution stopped: step limit reached.` | Passed |
| Same loop, 1,000-step limit | Stopped at exactly 1,000 | Passed |
| Same loop, 10 ms time limit | 909 steps; 66.695 ms measured recorder duration; `Execution stopped: time limit reached.` | Passed; deadline is cooperative, not exact |
| Deep recursion, depth limit 32 | 67 events; `Execution stopped: call depth limit reached.` | Passed |
| `input()` | `Interactive input is not supported.` | Passed |
| `import requests` | `Library unavailable: requests.` | Passed |
| Invalid syntax | `Syntax error on line 1.` | Passed |
| Unhandled exception in `finally_exception` | `Execution failed: ValueError: bad` | Passed |
| Mutable, cyclic, and large values | Historical list states retained; repr bounds and cycle markers checked | Passed |
| Large stdout | Exactly 8,192 stored characters and a truncation flag | Passed |

The 100,000-step test produced a 24,189,232-byte serialized record, took 1,846.686 ms including the Pyodide/JSON boundary, and spent 51.016 ms generating its quiz. These are measurements of this simple loop, not memory-usage measurements or worst-case bounds.

`npm run test:browser` opens a fresh headless Chromium context for the cold measurement. It then reloads the page in the same context for the cache-enabled measurement, creating a new worker and interpreter. Each timing below is one observation. The cache-enabled reload still made 2 server requests, including 1 WASM asset request; it was not a fully offline or entirely cache-served run.

| Browser timing | Seconds |
| --- | ---: |
| Cold navigation to 5 displayed questions | 2.320 |
| Cold run invocation to 5 questions | 2.220 |
| Cache-enabled navigation to 5 displayed questions | 2.248 |
| Cache-enabled run invocation to 5 questions | 2.167 |
| Stop a worker blocked in `time.sleep(60)`, restart to ready | 1.883 |
| Same stop/restart, through 5 questions from the recovered worker | 1.891 |
| Automatic termination with a 150 ms parent deadline | 0.150 |

The automatic-deadline test then successfully produced 5 questions in a fresh worker. Raw precision, request logs, and a smoke-page screenshot are in `results/browser.json`, `results/browser-requests.json`, and `results/smoke.png`. CLI cases and their exact commands, exit codes, messages, and durations are in `results/cli.json`; the direct entry-command JSON is `results/cli-entry.json`.

Two development failures are retained: `results/core.first-run.log` shows that host CPython had `requests` installed while Pyodide did not (29/30 initial comparable cases). The final CPython test uses `-S` to exclude installed site packages and match the intended baseline. `results/core.distractor-refinement.log` records a temporary insufficient-question failure after fabricated value distractors were removed; trace-derived count questions fixed that case. Both final suites pass. These failed attempts are not represented as successful measurements.

## Privacy and remaining limitations

The application sends learner code only through local worker messages and the local Python bridge. It does not put code into HTTP requests, telemetry, or AI prompts. Static runtime assets are fetched during initialization. The browser worker disables common networking globals after initialization, and the smoke server serves a restrictive same-origin CSP. The request log verifies the tested data path.

This is **not a security sandbox for hostile Python**. Python/JS interop, reflection, user changes to tracing, dynamic imports, and runtime internals have not been security-audited. Blocking common globals is defense in depth, not a proof against intentional exfiltration. The Node CLI also must not be exposed as an untrusted-code execution service. Imported module state can persist across runs in one worker; restart the worker when isolation between runs matters.

Safari and Firefox are **unverified**. Mobile browsers, a remotely hosted asset directory, and offline deployment are also unverified. The headless Chromium test uses `--no-sandbox` for this container environment; it does not establish production browser isolation guarantees.

Large traces are expensive: even the simple 100,000-event test serialized to about 24.19 MB, before accounting for Python/JS copies, worker message cloning, and UI rendering. There is no aggregate byte-budget or streaming trace transport. A worker can still exhaust memory before a deadline. The future UI should paginate or virtualize traces and normally request a smaller step cap.

The verified scope is ordinary synchronous, single-threaded functions in the submitted source. Generator/coroutine suspension, async entry points, threads, code compiled dynamically under another filename, and arbitrary custom object state are not supported as faithfully reconstructed execution histories. No resume-from-snapshot execution is implemented. Only the bundled libraries are available automatically; missing packages are reported, not downloaded. Browser timing may vary substantially with hardware, package caching, and garbage collection.

The core is ready to connect to a hackathon demonstration UI. Product presentation, Safari/Firefox verification, and stronger isolation if accepting hostile code remain separate work.
