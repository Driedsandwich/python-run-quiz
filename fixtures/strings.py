def vowels(text):
    result = ''
    for letter in text.lower():
        if letter in 'aeiou':
            result += letter
    return result
