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
| `quiz.mjs` | Pure ES module: `generateQuiz(record, {source, seed, count})` and `gradeQuiz(quiz, answers, record)` |
| `runtime.mjs` | Shared Pyodide initialization and JSON bridge |
| `worker.mjs` | Browser module-worker `init` / `run` protocol |
| `client.mjs` | Promise API, stop/restart, startup timeout, main-thread execution deadline |
| `node-runner.mjs`, `cli.mjs` | Same recorder and generator in a terminable Node worker thread |
| `index.html`, `demo.mjs`, `server.mjs` | Minimal local smoke page and static server |
| `fixtures/`, `tests/` | 18 original example functions, edge cases, 8 selection regressions, independent CPython answer oracle, CLI and browser tests |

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

The recorder and `gradeQuiz` keep their existing responsibilities. `generateQuiz(record, {source, seed: 197, count: 5})` now requires the original source text to quote code in learner-facing prompts; workers supply it automatically. Missing source returns no questions and an explanatory `reason`. Source is used for labels and conservative exclusions, never executed or used to calculate an answer. The raw record schema and snapshots are unchanged.

The available types are accumulator/state at the end of a loop pass (`loop_end`), mutated list contents (`list_value`), branch-body execution count (`branch_count`), returned value (`return_value`), observed branch selection (`branch_choice`), and value after a loop (`after_loop`). Lines are quoted as code, with an optional line number; passes use “the 3rd pass through the loop `for i, x in enumerate(xs)`”. Internal identifiers remain only in machine-readable targets and evidence. Repeated function executions are described by their recorded starting values; indistinguishable executions are omitted.

Exclusion and selection rules:

- Never ask about a once-executed line, a function-call count, an unchanged variable, a literal return, or a loop element/index (including tuple-unpacked targets and direct aliases). State candidates must change within the same execution of a function; loop-end candidates must change during that pass. Returning an unchanged input is also excluded.
- Prefer a changing accumulator or list on a central completed pass, with a value distinct from other passes. Then consider returns, observed branches, list mutation, branch counts, and values after loops. Seeded randomness breaks ranking ties and orders choices.
- Select one candidate per available type first, then at most a second per type. Never pad to five. `reason` explains reductions; `selection` reports the candidate count, insufficient-choice rejections, and ambiguous-execution rejections.
- Every question has exactly four distinct choices. Value distractors are recorded earlier/later states of the same variable in the same execution, or nearby returns from the same function. Count distractors are the actual count minus/plus one and other observed line counts. `distractors` includes the observation or offset supporting each wrong choice.
- A branch-choice question needs four distinct branch arms actually observed in that execution. Binary branches cannot supply four such answers, so use a branch count or another type instead. Do not invent “both”/“neither” outcomes.
- A pass is complete only when an observed body returns to the loop's control line. Break/return exits and same-line or multiline loop declarations do not generate loop-end questions. Nested loops currently supply state questions for the outer loop only. These conservative omissions reduce questions rather than guess at execution structure.

Every question provides `prompt`, `answer`, four `choices`, `correctIndex`, `target`, `evidence.steps`, `evidence.lines`, and inclusive `replay.start` / `replay.end`. `options` remains an alias of `choices` for existing consumers. The CLI JSON includes the full quiz. Count evidence lists every counted occurrence; its short replay shows the last occurrence. Loop questions replay the relevant pass. The browser displays a reduction reason when fewer than five questions qualify. Replay reads the saved record; it never reruns side effects.

### running_total: before and after

The exact input is `fixtures/running_total.py`:

```python
def running_total(xs):
    total = 0
    for i, x in enumerate(xs):
        if x % 2 == 0:
            total += x
        else:
            total -= 1
    return total

running_total([3, 4, 7, 10])
```

The table below is generated from `results/running-total.json`, using seed 197. `npm test` runs the frozen original generator for the before column and the production generator for the after column on the same recorded input. This reproduces the five original questions in the request.

