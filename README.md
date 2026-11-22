# Trace Quiz

A UI-independent core that executes Python in a browser module worker, records what actually happened, and produces deterministic multiple-choice questions. The same Python recorder and JavaScript question generator power the browser and Node CLI. There is no AI service, model call, application backend, or automatic package installer in the execution path.

`index.html` is the working product prototype: paste Python or try the sample,
answer one four-choice question at a time, inspect a missed answer's saved
execution, and see your score. The UI uses plain HTML, CSS, and ES modules.
There is no build step. The original developer page remains at `smoke.html`.

The implementation and all delivery artifacts are in this folder. Read
[DESIGN.md](DESIGN.md) for the design choices, [FLOW.md](FLOW.md) for the
pre-build screen checklist, and [REPORT.md](REPORT.md) for the measured results
and differences from the reference images.

## Install and run

The delivered folder includes the locally available, pinned dependencies and
redistributable fonts, so it can be opened without an install or external fetch:

```sh
cd <this repository folder>
npm run serve
```

Open **http://127.0.0.1:4173**. If that port is busy, use `PORT=0 npm run serve`
and open the available URL printed in the terminal. This environment already
used ports 4173 and 4183, so the final startup check used an automatically
assigned port. Or serve the same directory with
`python3 -m http.server 4173 --bind 127.0.0.1`. ES modules and WebAssembly
require HTTP; opening `index.html` as a `file://` URL is not supported.
The server serves static files and does not receive or execute learner code.
All runtime files and font files are served from this directory.

For a clean checkout without `node_modules`, `npm ci` restores the versions
in `package-lock.json` (that setup step needs an available npm cache or network).
This delivery used existing local dependency files; it did not fetch packages.

```sh
npm test
npm run test:cli
npm run test:browser
npm run test:ui
```

The CPython comparisons use the installed `python3`. Headless Chromium is
bundled in `@sparticuz/chromium`; do not run `playwright install`.
`test:browser` retains the original smoke tests. `test:ui` tests the product
with keyboard-only interaction and writes screenshots to `files/screens/`.

The sample button loads the exact shown code, runs it locally, and opens
question 1. Pasted functions must include their call, for example
`running_total([3, 4, 7, 10])`. If the input cannot support five distinct,
supported answers, the app shows the actual count. A run with no useful
questions stays in the editor with an explanation. Use **Try again** to reset
the same recorded quiz, or **Use different code** to edit the retained source.
Code and answers are held in page memory, so reloading clears them.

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
| `index.html`, `styles.css`, `app.mjs` | Responsive product UI, one-question flow, recorded replay and results |
| `smoke.html`, `demo.mjs` | Preserved original smoke harness |
| `server.mjs` | Static server with local font, style, and runtime support |
| `assets/fonts/` | Unmodified DejaVu Sans / Sans Mono and redistribution license |
| `tests/ui.mjs` | Product keyboard flow, error states, two widths, screenshots and request accounting |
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

For deployment, copy the matching `pyodide.mjs`, `pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip`, and `pyodide-lock.json` from the pinned npm package to the configured directory. Keep all runtime files on the same version. The smoke server's CSP permits same-origin assets. An external asset origin would require corresponding hosting CSP/CORS configuration; that deployment is unverified. The test verifies an explicit same-origin `indexURL`. Only the developer smoke page accepts `?indexURL=<directory-URL>`; the product always uses local runtime assets.

The raw worker accepts `{type:'init', indexURL}` and responds with `{type:'ready', pythonVersion}`. Then send `{type:'run', id, payload:{source, entry, args, limits}, seed}`. The reply is `{type:'result', id, record, quiz}` or `{type:'error', id, message}`. Only one run is accepted at a time through the client. No backend is needed.

## Record semantics

`schemaVersion` is 1. Step indices are zero-based; source line numbers are Python's one-based numbers, with line 0 possible on a module call event. Only frames compiled from the submitted source filename are recorded; imported library internals are excluded.

Each step contains `step`, `line`, `event` (`call`, `line`, `return`, or `exception`), `locals`, `callId`, `function`, `functionId`, `invocation`, `depth`, and `parentCallId`. `functionId` includes the qualified name and definition line; `invocation` counts that function's calls. This distinguishes recursion and repeated calls.

A `line` snapshot is **before** that line executes. A `return` step separately stores `returnValue` and `returnKind`; exceptional unwinding is not treated as a normal returned value. Exception steps include the exception type and a bounded message, including handled exceptions. Thus a propagated exception may appear in more than one frame.

Snapshots contain `{type, repr, truncated}` with copied strings, not references to live objects. Later list/dictionary mutations do not change old records. Defaults: 180 Unicode characters per representation, 32 container entries, nesting depth 4, 256 visited value nodes, and 64 locals per step. Custom objects use type markers without invoking their `__repr__`; sets use a size marker to avoid hash-order differences. Truncated or opaque values are excluded from value questions. Output is limited to 8,192 characters each for stdout and stderr.

