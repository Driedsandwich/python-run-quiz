import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRecorder } from '../runtime.mjs';
import { generateQuiz } from './legacy-quiz.mjs';
import { gradeQuiz } from '../quiz.mjs';
import { samples, edgeCases } from './samples.mjs';

await mkdir(new URL('../results/', import.meta.url), { recursive: true });
await mkdir(new URL('../fixtures/', import.meta.url), { recursive: true });
const recorderSource = await readFile(new URL('../recorder.py', import.meta.url), 'utf8');
const runtime = await createRecorder({ recorderSource });
const results = [];
let assertions = 0;
const check = (value, message) => { assert.ok(value, message); assertions++; };
for (const sample of [...samples, ...edgeCases]) {
  const recordStarted = performance.now();
  const record = runtime.record(sample);
  const recordWallMs = performance.now() - recordStarted;
  const quizStarted = performance.now();
  const quiz = generateQuiz(record, { seed: 197 });
  const quizWallMs = performance.now() - quizStarted;
  assert.deepEqual(quiz, generateQuiz(record, { seed: 197 }), `${sample.name}: determinism`); assertions++;
  if (samples.includes(sample)) check(quiz.questions.length === 5, `${sample.name}: expected five questions`);
  if (sample.expected) check(record.status === sample.expected, `${sample.name}: ${record.status} vs ${sample.expected}`);
  if (sample.reason) check(record.truncation?.reason === sample.reason, `${sample.name}: stop reason`);
  if (sample.name === 'step_ceiling') check(record.trace.length === 100000, 'Clamp requested 200000 steps to 100000');
  check(record.trace.length <= 100000, `${sample.name}: step ceiling`);
  for (const q of quiz.questions) {
    check(q.options.length === 4 && new Set(q.options).size === 4, `${sample.name}: distinct choices`);
    check(q.options[q.correctIndex] === q.answer, `${sample.name}: answer index`);
    check(q.evidence.steps.length > 0 && q.evidence.steps.every(i => record.trace[i]), `${sample.name}: evidence exists`);
    check(q.replay.start >= 0 && q.replay.end < record.trace.length && q.replay.start <= q.replay.end,
      `${sample.name}: replay range`);
    check(q.evidence.steps.some(i => i >= q.replay.start && i <= q.replay.end), `${sample.name}: replay includes evidence`);
    if (!q.kind.endsWith('_count')) {
      const at = record.trace[q.target.step];
      const values = new Set(record.trace.filter(s => s.functionId === at.functionId).flatMap(s => {
        if (q.kind === 'return_value') return [s.returnValue?.repr, ...Object.values(s.locals).map(v => v.repr)];
        return [s.locals[q.target.name]?.repr];
      }));
      check(q.options.every(value => values.has(value)), `${sample.name}: value distractors were actually observed`);
    }
  }
  const correctAnswers = Object.fromEntries(quiz.questions.map(q => [q.id, q.correctIndex]));
  const grade = gradeQuiz(quiz, correctAnswers, record);
  check(grade.correct === quiz.questions.length, `${sample.name}: grading`);
  const missed = gradeQuiz(quiz, {}, record);
  check(missed.correct === 0 && missed.results.every(r => r.replaySteps.length > 0), `${sample.name}: missed replay`);
  results.push({ sample, record, quiz, recordWallMs, quizWallMs });
  if (samples.includes(sample)) await writeFile(new URL(`../fixtures/${sample.name}.py`, import.meta.url), sample.source);
}
const immutable = results.find(x => x.sample.name === 'mutable_history').record.trace;
check(immutable.some(s => s.locals.items?.repr === '[1]'), 'Preserve old list');
check(immutable.some(s => s.locals.items?.repr === '[1, 2]'), 'Preserve intermediate list');
check(immutable.some(s => s.locals.items?.repr === '[9, 2]'), 'Capture changed list');
const bounded = results.find(x => x.sample.name === 'long_repr').record.trace;
check(bounded.every(s => Object.values(s.locals).every(v => v.repr.length <= 180)), 'Bound repr');
check(bounded.some(s => s.locals.cycle?.truncated), 'Cycle handled');
const stdout = results.find(x => x.sample.name === 'stdout').record;
check(stdout.stdout.length === 8192 && stdout.outputTruncated, 'Bound stdout');

