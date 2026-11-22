def outer(n):
    offset = 2
    def inner(x):
        return x + offset
    first = inner(n)
    second = inner(first)
    return second