The step cap is clamped to 100,000. The default cooperative time limit is 3,000 ms and the default recorded call-depth limit is 128. Limits are checked at trace callbacks; a slow native call, garbage collection, or serialization can exceed the configured time. The browser's main thread and CLI's parent thread separately enforce an 8,000 ms execution deadline. Initialization has a separate 60,000 ms deadline. A hard worker termination loses that run's in-flight trace; cooperative cutoffs return the recorded prefix, `status:'truncated'`, a reason, and the last recorded step.

## Questions, answers, and replay

The recorder and `gradeQuiz` keep their existing responsibilities. `generateQuiz(record, {source, seed: 197, count: 5})` now requires the original source text to quote code in learner-facing prompts; workers supply it automatically. Missing source returns no questions and an explanatory `reason`. Source is used for labels and conservative exclusions, never executed or used to calculate an answer. The raw record schema and snapshots are unchanged.

The available types are accumulator/state at the end of a loop pass (`loop_end`), mutated list contents (`list_value`), branch-body execution count (`branch_count`), returned value (`return_value`), observed branch selection (`branch_choice`), value after a loop (`after_loop`), and an accumulator at actual loop-body entry (`loop_start`). Lines are quoted as code, with an optional line number; passes use “the 3rd pass through the loop `for i, x in enumerate(xs)`”. Internal identifiers remain only in machine-readable targets and evidence. Repeated function executions are described by their recorded starting values; indistinguishable executions are omitted.

Exclusion and selection rules:

- Never ask about a once-executed line, a function-call count, an unchanged variable, a literal return, or a loop element/index (including tuple-unpacked targets and direct aliases). State candidates must change within the same execution of a function; loop-end candidates must change during that pass. Returning an unchanged input is also excluded.
- Prefer a changing accumulator or list on a central completed pass, with a value distinct from other passes. Then consider returns, observed branches, list mutation, branch counts, and values after loops. Seeded randomness breaks ranking ties and orders choices.
- Select one candidate per available type first, then at most a second per type.
  Reject a candidate if its exact answer text already appears, even for a
  different type (for example a returned `12` and a post-loop `12`).
  Lower-priority `loop_start` facts use recorded values after loop bindings and
  before the first body line. They can replace rejected duplicates up to the
  original quiz's capacity, without increasing a simple program's old count.
  Never pad to five. `reason` explains reductions; `selection` reports the candidate count, insufficient-choice rejections, ambiguous-execution rejections, and duplicate-answer rejections.
- Every question has exactly four distinct choices. Value distractors are recorded earlier/later states of the same variable in the same execution, or nearby returns from the same function. Count distractors are the actual count minus/plus one and other observed line counts. `distractors` includes the observation or offset supporting each wrong choice.
- A branch-choice question needs four distinct branch arms actually observed in that execution. Binary branches cannot supply four such answers, so use a branch count or another type instead. Do not invent “both”/“neither” outcomes.
- A pass is complete only when an observed body returns to the loop's control line. Break/return exits and same-line or multiline loop declarations do not generate loop-end questions. Nested loops currently supply state questions for the outer loop only. These conservative omissions reduce questions rather than guess at execution structure.

Every question provides `prompt`, `answer`, four `choices`, `correctIndex`, `target`, `evidence.steps`, `evidence.lines`, and inclusive `replay.start` / `replay.end`. `options` remains an alias of `choices` for existing consumers. The CLI JSON includes the full quiz. Count evidence lists every counted occurrence; its short replay shows the last occurrence. Loop questions replay the relevant pass. The browser displays a reduction reason when fewer than five questions qualify. Replay reads the saved record; it never reruns side effects.

### The pictured sample, without repeated answers

`fixtures/running_total.py` is the exact pictured ten-line program. The actual
seed-197 questions now have answers **2, 12, 3, -1, 0**. They ask about the end
of iteration 3, the return, the end of iteration 2, the start of iteration 2,
and the start of iteration 1. There are five questions and zero repeated
answer strings. Choices and their order come from the generator.

```sh
node cli.mjs quiz fixtures/running_total.py --json
```

The first wrong-answer replay shows recorded `i = 2`, `x = 7`, `total = 2`
and the derived trail `-1 → 3 → 2 → 12`. The highlight is on **line 3**, because
the recorder captures values before that line executes, after iteration 3
has finished. Showing line 7 with those values would mislabel a pre-line
snapshot. Replay includes the core's saved range and its immediately adjacent
saved moments so both directions are available at that answer moment.

## Measured verification

The following numbers come from the final commands run for this change on 2026-11-22, and their generated JSON. No competition page, Devpost page, web search, or external app was consulted. Pinned dependencies were copied from the existing local cache; browser requests in the tests went only to the local server. Other inherited result files are not used as new measurements here.

