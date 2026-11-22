def mutate(items):
    alias = items
    items.append(4)
    items[0] = 9
    alias.pop()
    items.reverse()
    return items