| # | Before (answer) | After (answer) |
| --- | --- | --- |
| 1 | How many line events occurred at line 2 in this recorded run? **1** | At the end of the 3rd pass through the loop `for i, x in enumerate(xs)` in `running_total`, what was `total`? **2** |
| 2 | Before line 4 at step 6 (running_total call #1), what was i? **0** | What value did `running_total` return? **12** |
| 3 | After completed iteration 3 of the loop at line 3, on returning to its header (call #1), what was x? **7** | How many times did the line `total -= 1` (line 7) run? **2** |
| 4 | How many call events occurred for running_total@1 in this recorded run? **1** | After the loop `for i, x in enumerate(xs)` finished in `running_total`, what was `total`? **12** |
| 5 | Before line 7 at step 13 (running_total call #1), what was x? **7** | At the end of the 2nd pass through the loop `for i, x in enumerate(xs)` in `running_total`, what was `total`? **3** |

The new four-choice questions, in displayed order:

| # | Choices A / B / C / D | Correct answer | Replay range (inclusive) |
| --- | --- | --- | --- |
| 1 | `2` / `12` / `-1` / `3` | **A: 2** | 11–14 |
| 2 | `3` / `2` / `-1` / `12` | **D: 12** | 18–20 |
| 3 | `4` / `2` / `3` / `1` | **B: 2** | 10–16 |
| 4 | `2` / `-1` / `12` / `3` | **C: 12** | 14–18 |
| 5 | `-1` / `0` / `2` / `3` | **D: 3** | 8–11 |

To reproduce the production JSON:

```sh
node cli.mjs quiz fixtures/running_total.py --json
```

## Measured verification

The following numbers come from the final commands run for this change on 2026-11-22, and their generated JSON. No competition page, Devpost page, web search, or external app was consulted. Dependencies were installed with `npm ci`; browser requests in the test were restricted to the local server. Other inherited result files are not used as new measurements here.

| Command | Measured result | Evidence |
| --- | --- | --- |
| `npm test` — original regression suite | Records 32/32; answers 121/121; 815 counted assertions | `results/legacy-core.json`, `results/legacy-oracle-checks.json` |
| `npm test` — current generator | Original sample records 18/18; all records 40/40; answers 260/260 across four seeds | `results/core.json`, `results/oracle-checks.json` |
| `npm test` — question quality | 40 cases × 4 seeds = 160 quizzes / 260 questions; internal terms 0; trivial questions 0; maximum of one type 2 | `results/core.json` → `quality` |
| `npm run test:cli` | Scenarios 7/7; original answer regressions 14/14; current answers 8/8 | `results/cli.json`, `results/cli-entry.json` |
| `npm run test:browser` | 5 questions / 20 choices rendered; answers 5/5; all-correct grade 5/5; one-wrong grade 4/5; zero-question reason displayed | `results/browser.json`, `results/smoke.png` |
| `npm run test:browser` — observed traffic | 53 requests; external 0; non-GET 0; request bodies 0; page errors 0 | `results/browser-requests.json` |

`tests/legacy-quiz.mjs` is a test-only frozen copy of the old generator. `tests/legacy-core.mjs` retains the original 32 cases and explicitly requires all 121 original answer checks, while grading uses the production `gradeQuiz`. The CLI also retains all 14 original answer checks. These old prompts are never used by the application. New selected questions have their own oracle checks; fewer questions on simple programs do not silently shrink the original regression denominator.

`tests/quality.mjs` checks learner-visible prompts and choices, independent of ranking scores. It checks the type cap, distinct choices, constant/element exclusions, and each distractor's recorded provenance. `tests/cpython_oracle.py` independently evaluates every answer from CPython snapshots, validates loop-pass and branch targets, and uses Python's AST to reject trivial targets. It imports no JavaScript generator. The original 18 examples and 14 edge cases remain; eight additional cases cover `running_total`, four observed branches, constants/element aliases, indistinguishable calls, early return, a same-line loop, Unicode element aliases, and repeated accumulator values. All four tested seeds (197, 1, 17, 999) go through the answer oracle.

Complete records are compared except elapsed duration. The time-limit case compares exactly the Pyodide prefix using the same step cap in CPython. The 100,000-step ceiling, immutable snapshots, bounded representations/output, worker cancellation/restart, hard deadlines, errors, and configurable asset URL remain covered. The browser still verifies recovery and explicit same-origin asset loading. A simple assignment now produces zero questions and a reason.

## Privacy and remaining limitations

The application sends learner code only through local worker messages and the local Python bridge. It does not put code into HTTP requests, telemetry, or AI prompts. Static runtime assets are fetched during initialization. The browser worker disables common networking globals after initialization, and the smoke server serves a restrictive same-origin CSP. The request log verifies the tested data path.

This is **not a security sandbox for hostile Python**. Python/JS interop, reflection, user changes to tracing, dynamic imports, and runtime internals have not been security-audited. Blocking common globals is defense in depth, not a proof against intentional exfiltration. The Node CLI also must not be exposed as an untrusted-code execution service. Imported module state can persist across runs in one worker; restart the worker when isolation between runs matters.

Safari and Firefox are **unverified**. Mobile browsers, a remotely hosted asset directory, and offline deployment are also unverified. The headless Chromium test uses `--no-sandbox` for this container environment; it does not establish production browser isolation guarantees.

Large traces are expensive: even the simple 100,000-event test serialized to about 24.19 MB, before accounting for Python/JS copies, worker message cloning, and UI rendering. There is no aggregate byte-budget or streaming trace transport. A worker can still exhaust memory before a deadline. The future UI should paginate or virtualize traces and normally request a smaller step cap.

The verified scope is ordinary synchronous, single-threaded functions in the submitted source. Generator/coroutine suspension, async entry points, threads, code compiled dynamically under another filename, and arbitrary custom object state are not supported as faithfully reconstructed execution histories. No resume-from-snapshot execution is implemented. Only the bundled libraries are available automatically; missing packages are reported, not downloaded. Browser timing may vary substantially with hardware, package caching, and garbage collection.

The core is ready to connect to a hackathon demonstration UI. Product presentation, Safari/Firefox verification, and stronger isolation if accepting hostile code remain separate work.
