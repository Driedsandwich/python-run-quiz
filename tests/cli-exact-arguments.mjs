import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const cli = new URL('../cli.mjs', import.meta.url);

function run(args, input) {
  const result = spawnSync(process.execPath, [cli.pathname, 'quiz', ...args, '--json'], {
    input, encoding: 'utf8', timeout: 90000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
  return JSON.parse(result.stdout);
}

test('stdin JSON gives Python exact nested integers and floats', () => {
  const source = 'def show(values):\n    print(repr(values))';
  const request = `{"source":${JSON.stringify(source)},"entry":"show","args":[[9007199254740993,-0.0,1.0,1e309]]}`;
  const { record } = run(['-'], request);
  assert.equal(record.stdout, '[9007199254740993, -0.0, 1.0, inf]\n');
});

test('the --args flag preserves the integers used to generate the quiz', () => {
  const source = 'def accumulate(values):\n    total = 0\n    for value in values:\n        total += value\n    return total';
  const request = JSON.stringify({ source, entry: 'accumulate', args: [[0]] });
  const { quiz } = run(['-', '--args', '[[-9007199254740993,1,1,1]]'], request);
  const returned = quiz.questions.find(question => question.kind === 'return_value');
  assert.ok(returned, 'The run provides a return value question');
  assert.equal(returned.choices[returned.correctIndex], '-9007199254740990');
});

test('top-level code runs without decoding arguments when no entry was requested', () => {
  const integer = '7'.repeat(4301);
  const source = 'print(123)';
  const request = `{"source":${JSON.stringify(source)},"args":[${integer}]}`;
  assert.equal(run(['-'], request).record.stdout, '123\n');
  assert.equal(run(['-', '--args', `[${integer}]`], JSON.stringify({ source })).record.stdout, '123\n');
});
