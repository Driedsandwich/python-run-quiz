def classify(items):
    result = []
    for x in items:
        if x < 0:
            result.append('negative')
        elif x == 0:
            result.append('zero')
        else:
            result.append('positive')
    return result
