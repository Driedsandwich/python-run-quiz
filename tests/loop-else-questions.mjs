import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { generateQuiz } from '../quiz.mjs';

for (const [name, setup, loop, elseLine] of [
  ['for-else', '', '    for i in range(5):\n        total += i + 1', '    else:'],
  ['while-else', '    remaining = 5\n', '    while remaining > 0:\n        total += remaining\n        remaining -= 1', '    else:'],
  ['for-else with a form feed', '', '    for i in range(5):\n        total += i + 1', '\f    else:'],
  ['for-else with an explicit line continuation', '', '    for i in range(5):\n        total += i + 1', "    else \\\n    :"],
]) {
  test(`a ${name} question cannot use a value from before the else suite`, () => {
    const source = `def accumulate():
    total = 0
${setup}${loop}

    # The loop also awards a bonus on normal completion.
${elseLine}
        total += 100
    return total

print(accumulate())`;
    const python = spawnSync('python3', ['-c',
      'import json, sys; from recorder import record; print(json.dumps(record(sys.stdin.read())))'],
      { cwd: new URL('../', import.meta.url), input: source, encoding: 'utf8' });
    assert.equal(python.status, 0, python.stderr);
    const recorded = JSON.parse(python.stdout);
    assert.equal(recorded.status, 'ok');
    assert.equal(recorded.stdout, '115\n');

    const legacyRecord = structuredClone(recorded);
    for (const loop of legacyRecord.structure.loops) delete loop.hasElse;
    for (const record of [recorded, legacyRecord]) {
      for (const seed of [1, 17, 197, 999]) {
        const { questions } = generateQuiz(record, { source, seed });
        assert.equal(questions.find(q => q.kind === 'return_value')?.answer, '115');
        for (const question of questions.filter(q => q.kind === 'after_loop' && q.target.name === 'total')) {
          assert.equal(question.answer, '115', question.prompt);
        }
      }
    }
  });
}

test('a loop else suite that leaves the answer unchanged keeps the after-loop question', () => {
  const source = `total = 0
for i in range(4):
    total += i + 1

# Announce normal completion.
else:
    print("done")
print(total)`;
  const python = spawnSync('python3', ['-c',
    'import json, sys; from recorder import record; print(json.dumps(record(sys.stdin.read())))'],
    { cwd: new URL('../', import.meta.url), input: source, encoding: 'utf8' });
  assert.equal(python.status, 0, python.stderr);
  const recorded = JSON.parse(python.stdout);
  assert.equal(recorded.status, 'ok');
  assert.equal(recorded.stdout, 'done\n10\n');
  const saved = structuredClone(recorded);
  delete saved.structure.loops[0].hasElse;
  for (const record of [recorded, saved]) {
    const { questions } = generateQuiz(record, { source });
    const question = questions.find(q => q.kind === 'after_loop' && q.target.name === 'total');
    assert.ok(question, 'The accumulator is still 10 after the else suite');
    assert.equal(question.choices[question.correctIndex], '10');
  }
});
