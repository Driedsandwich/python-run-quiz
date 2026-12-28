# Python Run Quiz

Paste Python code or try the built-in sample to generate a multiple-choice quiz from an execution trace. After a missed answer, step through the trace to see how the code produced the result. The browser preserves spacing in choices and recorded values.

It is for students who are learning to trace Python programs and instructors who want short practice exercises.

## Try it

Live demo: https://driedsandwich.github.io/python-run-quiz/

From the repository root, serve the site with Python 3 and open `http://127.0.0.1:8000/`.

```sh
python3 -m http.server --bind 127.0.0.1
```

Publish the repository root on a static host. The site also works under a repository subpath and includes its browser runtime.

## Tests

With Node.js 24 or newer, npm, and Python 3 installed, run these commands from the repository root. The Chromium tests use the bundled Linux headless browser from the test dependencies.

```sh
npm ci
npm test
npm run test:cli
npm run test:browser
npm run test:ui
npm run test:static
```

The static test starts Python's file server in the repository's parent directory and exercises the sample, replay, and score screen with mouse and keyboard.

## CLI for coding assistants and scripts

After `npm ci`, use `node cli.mjs quiz - --json` to read a JSON object from standard input and emit one JSON object to standard output. Pass `source` as a Python string. Optional `entry` and `args` call a named function with a JSON array of arguments after the top-level code runs. The response contains `record`, `quiz`, and `sourceLines`, with answer choices, correct indices, evidence, and replay bounds under `quiz.questions`. Loop entries in `record.structure.loops` include a `hasElse` flag.

This example sends the bundled running-sum fixture as JSON and prints selected fields from the real response.

```sh
python3 -c 'import json; from pathlib import Path; print(json.dumps({"source": Path("fixtures/running_sum.py").read_text(), "entry": "running_sum", "args": [5]}))' |
  node cli.mjs quiz - --json |
  python3 -c 'import json, sys; r = json.load(sys.stdin); q = r["quiz"]["questions"][0]; print(json.dumps({"status": r["record"]["status"], "questionCount": len(r["quiz"]["questions"]), "firstQuestion": q["prompt"], "choices": q["choices"], "answer": q["answer"]}, indent=2))'
```

```json
{
  "status": "ok",
  "questionCount": 5,
  "firstQuestion": "At the end of the 3rd pass through the loop `for i in range(n)` in `running_sum`, what was `total`?",
  "choices": [
    "6",
    "10",
    "1",
    "3"
  ],
  "answer": "3"
}
```

The CLI also accepts a Python file, for example `node cli.mjs quiz fixtures/running_sum.py --json --entry running_sum --args '[5]'`. Exit code `0` means Python completed, `2` means the recorder returned a Python error or stopped execution, and `1` means the command or its worker failed.

In stdin JSON and `--args`, number tokens are passed through to the Python JSON decoder. Python decodes integer tokens without JavaScript number rounding and reads decimal and exponent forms as floats.

## What stays on the device

The browser fetches static assets from the host. Python runs in a browser worker, and the browser keeps your code, trace, and answers in memory without uploading them or storing them between visits. The CLI runs locally and writes its output to your terminal or calling process.

## Known limitations

- The quiz can offer fewer questions when the trace yields too few distinct observations or supported choices, or when the same question could have conflicting answers.
- Interactive `input()` is unsupported. The app uses the bundled Python libraries and does not install missing packages.
- Tracing is designed for synchronous Python in the submitted source. Runs can hit step or time limits, and large traces use more memory.
- Run code you trust. The browser worker and CLI do not provide a security sandbox for untrusted Python.
- This release was browser-tested in Chromium. Firefox, Safari, and physical mobile devices are unverified.

## Built during LaunchPad Hacks (November 2026)

The project pairs Python execution traces with questions and an interactive replay.
