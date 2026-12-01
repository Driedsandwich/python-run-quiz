import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { samples } from './samples.mjs';
import { generateQuiz as legacyQuiz } from './legacy-quiz.mjs';
import { checkQuality } from './quality.mjs';

const root = new URL('../', import.meta.url).pathname;
await mkdir(new URL('../results/', import.meta.url), { recursive: true });
await mkdir(new URL('../fixtures/', import.meta.url), { recursive: true });
await writeFile(new URL('../fixtures/running_sum.py', import.meta.url), samples[0].source);
const cases = [
  { name: 'entry', file: 'fixtures/running_sum.py', flags: ['--entry', 'running_sum', '--args', '[5]'], expectedExit: 0, status: 'ok', questions: 5 },
  { name: 'top_level', source: 'x = 1\nfor i in range(4):\n    x += i\nprint(x)', expectedExit: 0, status: 'ok', questions: 3 },
  { name: 'input', source: 'input()', expectedExit: 2, status: 'unsupported_input' },
  { name: 'requests', source: 'import requests', expectedExit: 2, status: 'import_error' },
  { name: 'syntax', source: 'for:', expectedExit: 2, status: 'syntax_error' },
  { name: 'native_deadline', source: 'import time\ntime.sleep(60)', flags: ['--hard-timeout-ms', '100'], expectedExit: 1,
    error: 'Execution stopped: worker deadline reached.' },
  { name: 'invalid_args', file: 'fixtures/running_sum.py', flags: ['--args', '{}'], expectedExit: 1, error: '--args must be a JSON array.' },
  { name: 'json_stdin', file: '-', input: { source: 'def twice(x):\n    print(x * 2)', entry: 'twice', args: [4] },
    expectedExit: 0, status: 'ok', questions: 0, stdout: '8\n' },
  { name: 'invalid_json_stdin', file: '-', input: { source: 42 }, expectedExit: 1,
    error: 'Expected a JSON object with a source string and an optional entry string.' },
];
const results = [], oracleCases = [], quality = [];
for (const test of cases) {
  const file = test.file ?? `results/cli-${test.name}.py`;
  if (test.source) await writeFile(new URL(`../${file}`, import.meta.url), test.source);
  const args = ['cli.mjs', 'quiz', file, '--json', ...(test.flags ?? [])];
  const started = performance.now();
  const executed = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024,
    input: test.input === undefined ? undefined : JSON.stringify(test.input) });
  assert.equal(executed.status, test.expectedExit, `${test.name}: ${executed.stderr || executed.error}`);
  const data = JSON.parse(executed.stdout);
  if (test.status) assert.equal(data.record.status, test.status);
  if (test.error) assert.equal(data.error, test.error);
  if (test.questions !== undefined) assert.equal(data.quiz.questions.length, test.questions);
  if (test.stdout !== undefined) assert.equal(data.record.stdout, test.stdout);
  if (data.quiz && test.input === undefined) {
    quality.push({ name: test.name, ...checkQuality(data.quiz, data.record, test.source ?? samples[0].source) });
    for (const q of data.quiz.questions) {
      assert.equal(typeof q.prompt, 'string');
      assert.ok(Number.isInteger(q.replay.start) && Number.isInteger(q.replay.end));
      assert.ok(q.replay.start <= q.replay.end && q.replay.end < data.record.trace.length);
    }
    oracleCases.push({ name: test.name, source: test.source ?? samples[0].source,
      entry: test.name === 'entry' ? 'running_sum' : undefined,
      args: test.name === 'entry' ? [5] : [], questions: data.quiz.questions });
    oracleCases.push({ ...oracleCases.at(-1), name: `legacy_${test.name}`, questions: legacyQuiz(data.record).questions });
  }
  if (test.name === 'entry') await writeFile(new URL('../results/cli-entry.json', import.meta.url), executed.stdout);
  results.push({ name: test.name, command: `node ${args.map(x => x.includes(' ') || x.startsWith('[') ? `'${x}'` : x).join(' ')}`,
    exitCode: executed.status, status: data.record?.status ?? 'error', message: data.record?.message ?? data.error,
    questions: data.quiz?.questions.length ?? 0, seconds: (performance.now() - started) / 1000, passed: true });
}
const cp = spawnSync('python3', ['-S', 'tests/cpython_oracle.py'], {
  cwd: root, input: JSON.stringify({ cases: oracleCases }), encoding: 'utf8', timeout: 10000,
});
assert.equal(cp.status, 0, cp.stderr);
const oracle = JSON.parse(cp.stdout).results;
const checks = oracle.filter(r => !r.name.startsWith('legacy_')).flatMap(r => r.checks);
const legacyChecks = oracle.filter(r => r.name.startsWith('legacy_')).flatMap(r => r.checks);
assert.equal(legacyChecks.length, 14, 'Retain all 14 original CLI answer regressions');
assert.ok(legacyChecks.every(c => c.matches));
const summary = { command: 'npm run test:cli', timestamp: new Date().toISOString(),
  passed: results.filter(r => r.passed).length, total: results.length,
  legacyAnswerMatches: legacyChecks.filter(c => c.matches).length, legacyAnswerTotal: legacyChecks.length, quality,
  answerMatches: checks.filter(c => c.matches).length, answerTotal: checks.length, results };
assert.equal(summary.answerMatches, summary.answerTotal);
await writeFile(new URL('../results/cli.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
