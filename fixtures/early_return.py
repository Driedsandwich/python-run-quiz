def f(n):
    total = 0
    for i in range(n):
        total += i
        if i == 4:
            return total
    return total
