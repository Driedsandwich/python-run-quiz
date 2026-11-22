import assert from 'node:assert/strict';

// Test the rendered text and trace facts independently of the generator's ranking.
export function checkQuality(quiz, record, source) {
  const forbidden = /\bstep(?:s)?\b|\bline\s+events?\b|\bcall\s+events?\b|\bheader\b|\bcall\s*#\s*\d+|@\d+/gi;
  const counts = new Map();
  const bindingNames = new Set(source.split('\n').flatMap(line => {
    const target = line.trim().match(/^for\s+(.+?)\s+in\s/);
    return target ? target[1].match(/[_\p{ID_Start}][_\p{ID_Continue}]*/gu) ?? [] : [];
  }));
  let internalTerms = 0, trivialQuestions = 0;
  for (const q of quiz.questions) {
    internalTerms += ([q.prompt, ...q.choices].join('\n').match(forbidden) ?? []).length;
    counts.set(q.kind, (counts.get(q.kind) ?? 0) + 1);
    assert.deepEqual(q.choices, q.options, 'Backwards-compatible options alias');
    assert.equal(q.choices.length, 4);
    assert.equal(new Set(q.choices).size, 4);
    if (q.kind.endsWith('_count')) {
      if (Number(q.answer) <= 1) trivialQuestions++;
      assert.equal(q.kind, 'branch_count', 'Only meaningful branch counts are offered');
    } else if (q.target.name) {
      const at = record.trace[q.target.step];
      const values = new Set(record.trace.filter(s => s.callId === at.callId)
        .map(s => s.locals[q.target.name]).filter(v => v && !v.truncated).map(v => v.repr));
      if (values.size <= 1 || bindingNames.has(q.target.name)) trivialQuestions++;
    }
    // Every distractor carries a checkable record reference or a one-count offset.
    assert.equal(q.distractors.length, 3);
    for (const d of q.distractors) {
      assert.ok(q.choices.includes(d.value));
      if (d.basis === 'count_offset') {
        assert.ok([-1, 1].includes(d.offset));
        assert.equal(Number(d.value), Number(q.answer) + d.offset);
      } else if (d.basis === 'observed_count') {
        assert.equal(Number(d.value), record.trace.filter(s => s.event === 'line' && s.line === d.line).length);
      } else {
        const at = record.trace[d.step];
        assert.ok(at, 'Distractor observation exists');
        if (d.basis === 'other_return') assert.equal(at.returnValue.repr, d.value);
        else if (d.basis === 'other_branch') assert.equal(d.value, `The line \`${source.split('\n')[at.line - 1].trim()}\` (line ${at.line})`);
        else {
          const answerAt = record.trace[q.target.step];
          assert.equal(at.callId, answerAt.callId, 'State alternatives belong to the same invocation');
          const name = q.target.name ?? source.split('\n')[answerAt.line - 1].trim().match(/^return\s+([_\p{ID_Start}][_\p{ID_Continue}]*)/u)?.[1];
          assert.equal(at.locals[name]?.repr, d.value);
        }
      }
    }
  }
  const duplicateAnswers = quiz.questions.length - new Set(quiz.questions.map(q => q.answer)).size;
  assert.equal(duplicateAnswers, 0, 'Correct answers must not repeat across question types');
  const maxPerKind = Math.max(0, ...counts.values());
  assert.equal(internalTerms, 0, 'No internal terms in prompts or choices');
  assert.equal(trivialQuestions, 0, 'No single-use counts, constant states, or iteration bindings');
  assert.ok(maxPerKind <= 2, 'At most two questions per type');
  assert.equal(new Set(quiz.questions.map(q => q.prompt)).size, quiz.questions.length);
  if (quiz.questions.length < 5) assert.ok(quiz.reason, 'Reduced quizzes explain why');
  return { questions: quiz.questions.length, internalTerms, trivialQuestions, maxPerKind, duplicateAnswers };
}
