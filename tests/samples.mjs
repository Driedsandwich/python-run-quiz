export const samples = [
  { name: 'running_sum', entry: 'running_sum', args: [5], source: `def running_sum(n):
    total = 0
    values = []
    for i in range(n):
        total += i
        values.append(total)
    return total
` },
  { name: 'nested_loops', entry: 'grid', args: [3], source: `def grid(n):
    total = 0
    for row in range(n):
        for col in range(2):
            total += row * 2 + col
    return total
` },
  { name: 'while_loop', entry: 'countdown', args: [5], source: `def countdown(n):
    total = 0
    while n > 0:
        total += n
        n -= 1
    return total
` },
  { name: 'break_continue', entry: 'skip_stop', args: [9], source: `def skip_stop(n):
    total = 0
    for i in range(n):
        if i == 6:
            break
        if i % 2 == 0:
            continue
        total += i
    return total
` },
  { name: 'recursion_factorial', entry: 'factorial', args: [5], source: `def factorial(n):
    if n <= 1:
        return 1
    result = n * factorial(n - 1)
    return result
` },
  { name: 'recursion_fibonacci', entry: 'fib', args: [5], source: `def fib(n):
    if n < 2:
        return n
    a = fib(n - 1)
    b = fib(n - 2)
    return a + b
` },
  { name: 'list_mutation', entry: 'mutate', args: [[1, 2, 3]], source: `def mutate(items):
    alias = items
    items.append(4)
    items[0] = 9
    alias.pop()
    items.reverse()
    return items
` },
  { name: 'dictionary', entry: 'frequencies', args: ['banana'], source: `def frequencies(text):
    counts = {}
    for letter in text:
        counts[letter] = counts.get(letter, 0) + 1
    return counts
` },
  { name: 'strings', entry: 'vowels', args: ['Hello World'], source: `def vowels(text):
    result = ''
    for letter in text.lower():
        if letter in 'aeiou':
            result += letter
    return result
` },
  { name: 'handled_exception', entry: 'safe_divide', args: [[2, 0, 4]], source: `def safe_divide(items):
    values = []
    for item in items:
        try:
            values.append(12 // item)
        except ZeroDivisionError:
            values.append(-1)
    return values
` },
  { name: 'list_comprehension', entry: 'squares', args: [7], source: `def squares(n):
    values = [i * i for i in range(n) if i % 2]
    total = sum(values)
    return values
` },
  { name: 'dict_comprehension', entry: 'mapping', args: [4], source: `def mapping(n):
    values = {i: i + 2 for i in range(n)}
    values[1] += 10
    return values
` },
  { name: 'branches', entry: 'classify', args: [[-2, 0, 3, 1]], source: `def classify(items):
    result = []
    for x in items:
        if x < 0:
            result.append('negative')
        elif x == 0:
            result.append('zero')
        else:
            result.append('positive')
    return result
` },
  { name: 'nested_function', entry: 'outer', args: [3], source: `def outer(n):
    offset = 2
    def inner(x):
        return x + offset
    first = inner(n)
    second = inner(first)
    return second
` },
  { name: 'tuple_unpacking', entry: 'swap', args: [3, 8], source: `def swap(a, b):
    before = (a, b)
    a, b = b, a
    difference = a - b
    return (a, b, difference)
` },
  { name: 'runtime_exception', entry: 'fail', args: [0], source: `def fail(n):
    before = [1, 2, 3]
    result = 10 // n
    return result
` },
  { name: 'loop_else', entry: 'find', args: [[1, 3, 5]], source: `def find(items):
    found = -1
    for item in items:
        if item % 2 == 0:
            found = item
            break
    else:
        found = 99
    return found
` },
  { name: 'standard_library', entry: 'roots', args: [3], source: `import math
def roots(n):
    values = []
    for i in range(n):
        values.append(math.isqrt(i * 10))
    return values
` },
];

export const edgeCases = [
  { name: 'step_ceiling', source: 'while True: pass', limits: { maxSteps: 200000, timeoutMs: 30000 }, expected: 'truncated', reason: 'step_limit' },
  { name: 'infinite_steps', source: 'while True: pass', limits: { maxSteps: 1000, timeoutMs: 3000 }, expected: 'truncated', reason: 'step_limit' },
  { name: 'infinite_time', source: 'while True: pass', limits: { maxSteps: 100000, timeoutMs: 10 }, expected: 'truncated', reason: 'time_limit' },
  { name: 'deep_recursion', source: 'def f(n):\n    return f(n + 1)\n', entry: 'f', args: [0], limits: { maxDepth: 32 }, expected: 'truncated', reason: 'depth_limit' },
  { name: 'input', source: "name = input('Name: ')", expected: 'unsupported_input' },
  { name: 'missing_import', source: 'import requests', expected: 'import_error' },
  { name: 'syntax', source: 'def broken(:\n    pass', expected: 'syntax_error' },
  { name: 'one_line', source: 'x = 1', expected: 'ok' },
  { name: 'empty', source: '', expected: 'ok' },
  { name: 'no_loop', source: 'a = 3\nb = a + 2\nc = b * 4', expected: 'ok' },
  { name: 'mutable_history', source: 'items = [1]\nitems.append(2)\nitems[0] = 9\nfinal = items', expected: 'ok' },
  { name: 'long_repr', source: "items = list(range(1000))\ntext = 'a' * 2000\ncycle = []\ncycle.append(cycle)\ndone = True", expected: 'ok' },
  { name: 'stdout', source: "print('Hello')\nprint('x' * 10000)", expected: 'ok' },
  { name: 'finally_exception', source: 'def f():\n    try:\n        raise ValueError("bad")\n    finally:\n        x = 2\nf()', expected: 'runtime_error' },
];