| Command | Measured result | Evidence |
| --- | --- | --- |
| `npm test` — original regression suite | Records 32/32; answers 121/121; 815 counted assertions | `results/legacy-core.json`, `results/legacy-oracle-checks.json` |
| `npm test` — current generator | Original sample records 18/18; all records 40/40; answers 260/260 across four seeds; 616 counted assertions | `results/core.json`, `results/oracle-checks.json` |
| `npm test` — question quality | 40 cases × 4 seeds = 160 quizzes / 260 questions; internal terms 0; trivial questions 0; maximum of one type 2; repeated answers 0 | `results/core.json` → `quality` |
| `npm run test:cli` | Scenarios 7/7; original answer regressions 14/14; current answers 8/8 | `results/cli.json`, `results/cli-entry.json` |
| `npm run test:browser` | 5 questions / 20 choices rendered; answers 5/5; all-correct grade 5/5; one-wrong grade 4/5; zero-question reason displayed | `results/browser.json`, `results/smoke.png` |
| `npm run test:browser` — observed traffic | 53 requests; external 0; non-GET 0; request bodies 0; page errors 0 | `results/browser-requests.json` |
| `npm run test:ui` | 14/14 scenarios; 167 assertions; both viewport flows score 3/5 and retry to 5/5 | `results/ui.json` |
| `npm run test:ui` — observed traffic | 60 local requests; external 0; non-GET 0; request bodies 0; requests during answers/replay 0; page errors 0 | `results/ui-requests.json` |

`tests/legacy-quiz.mjs` is a test-only frozen copy of the old generator. `tests/legacy-core.mjs` retains the original 32 cases and explicitly requires all 121 original answer checks, while grading uses the production `gradeQuiz`. The CLI also retains all 14 original answer checks. These old prompts are never used by the application. New selected questions have their own oracle checks; fewer questions on simple programs do not silently shrink the original regression denominator.

`tests/quality.mjs` checks learner-visible prompts and choices, independent of ranking scores. It checks the type cap, distinct choices, zero duplicate answers, constant/element exclusions, and each distractor's recorded provenance. `tests/cpython_oracle.py` independently evaluates every answer from CPython snapshots, validates loop-pass, loop-entry, and branch targets, and uses Python's AST to reject trivial targets. It imports no JavaScript generator. The original 18 examples and 14 edge cases remain; eight additional cases cover `running_total`, four observed branches, constants/element aliases, indistinguishable calls, early return, a same-line loop, Unicode element aliases, and repeated accumulator values. All four tested seeds (197, 1, 17, 999) go through the answer oracle.

Complete records are compared except elapsed duration. The time-limit case compares exactly the Pyodide prefix using the same step cap in CPython. The 100,000-step ceiling, immutable snapshots, bounded representations/output, worker cancellation/restart, hard deadlines, errors, and configurable asset URL remain covered. The browser still verifies recovery and explicit same-origin asset loading. A simple assignment now produces zero questions and a reason.

## Privacy and remaining limitations

The application sends learner code only through local worker messages and the local Python bridge. It does not put code into HTTP requests, telemetry, or AI prompts. Static runtime assets are fetched during initialization. The browser worker disables common networking globals after initialization, and both the server and product HTML specify a restrictive same-origin CSP. The request log verifies the tested data path.

This is **not a security sandbox for hostile Python**. Python/JS interop, reflection, user changes to tracing, dynamic imports, and runtime internals have not been security-audited. Blocking common globals is defense in depth, not a proof against intentional exfiltration. The Node CLI also must not be exposed as an untrusted-code execution service. Imported module state can persist across runs in one worker; restart the worker when isolation between runs matters.

Safari and Firefox are **unverified**. Real mobile devices, a remotely hosted asset directory, and service-worker/offline deployment are also unverified. The 390×844 Chromium viewport and fully local asset loading are verified. The headless Chromium test uses `--no-sandbox` for this container environment; it does not establish production browser isolation guarantees.

Large traces are expensive: even the simple 100,000-event test serialized to about 24.19 MB, before accounting for Python/JS copies, worker message cloning, and UI rendering. There is no aggregate byte-budget or streaming trace transport. A worker can still exhaust memory before a deadline. The product renders one question and a small replay window at a time, but the complete record still lives in memory.

The verified scope is ordinary synchronous, single-threaded functions in the submitted source. Generator/coroutine suspension, async entry points, threads, code compiled dynamically under another filename, and arbitrary custom object state are not supported as faithfully reconstructed execution histories. No resume-from-snapshot execution is implemented. Only the bundled libraries are available automatically; missing packages are reported, not downloaded. Browser timing may vary substantially with hardware, package caching, and garbage collection.

The ordinary local sample and pasted-code paths are implemented. Screen-reader behavior was checked through labels, focus, and live-region assertions, but a human screen-reader session is unverified. Safari/Firefox and stronger isolation for hostile code remain separate work.
