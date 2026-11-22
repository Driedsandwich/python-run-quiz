export const qualitySamples = [
  { name: 'running_total', source: `def running_total(xs):
    total = 0
    for i, x in enumerate(xs):
        if x % 2 == 0:
            total += x
        else:
            total -= 1
    return total

running_total([3, 4, 7, 10])
` },
  { name: 'four_branches', entry: 'routes', args: [[0, 1, 2, 3, 0, 1, 2, 3]], source: `def routes(xs):
    total = 0
    for x in xs:
        if x == 0:
            total += 2
        elif x == 1:
            total += 3
        elif x == 2:
            total -= 1
        else:
            total += 5
    return total
` },
  { name: 'constants_and_elements', entry: 'f', args: [[3, 4, 7, 10]], source: `def f(xs):
    fixed = 42
    for i, x in enumerate(xs):
        y = x
    return fixed
` },
  { name: 'repeated_arguments', source: `def f(n):
    total = 0
    for i in range(n):
        total += i
    return total
f(5)
f(5)
` },
  { name: 'early_return', entry: 'f', args: [8], source: `def f(n):
    total = 0
    for i in range(n):
        total += i
        if i == 4:
            return total
    return total
` },
  { name: 'same_line_loop', source: 'total = 0\nfor i in range(6): total += i\nresult = total\n' },
  { name: 'unicode_elements', entry: 'f', args: [[3, 4, 7, 10]], source: `def f(xs):
    for 項目 in xs:
        写し = 項目
    return 42
` },
  { name: 'repeated_values', entry: 'f', args: [], source: `def f():
    total = 0
    for x in [1, 1, 0, 0, 2, 3]:
        total += x
    return total
` },
];
