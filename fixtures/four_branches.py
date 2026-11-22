def routes(xs):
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
