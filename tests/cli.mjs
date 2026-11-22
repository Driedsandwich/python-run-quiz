import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { samples } from './samples.mjs';

const root = new URL('../', import.meta.url).pathname;
await mkdir(new URL('../results/', import.meta.url), { recursive: true });
await mkdir(new URL('../fixtures/', import.meta.url), { recursive: true });
await writeFile(new URL('../fixtures/running_sum.py', import.meta.url), samples[0].source);
const cases = [
  { name: 'entry', file: 'fixtures/running_sum.py', flags: ['--entry', 'running_sum', '--args', '[5]'], expectedExit: 0, status: 'ok', questions: 5 },
  { name: 'top_level', source: 'x = 1\nfor i in range(4):\n    x += i\nprint(x)', expectedExit: 0, status: 'ok', questions: 5 },
  { name: 'input', source: 'input()', expectedExit: 2, status: 'unsupported_input' },
  { name: 'requests', source: 'import requests', expectedExit: 2, status: 'import_error' },
  { name: 'syntax', source: 'for:', expectedExit: 2, status: 'syntax_error' },
  { name: 'native_deadline', source: 'import time\ntime.sleep(60)', flags: ['--hard-timeout-ms', '100'], expectedExit: 1,
    error: 'Execution stopped: worker deadline reached.' },
  { name: 'invalid_args', file: 'fixtures/running_sum.py', flags: ['--args', '{}'], expectedExit: 1, error: '--args must be a JSON array.' },
];
const results = [], oracleCases = [];
for (const test of cases) {
  const file = test.file ?? `results/cli-${test.name}.py`;
  if (test.source) await writeFile(new URL(`../${file}`, import.meta.url), test.source);
  const args = ['cli.mjs', 'quiz', file, '--json', ...(test.flags ?? [])];
  const started = performance.now();
  const executed = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(executed.status, test.expectedExit, `${test.name}: ${executed.stderr || executed.error}`);
  const data = JSON.parse(executed.stdout);
  if (test.status) assert.equal(data.record.status, test.status);
  if (test.error) assert.equal(data.error, test.error);
  if (test.questions) assert.equal(data.quiz.questions.length, test.questions);
  if (data.quiz) {
    oracleCases.push({ name: test.name, source: test.source ?? samples[0].source,
      entry: test.name === 'entry' ? 'running_sum' : undefined,
      args: test.name === 'entry' ? [5] : [], questions: data.quiz.questions });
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
const checks = JSON.parse(cp.stdout).results.flatMap(r => r.checks);
const summary = { command: 'npm run test:cli', timestamp: new Date().toISOString(),
  passed: results.filter(r => r.passed).length, total: results.length,
  answerMatches: checks.filter(c => c.matches).length, answerTotal: checks.length, results };
assert.equal(summary.answerMatches, summary.answerTotal);
await writeFile(new URL('../results/cli.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
