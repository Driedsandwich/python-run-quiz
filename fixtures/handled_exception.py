def safe_divide(items):
    values = []
    for item in items:
        try:
            values.append(12 // item)
        except ZeroDivisionError:
            values.append(-1)
    return values
