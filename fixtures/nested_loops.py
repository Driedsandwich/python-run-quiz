def grid(n):
    total = 0
    for row in range(n):
        for col in range(2):
            total += row * 2 + col
    return total
