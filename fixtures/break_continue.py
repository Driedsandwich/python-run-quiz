def skip_stop(n):
    total = 0
    for i in range(n):
        if i == 6:
            break
        if i % 2 == 0:
            continue
        total += i
    return total
