def running_sum(n):
    total = 0
    values = []
    for i in range(n):
        total += i
        values.append(total)
    return total