const oracleCases = results.map(x => ({ ...x.sample, questions: x.quiz.questions,
  // A wall-clock cutoff differs across interpreters. Reproduce its exact prefix
  // with a step cap in CPython, then independently verify every generated answer.
  ...(x.sample.name === 'infinite_time' ? { limits: { maxSteps: x.record.trace.length, timeoutMs: 30000 } } : {}),
}));
const cp = spawnSync('python3', ['-S', new URL('./cpython_oracle.py', import.meta.url).pathname], {
  input: JSON.stringify({ cases: oracleCases }), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000,
});
if (cp.status !== 0) throw new Error(`CPython oracle failed: ${cp.stderr || cp.error}`);
const oracle = JSON.parse(cp.stdout);
const comparisons = [];
let matchedAnswers = 0, totalAnswers = 0;
for (const cpResult of oracle.results) {
  const actual = results.find(x => x.sample.name === cpResult.name);
  let matches = true, difference = null;
  // Compare every recorded field except elapsed duration, including call IDs and snapshots.
  const stable = r => { const copy = structuredClone(r); delete copy.stats.durationMs; return copy; };
  try {
    if (cpResult.name === 'infinite_time') assert.deepEqual(actual.record.trace, cpResult.record.trace);
    else assert.deepEqual(stable(actual.record), stable(cpResult.record));
  }
  catch (error) { matches = false; difference = error.message.slice(0, 2500); }
  comparisons.push({ name: cpResult.name, traceMatches: matches, steps: actual.record.stats.steps,
    mode: cpResult.name === 'infinite_time' ? 'step-matched time-cutoff prefix' : 'all fields except duration', difference });
  totalAnswers += cpResult.checks.length;
  matchedAnswers += cpResult.checks.filter(c => c.matches).length;
}
const sampleComparisons = comparisons.filter(c => samples.some(s => s.name === c.name));
const summary = {
  command: 'node tests/legacy-core.mjs (via npm test)', timestamp: new Date().toISOString(),
  versions: { node: process.version, pyodide: JSON.parse(await readFile(new URL('../node_modules/pyodide/package.json', import.meta.url))).version,
    pyodidePython: runtime.pythonVersion, cpython: oracle.pythonVersion },
  sampleTraceMatches: sampleComparisons.filter(c => c.traceMatches).length, sampleTraceTotal: samples.length,
  allComparableTraceMatches: comparisons.filter(c => c.traceMatches).length, allComparableTraceTotal: comparisons.length,
  answerMatches: matchedAnswers, answerTotal: totalAnswers, assertions,
  kinds: [...new Set(results.flatMap(x => x.quiz.questions.map(q => q.kind)))],
  largeTrace: (() => { const x = results.find(r => r.sample.name === 'step_ceiling'); return {
    steps: x.record.trace.length, serializedRecordBytes: Buffer.byteLength(JSON.stringify(x.record)),
    recordIncludingSerializationMs: x.recordWallMs, quizMs: x.quizWallMs,
  }; })(),
  samples: sampleComparisons,
  edgeCases: results.filter(x => edgeCases.includes(x.sample)).map(x => ({ name: x.sample.name, status: x.record.status,
    message: x.record.message, steps: x.record.stats.steps, durationMs: x.record.stats.durationMs,
    questions: x.quiz.questions.length, reason: x.quiz.reason, truncation: x.record.truncation })),
  comparisons,
};
await writeFile(new URL('../results/legacy-core.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
await writeFile(new URL('../results/legacy-oracle-checks.json', import.meta.url), JSON.stringify(oracle.results.map(x => ({ name: x.name, checks: x.checks })), null, 2) + '\n');
await writeFile(new URL('../results/legacy-sample.json', import.meta.url), JSON.stringify(results[0], null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
runtime.dispose();
assert.equal(summary.sampleTraceMatches, summary.sampleTraceTotal, 'Sample trace parity');
assert.equal(summary.allComparableTraceMatches, summary.allComparableTraceTotal, 'All deterministic trace parity');
assert.equal(matchedAnswers, totalAnswers, 'Independent CPython answer oracle');
assert.equal(totalAnswers, 121, 'Retain all 121 original answer regressions');
assert.equal(comparisons.length, 32, 'Retain all 32 original trace comparisons');
