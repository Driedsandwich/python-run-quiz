def find(items):
    found = -1
    for item in items:
        if item % 2 == 0:
            found = item
            break
    else:
        found = 99
    return found
