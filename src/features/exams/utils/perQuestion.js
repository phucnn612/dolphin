/**
 * Remembers the result of `check` for each question. An edited question is always a new object, so
 * its result is worked out again; the others, and their results, stay the same objects.
 */
export function perQuestion(check) {
    const known = new WeakMap();
    return question => {
        if (!known.has(question)) known.set(question, check(question));
        return known.get(question);
    };
}
