import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { generateQuiz } from '../quiz.mjs';

function run(source, output) {
  const python = spawnSync('python3', ['-c',
    'import json, sys; from recorder import record; print(json.dumps(record(sys.stdin.read())))'],
    { cwd: new URL('../', import.meta.url), input: source, encoding: 'utf8' });
  assert.equal(python.status, 0, python.stderr);
  const record = JSON.parse(python.stdout);
  assert.equal(record.status, 'ok');
  assert.equal(record.stdout, output);
  const questions = [1, 17, 197, 999].flatMap(seed => generateQuiz(record, { source, seed }).questions);
  return { record, questions };
}

test('count executions of a statement, including when Python revisits its line', () => {
  for (const body of ['print([j for j in range(2)])', 'print(sum(j for j in range(2)))',
    'print((lambda: 1)())', 'x += (\n            1\n        )', 'with nullcontext():\n            x += 1']) {
    const { questions } = run(`from contextlib import nullcontext
x = 0
for i in range(4):
    if True:
        ${body}
        print("hit")`, ((body.includes('[j') ? '[0, 1]\n' : body.startsWith('print') ? '1\n' : '') + 'hit\n').repeat(4));
    const counts = questions.filter(q => q.kind === 'branch_count');
    assert.ok(counts.length);
    for (const q of counts) {
      assert.equal(q.answer, '4', q.prompt);
      assert.equal(q.evidence.steps.length, 4);
      assert.ok(!q.prompt.includes('`1`'), q.prompt);
    }
  }
});

test('body entry precedes the first expression even if its line number comes later', () => {
  const { questions } = run(`x = 0
for i in range(3):
    x = (
        (x := x + 2) - 1
    )
    if True:
        print(x)
print(x)`, '1\n2\n3\n3\n');
  const starts = questions.filter(q => q.kind === 'loop_start');
  assert.ok(starts.length);
  for (const q of starts) assert.equal(Number(q.answer), q.target.iteration - 1, q.prompt);
});

test('a multiline assignment cannot ask for a list after evaluating its right hand side', () => {
  const { questions } = run(`x = []
x.append(1)
x.append(2)
x = (
    x.append(3) or [4]
)
print(x)`, '[4]\n');
  for (const q of questions) {
    if (q.prompt.includes('`x = (`')) assert.equal(q.answer, '[1, 2]');
  }
  assert.ok(questions.some(q => q.answer === '[4]' || q.answer === '[1]'));
});

test('suspending a generator does not restart the loop or change its arguments', () => {
  const { record, questions } = run(`def f():
    x = 0
    for i in range(4):
        x += 1
        if i == 0: yield x
    return x
print(list(f()))`, '[1]\n');
  const passes = questions.filter(q => q.kind === 'loop_end');
  assert.ok(passes.length);
  for (const q of passes) assert.equal(Number(q.answer), q.target.iteration, q.prompt);
  assert.equal(new Set(record.trace.filter(s => s.function === 'f').map(s => s.callId)).size, 1);
  assert.equal(questions.find(q => q.kind === 'return_value')?.answer, '4');
});

test('two generators can alternate without sharing state', () => {
  const { record } = run(`def f(x):
    for i in range(3):
        x += 1
        yield x
print(list(zip(f(0), f(10))))`, '[(1, 11), (2, 12), (3, 13)]\n');
  const ids = record.trace.filter(s => s.function === 'f' && s.returnKind === 'yield').map(s => s.callId);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(ids, [ids[0], ids[1], ids[0], ids[1], ids[0], ids[1]]);
});

test('a hidden argument must not make a call look unique', () => {
  const { questions } = run(`def f(k, v):
    x = 0
    for i in range(4):
        x += v[0]
    return x
print(f(1, [1]*33), f(1, [2]))`, '4 8\n');
  assert.ok(questions.some(q => q.prompt.includes('v = [2]')));
  for (const q of questions) assert.ok(q.prompt.includes('v = [2]'), q.prompt);
});

test('loop element exclusions use Python names even with optional parentheses', () => {
  const { questions } = run(`for i in(range(4)):
    x = (i)
print(x)`, '3\n');
  assert.equal(questions.length, 0);
});

