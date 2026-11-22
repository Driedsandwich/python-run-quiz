import math
def roots(n):
    values = []
    for i in range(n):
        values.append(math.isqrt(i * 10))
    return values
