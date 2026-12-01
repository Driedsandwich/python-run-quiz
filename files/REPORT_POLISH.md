# Static publishing and quiz verification

The repository root served directly under `/work/`. Headless Chromium completed the sample with mouse and keyboard in fresh contexts, with the root `node_modules` directory absent. Each run scored 4/5 after one deliberate miss, and both replay controls moved the trace position.

## Changes

| File | Change |
| --- | --- |
| `.nojekyll` | Added the empty marker for static publishing. |
| `runtime.mjs` | Resolves the browser runtime from the relative vendor directory and retains the installed package default for Node. |
| `vendor/pyodide/pyodide.mjs` | Copied the 314.0.8 loader. |
| `vendor/pyodide/pyodide.asm.mjs` | Copied the generated runtime module. |
| `vendor/pyodide/pyodide.asm.wasm` | Copied the WebAssembly runtime. At 9,597,892 bytes, this is the largest application file. |
| `vendor/pyodide/python_stdlib.zip` | Copied the Python standard library. |
| `vendor/pyodide/pyodide-lock.json` | Copied the matching Pyodide lockfile. |
| `vendor/pyodide/LICENSE` | Included MPL-2.0 and available notices for bundled Python components. |
| `index.html` | Clarified where Python runs and used one browser-facing product-name literal. |
| `app.mjs` | Builds the browser tab title from the displayed brand. |
| `quiz.mjs` | Drops the after-loop candidate when the direct return reads the same observed local state. The sample still offers five questions and asks about the final total of 12 once. |
| `cli.mjs` | Added a JSON request on standard input using `quiz - --json`. Kept the Python-file interface. |
| `package.json` | Registered the static browser test and removed the previous ISC declaration for the application's own code. |
| `package-lock.json` | Removed the corresponding root-package license declaration. |
| `tests/browser.mjs` | Updated the explicit runtime override and asset tracking to use the vendor path. |
| `tests/core.mjs` | Checks the single question about the sample's final total across four seeds. |
| `tests/cli.mjs` | Tests a JSON request with function arguments and an invalid request. |
| `tests/static.mjs` | Starts Python's file server in the parent directory and checks the full mouse and keyboard flows, HTTP responses, console errors, and timings. |
| `README.md` | Added public setup, privacy, limitations, hackathon, and CLI documentation with output captured from the example. |
| `THIRD_PARTY.md` | Lists runtime files, pinned npm dependencies, available notices, and license details that are unverified. |
| `DESIGN.md` | Made the design document title generic. |
| `server.mjs` | Made the optional developer server's startup label generic. |
| `smoke.html` | Made the developer smoke page title and heading generic. |
| `files/NAME_PLACES.txt` | Indexed the remaining name locations, including archived references. |
| `files/REPORT_POLISH.md` | Records this verification. |
| `files/polish.diff` | Git patch with new files and binary contents. The generated patch excludes itself. |

The five runtime assets match the pinned npm files byte for byte. All application and delivery files are below 50 MB.
Applying the patch to a clean copy of the original checkout reproduced all 25 changed and added files byte for byte.

## Clean Chromium runs

Python 3.14.4 served the repository from its parent with `python3 -u -m http.server 0 --bind 127.0.0.1 --directory <parent>`. Chromium 153.0.8010.0 used a fresh browser context for each run. The first meaningful result was the first visible quiz question. Navigation timings start immediately before navigation, and sample timings start immediately before the click or Enter press.

| Input | Navigation to first question | Sample to first question | Score | Console errors | Page errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mouse | 4,750 ms | 4,460 ms | 4/5 | 0 | 0 |
| Keyboard only | 4,978 ms | 4,348 ms | 4/5 | 0 | 0 |

For the keyboard run, Tab reached the controls, Space and arrow keys selected answers, and Enter activated the sample, answer checks, both replay buttons, and the score screen.

Chromium recorded 17 requests in each flow, all HTTP 200. Python logged 32 GETs across both runs, all HTTP 200. Each request stayed under the repository subpath. None contained a body, failed, returned 404 or 413, or referenced `node_modules`.

| Request path | Mouse | Keyboard only | Python server log across both |
| --- | --- | --- | --- |
| `/work/` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/styles.css` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/app.mjs` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/client.mjs` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/quiz.mjs` | 200 × 2 | 200 × 2 | 200 × 2 |
| `/work/assets/fonts/DejaVuSans.ttf` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/assets/fonts/DejaVuSansMono.ttf` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/assets/fonts/DejaVuSans-Bold.ttf` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/worker.mjs` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/runtime.mjs` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/recorder.py` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/vendor/pyodide/pyodide.mjs` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/vendor/pyodide/pyodide-lock.json` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/vendor/pyodide/python_stdlib.zip` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/vendor/pyodide/pyodide.asm.wasm` | 200 × 1 | 200 × 1 | 200 × 2 |
| `/work/vendor/pyodide/pyodide.asm.mjs` | 200 × 1 | 200 × 1 | 200 × 2 |

## Tests

| Command | Result |
| --- | --- |
| `npm ci` with the local npm cache in offline mode | Installed 24 pinned packages. |
| `npm test` | Legacy suite passed 815 assertions, 32/32 trace comparisons, and 121/121 answer checks. Current suite passed 576 assertions, 40/40 trace comparisons, and 228/228 answer checks. |
| `npm run test:cli` | 9/9 cases passed. CPython matched 8/8 current and 14/14 legacy answers. The documented JSON example was executed. |
| `npm run test:browser` | Passed the smoke flow, reload, restart, deadline, reduced-quiz, and custom-runtime checks. CPython matched 5/5 browser answers. |
| `npm run test:ui` | 14/14 cases and 167 assertions passed, including the desktop and narrow Chromium layouts. |
| `npm run test:static` | 2/2 input flows passed. The same test script was then run from temporary test tooling with the repository root free of `node_modules`. The table above is from that run. |

## Unverified

- The supplied copy omits `assets/fonts/LICENSE.txt`. The credit points to the original repository path requested by the author.
- The npm archive identifies Pyodide's license as MPL-2.0 and omits a standalone license file. The vendored file includes the locally available MPL-2.0 text. Some exact upstream component notices for the generated runtime and test Chromium remain unverified and are identified in `THIRD_PARTY.md`.
- A remote deployment, Firefox, Safari, and physical mobile devices remain unverified.