test('a colon and hash inside a string belong to the loop label', () => {
  const { questions } = run(`x = 0
for c in "a:#bc":  # note: # end
    x += 1
print(x)`, '5\n');
  assert.ok(questions.length);
  for (const q of questions) assert.ok(q.prompt.includes('`for c in "a:#bc"`'), q.prompt);
});

test('recording a caught exception must not format learner objects', () => {
  for (const message of ['ValueError(Item())', 'KeyError(Item())', 'ValueError([Item()])', 'OSError(1, "bad", Item())']) {
    const { questions } = run(`class Item:
    def __repr__(self):
        global x
        x += 10
        return "item"
    __str__ = __repr__
x = 0
for i in range(3):
    try:
        raise ${message}
    except Exception:
        x += 1
print(x)`, '3\n');
    assert.ok(questions.some(q => q.kind === 'after_loop' && q.answer === '3'));
  }
});

test('unrelated iteration variables do not hide a useful accumulator', () => {
  const { questions } = run(`x = 0
for i in range(4):
    x += 1
print(x)
unused = [x for x in range(3)]
def other():
    for x in range(2):
        pass`, '4\n');
  assert.ok(questions.some(q => q.kind === 'loop_end' && q.target.name === 'x'));
});

test('a visible argument can still distinguish a partially displayed call', () => {
  const { questions } = run(`def f(k, v):
    x = 0
    for i in range(4):
        x += v[0]
    return x
print(f(1, [1]*33), f(2, [2]))`, '4 8\n');
  assert.ok(questions.some(q => q.prompt.includes('k = 1')));
  assert.ok(questions.some(q => q.prompt.includes('k = 2')));
});

test('older records can still display a quoted loop label', () => {
  const header = "for symbol in ('赤:#青' + '緑')";
  const source = ['total = 0', `${header}: # legend`, '    total += 2', 'print(total)'].join('\n');
  const { record } = run(source, '10\n');
  const old = {
    ...record,
    structure: {
      branches: record.structure.branches,
      loops: record.structure.loops.map(({ label, ...loop }) => loop),
    },
  };
  const loopQuestions = generateQuiz(old, { source }).questions.filter(q => q.target.header === 2);
  assert.ok(loopQuestions.length);
  for (const q of loopQuestions) assert.ok(q.prompt.includes('`' + header + '`'), q.prompt);
});

test('plain Python error details survive for large, nested and recursive values', () => {
  for (const [source, detail] of [
    ['raise ValueError(list(range(40)))', '[' + Array.from({ length: 40 }, (_, i) => i).join(', ') + ']'],
    [`raise ValueError([[[[['雪']]]]])`, "[[[[['雪']]]]]"],
    ['raise ValueError(range(1, 9, 2))', 'range(1, 9, 2)'],
    ['items = [1]\nitems.append(items)\nraise ValueError(items)', '[1, [...]]'],
    ['raise ValueError(TypeError("expected a number"))', 'expected a number'],
  ]) {
    const python = spawnSync('python3', ['-c',
      'import json, sys; from recorder import record; print(json.dumps(record(sys.stdin.read())))'],
    { cwd: new URL('../', import.meta.url), input: source, encoding: 'utf8' });
    assert.equal(python.status, 0, python.stderr);
    const record = JSON.parse(python.stdout);
    assert.equal(record.message, `Execution failed: ValueError: ${detail}`);
    assert.equal(record.trace.find(step => step.event === 'exception').exception.message, detail);
  }
});

for (const [description, body, after, output] of [
  ['call with a folded string', 'print("hi"\n              "world")', '', 'hiworld\n'.repeat(4)],
  ['lambda assignment followed by an invocation', 'callback = lambda: 12', 'print(callback())', '12\n'],
]) {
  test(`count branch executions of a ${description}`, () => {
    const { questions } = run(`n = 0
for i in range(5):
    if i != 2:
        ${body}
${after}`, output);
    const counts = questions.filter(q => q.kind === 'branch_count' && q.target.line === 4);
    assert.ok(counts.length);
    for (const q of counts) assert.equal(q.answer, '4', q.prompt);
  });
}
