import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { generateQuiz } from '../quiz.mjs';

function questionsFor(source, expectedOutput) {
  const python = spawnSync('python3', ['-c',
    'import json, sys; from recorder import record; print(json.dumps(record(sys.stdin.read())))'],
    { cwd: new URL('../', import.meta.url), input: source, encoding: 'utf8' });
  assert.equal(python.status, 0, python.stderr);
  const recorded = JSON.parse(python.stdout);
  assert.equal(recorded.status, 'ok');
  assert.equal(recorded.stdout, expectedOutput);
  return [1, 17, 197, 999].flatMap(seed => generateQuiz(recorded, { source, seed }).questions);
}

for (const gap of [' ', '  ']) {
  test(`loop headers with ${gap.length} space(s) identify the loop by its source line`, () => {
    const source = `def accumulate():
    total = 0
    for i in range(5):
        total += i + 1
    print(total)
    total = 4
    for${gap}i in range(5):
        total += i + 1
    print(total)

accumulate()`;
    const loopQuestions = questionsFor(source, '15\n19\n').filter(q => q.target.header);
    assert.deepEqual([...new Set(loopQuestions.map(q => q.target.header))].sort(), [3, 7]);
    const sharedPass = loopQuestions.find(q => q.kind === 'loop_end' && q.target.header === 3
      && q.target.iteration === 3 && q.answer === '6' && q.choices.includes('10'));
    assert.ok(sharedPass, 'The first loop’s third total is 6, and the second loop’s is 10');
    assert.ok(sharedPass.prompt.includes('`for i in range(5)` (line 3)'), JSON.stringify({
      prompt: sharedPass.prompt, choices: sharedPass.choices, accepted: sharedPass.answer,
    }));
    for (const question of loopQuestions) {
      const headerGap = question.target.header === 3 ? ' ' : gap;
      assert.ok(question.prompt.includes(`\`for${headerGap}i in range(5)\` (line ${question.target.header})`), question.prompt);
    }
  });
}

test('different definitions with the same function name identify the definition line', () => {
  const source = `def accumulate():
    total = 0
    for i in range(5):
        total += i + 1
    return total

print(accumulate())
def accumulate():
    total = 0
    for i in range(5):
        total += i
    return total

print(accumulate())`;
  const returned = questionsFor(source, '15\n10\n').filter(q => q.kind === 'return_value');
  assert.deepEqual([...new Set(returned.map(q => q.answer))].sort(), ['10', '15']);
  const sharedName = returned.find(q => q.answer === '15' && q.choices.includes('10'));
  assert.ok(sharedName, 'Both actual return values are offered');
  assert.ok(sharedName.prompt.includes('`accumulate` defined on line 1'), JSON.stringify({
    prompt: sharedName.prompt, choices: sharedName.choices, accepted: sharedName.answer,
  }));
  for (const question of returned) {
    const definition = question.answer === '15' ? 1 : 8;
    assert.ok(question.prompt.includes(`\`accumulate\` defined on line ${definition}`), question.prompt);
  }
});
