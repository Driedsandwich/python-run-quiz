import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { generateQuiz } from '../quiz.mjs';

function run(source) {
  const python = spawnSync('python3', ['-c',
    'import json, sys; from recorder import record; print(json.dumps(record(sys.stdin.read())))'],
    { cwd: new URL('../', import.meta.url), input: source, encoding: 'utf8' });
  assert.equal(python.status, 0, python.stderr);
  const recorded = JSON.parse(python.stdout);
  assert.equal(recorded.status, 'ok');
  return recorded;
}

test('a branch question needs one decision in the named loop pass', () => {
  const source = `total = 0
for batch in range(4):
    for item in range(4):
        if item == 0:
            total += 1
        elif item == 1:
            total += 2
        elif item == 2:
            total += 4
        else:
            total += 8
    print(total)`;
  const recorded = run(source);
  assert.equal(recorded.stdout, '15\n30\n45\n60\n');

  for (const seed of [1, 17, 197, 999]) {
    const { questions } = generateQuiz(recorded, { source, seed });
    assert.ok(questions.some(q => q.kind === 'loop_end' && q.answer === '30'));
    const ambiguous = questions.find(q => q.kind === 'branch_choice');
    assert.equal(ambiguous, undefined, ambiguous && JSON.stringify({
      prompt: ambiguous.prompt, choices: ambiguous.choices, accepted: ambiguous.answer,
    }));
  }
});

test('a list question needs one visit to the named line in the loop pass', () => {
  const source = `values = []
for batch in range(1):
    for item in range(4):
        values.append(batch * 4 + item)
    print(len(values))
print(values)`;
  const recorded = run(source);
  assert.equal(recorded.stdout, '4\n[0, 1, 2, 3]\n');

  for (const seed of [1, 17, 197, 999]) {
    const { questions } = generateQuiz(recorded, { source, seed });
    assert.ok(questions.some(q => q.kind === 'list_value' && q.answer === '[0, 1, 2, 3]'));
    const ambiguous = questions.find(q => q.kind === 'list_value' && q.prompt.startsWith('Before the line')
      && [3, 4].includes(recorded.trace[q.target.step].line));
    assert.equal(ambiguous, undefined, ambiguous && JSON.stringify({
      prompt: ambiguous.prompt, choices: ambiguous.choices, accepted: ambiguous.answer,
    }));
  }
});

test('a branch question can use repeated decisions that all take the same branch', () => {
  const source = `total = 0
for batch in range(4):
    for item in range(2):
        if batch == 0:
            total += 1
        elif batch == 1:
            total += 2
        elif batch == 2:
            total += 4
        else:
            total += 8
    print(total)`;
  const recorded = run(source);
  assert.equal(recorded.stdout, '2\n6\n14\n30\n');
  const { questions } = generateQuiz(recorded, { source });
  const branches = questions.filter(q => q.kind === 'branch_choice');
  assert.ok(branches.length > 0);
  const expectedLines = [5, 7, 9, 11];
  for (const q of branches) {
    const line = expectedLines[q.target.iteration - 1];
    const visits = recorded.trace.slice(q.replay.start, q.replay.end + 1);
    assert.equal(visits.filter(step => step.event === 'line' && step.line === line).length, 2);
    assert.equal(q.choices[q.correctIndex], `The line \`${source.split('\n')[line - 1].trim()}\` (line ${line})`);
  }
});

test('a list question can use a repeated line with the same list at each visit', () => {
  const source = `values = []
for batch in range(4):
    for item in range(2):
        values = [batch]
        print(values)
    values = []
print(values)`;
  const recorded = run(source);
  assert.equal(recorded.stdout, '[0]\n[0]\n[1]\n[1]\n[2]\n[2]\n[3]\n[3]\n[]\n');
  const { questions } = generateQuiz(recorded, { source });
  assert.equal(questions.length, 2);
  for (const q of questions) {
    const line = recorded.trace[q.target.step].line;
    const pass = q.target.iteration;
    assert.equal(q.kind, 'list_value');
    assert.equal(line, 5);
    const visits = recorded.trace.filter(step => step.event === 'line' && step.line === 5 && step.locals.batch?.repr === String(pass - 1));
    assert.deepEqual(visits.map(step => step.locals.values.repr), [`[${pass - 1}]`, `[${pass - 1}]`]);
    assert.equal(q.choices[q.correctIndex], `[${pass - 1}]`);
  }
});
