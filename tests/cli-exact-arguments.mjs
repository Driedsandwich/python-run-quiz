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

test('sourceLines and loop prompts use Python universal newlines', () => {
  const lines = ['x = 0', 'for i in range(4):', '    x += 1', 'print(x)'];
  const { record, sourceLines, quiz } = run(['-'], JSON.stringify({ source: lines.join('\r') }));
  assert.equal(record.stdout, '4\n');
  assert.deepEqual(sourceLines, lines);
  assert.ok(quiz.questions.some(q => q.target.header === 2 && q.prompt.includes('for i in range(4)')));
});

test('capturing a caught lookup error leaves the program output alone', () => {
  const code = `errors = []
class Tag:
    def __repr__(self):
        errors.append("formatted")
        return "tag"
try:
    {}[Tag()]
except KeyError:
    pass
print(errors)`;
  const plain = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout, '[]\n');
  const { record } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, plain.stdout);
});

test('exception messages still show ordinary Python container values', () => {
  for (const [code, detail] of [
    ['raise ValueError([1, (2, "key")])', "ValueError: [1, (2, 'key')]"],
    ['raise ExceptionGroup("two failures", [ValueError(1), TypeError(2)])', 'ExceptionGroup: two failures (2 sub-exceptions)'],
  ]) {
    const result = spawnSync(process.execPath, [cli.pathname, 'quiz', '-', '--json'], {
      input: JSON.stringify({ source: code }), encoding: 'utf8', timeout: 90000,
    });
    assert.equal(result.status, 2, result.stderr || result.stdout || String(result.error));
    assert.equal(JSON.parse(result.stdout).record.message, `Execution failed: ${detail}`);
  }
});

test('a repeated statement count reflects its actual executions', () => {
  const code = `score = 0
for n in range(5):
    if n != 2:
        score += sum(k for k in (n, n + 1))
        print(score)
print(score)`;
  const plain = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout, '1\n4\n11\n20\n20\n');
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, plain.stdout);
  const counts = quiz.questions.filter(q => q.kind === 'branch_count');
  assert.ok(counts.some(q => q.target.line === 5 && q.answer === '4'));
  for (const q of counts) {
    assert.equal(q.choices[q.correctIndex], '4', q.prompt);
    assert.equal(q.evidence.steps.length, 4, q.prompt);
  }
});

test('resumed generator questions keep the original iteration number', () => {
  const code = `def parcel(bonus):
    points = bonus
    for _ in range(5):
        points += 3
        if points == bonus + 6:
            yield points
    return points
print(list(parcel(10)))`;
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, '[16]\n');
  const passes = quiz.questions.filter(q => q.kind === 'loop_end');
  assert.ok(passes.some(q => q.target.iteration > 2));
  for (const q of passes) assert.equal(q.choices[q.correctIndex], String(10 + 3 * q.target.iteration));
  assert.ok(quiz.questions.some(q => q.kind === 'return_value' && q.answer === '25'));
});

test('omitted data does not make two matching calls distinguishable', () => {
  const code = `def charge(rate, notes):
    total = 1
    for _ in range(5):
        total += rate + notes[0]
    return total
print(charge(3, [8] * 120), charge(3, [2]), charge(4, [3]))`;
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, '56 26 36\n');
  const prompts = quiz.questions.map(q => q.prompt);
  assert.ok(prompts.some(prompt => prompt.includes('notes = [2]')));
  assert.ok(prompts.some(prompt => prompt.includes('rate = 4')));
  assert.ok(prompts.every(prompt => !prompt.includes('rate = 3') || prompt.includes('notes = [2]')));
});

test('a class body does not exclude a same-named local in a function', () => {
  const code = `def tally():
    subtotal = 10
    for _ in range(5):
        subtotal += 2
    return subtotal
class Display:
    for subtotal in range(2):
        pass
print(tally())`;
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, '20\n');
  const passes = quiz.questions.filter(q => q.kind === 'loop_end' && q.target.name === 'subtotal');
  assert.ok(passes.length);
  for (const q of passes) assert.equal(q.answer, String(10 + 2 * q.target.iteration));
});

test('loop labels keep a nested quoted f-string intact', () => {
  const header = 'for 文字 in f"{"雪:#灯"}"';
  const code = ['balance = 1', `${header}:  # :# note`, '    balance *= 2', 'print(balance)'].join('\n');
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, '16\n');
  const loops = quiz.questions.filter(q => q.target.header === 2);
  assert.ok(loops.length);
  for (const q of loops) assert.ok(q.prompt.includes('`' + header + '`'), q.prompt);
});

test('mixed line endings preserve the same lines and questions as LF', () => {
  const code = 'credit = 10\r\nfor n in range(3):\r    credit += 2\nprint(credit)\r';
  const lines = ['credit = 10', 'for n in range(3):', '    credit += 2', 'print(credit)', ''];
  const mixed = run(['-'], JSON.stringify({ source: code }));
  const lf = run(['-'], JSON.stringify({ source: lines.join('\n') }));
  assert.equal(mixed.record.stdout, '16\n');
  assert.deepEqual(mixed.sourceLines, lines);
  assert.ok(lf.quiz.questions.some(q => q.target.header === 2));
  assert.deepEqual(mixed.quiz.questions, lf.quiz.questions);
});

test('a split expression does not change the beginning of an iteration', () => {
  const code = `points = 10
for _ in range(4):
    points = (
        (points := points - 4) + 2
    )
    if points < 100:
        print(points)
print(points)`;
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, '8\n6\n4\n2\n2\n');
  const starts = quiz.questions.filter(q => q.kind === 'loop_start');
  assert.ok(starts.length);
  for (const q of starts) assert.equal(q.answer, String(10 - 2 * (q.target.iteration - 1)));
});

test('an assignment question does not use the state after its right-hand side', () => {
  const code = `data = []
data.append("ruby")
data.append("jade")
data = (
    data.append("amber") or ["opal"]
)
print(data)`;
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  assert.equal(record.stdout, "['opal']\n");
  const lists = quiz.questions.filter(q => q.kind === 'list_value');
  assert.ok(lists.some(q => q.answer === "['opal']"));
  assert.ok(lists.some(q => q.answer === "['ruby']"));
  for (const q of lists) {
    assert.ok(!q.evidence.lines.includes(5), q.prompt);
    if (q.evidence.lines.includes(4)) assert.equal(q.answer, "['ruby', 'jade']", q.prompt);
  }
});

test('a complete call inside extra parentheses still supplies a count question', () => {
  const code = `for n in range(7):
    if n < 4:
        (
            print("tick")
        )`;
  const { record, quiz } = run(['-'], JSON.stringify({ source: code }));
  const count = record.stdout.match(/^tick$/gm)?.length;
  assert.equal(count, 4);
  const question = quiz.questions.find(q => q.kind === 'branch_count' && q.target.line === 4);
  assert.ok(question, 'The complete call can be counted without counting the parentheses');
  assert.equal(question.choices[question.correctIndex], String(count));
  assert.equal(question.evidence.steps.length, count);
});
