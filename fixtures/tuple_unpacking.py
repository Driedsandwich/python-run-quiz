def swap(a, b):
    before = (a, b)
    a, b = b, a
    difference = a - b
    return (a, b, difference)
