def running_total(xs):
    total = 0
    for i, x in enumerate(xs):
        if x % 2 == 0:
            total += x
        else:
            total -= 1
    return total

running_total([3, 4, 7, 10])
