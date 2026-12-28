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
