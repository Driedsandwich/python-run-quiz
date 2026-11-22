/** Deterministic questions from observed trace facts only. No AI or source execution. */
export function generateQuiz(record, { seed = 197, count = 5 } = {}) {
  const trace = record.trace ?? [];
  let randomState = (Number(seed) >>> 0) || 1;
  const random = () => {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 4294967296;
  };
  const shuffle = (values) => {
    const a = [...values];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const facts = [];
  const lineVisits = new Map();
  const functionCalls = new Map();
  const exceptions = new Map();
  const histories = new Map();
  const returns = [];
  const nearbyValues = (history, at, type) => {
    // Keep distinct states, then choose the nearest occurrences of each value.
    // Linear scan, bounded output; candidates per history are capped below.
    const distances = new Map();
    for (const h of history) {
      if (type && h.type !== type) continue;
      const distance = Math.abs(h.step - at);
      if (!distances.has(h.value) || distance < distances.get(h.value)) distances.set(h.value, distance);
    }
    return [...distances].sort((a, b) => a[1] - b[1]).slice(0, 4).map(([value]) => value);
  };
  const add = (kind, prompt, answer, target, evidenceSteps, pool = []) => {
    facts.push({ kind, prompt, answer, target, evidenceSteps, pool });
  };
  for (const step of trace) {
    if (step.event === 'call' && step.function !== '<module>') {
      const visits = functionCalls.get(step.functionId) ?? [];
      visits.push(step.step);
      functionCalls.set(step.functionId, visits);
    }
    if (step.event === 'exception') {
      const visits = exceptions.get(step.exception.type) ?? [];
      visits.push(step.step);
      exceptions.set(step.exception.type, visits);
    }
    if (step.event === 'line') {
      const visits = lineVisits.get(step.line) ?? [];
      visits.push(step.step);
      lineVisits.set(step.line, visits);
    }
    for (const [name, value] of Object.entries(step.locals)) {
      if (value.truncated || ['function', 'module'].includes(value.type) || name === '__name__') continue;
      const key = `${step.functionId}:${name}`;
      const history = histories.get(key) ?? [];
      history.push({ step: step.step, value: value.repr, type: value.type });
      histories.set(key, history);
    }
    if (step.event === 'return' && step.returnKind === 'return' && step.function !== '<module>' && !step.returnValue.truncated) {
      returns.push(step);
    }
  }
  for (const [line, visits] of lineVisits) {
    const n = visits.length;
    add('line_count', `How many line events occurred at line ${line} in this recorded run?`, String(n),
      { line }, visits, [String(n - 1), String(n + 1), String(n + 2)]);
  }
  for (const [functionId, visits] of functionCalls) {
    const n = visits.length;
    add('call_count', `How many call events occurred for ${functionId} in this recorded run?`, String(n),
      { functionId }, visits, [String(n - 1), String(n + 1), String(n + 2)]);
  }
  for (const [exceptionType, visits] of exceptions) {
    const n = visits.length;
    add('exception_count', `How many ${exceptionType} exception events were recorded (including propagation between frames)?`, String(n),
      { exceptionType }, visits, [String(n - 1), String(n + 1), String(n + 2)]);
  }
  for (const step of returns) {
    const neighbors = returns.filter(s => s.functionId === step.functionId && s !== step)
      .sort((a, b) => Math.abs(a.step - step.step) - Math.abs(b.step - step.step));
    add('return_value', `What value did ${step.function} call #${step.invocation} return at step ${step.step}?`,
      step.returnValue.repr, { step: step.step }, [step.step],
      [...neighbors.filter(s => s.returnValue.type === step.returnValue.type).map(s => s.returnValue.repr),
        ...Object.values(step.locals).filter(v => !v.truncated && v.type === step.returnValue.type).map(v => v.repr)]);
  }
  for (const [key, history] of histories) {
    const name = key.slice(key.lastIndexOf(':') + 1);
    // Sampling candidates bounds quiz cost even for a 100,000-step trace.
    const stride = Math.max(1, Math.ceil(history.length / 32));
    for (let i = 0; i < history.length; i += stride) {
      const h = history[i], step = trace[h.step];
      if (step.event !== 'line') continue;
      const nearby = nearbyValues(history, h.step, h.type);
      const kind = h.type === 'list' ? 'list_value' : 'local_value';
      add(kind, `Before line ${step.line} at step ${step.step} (${step.function} call #${step.invocation}), what was ${name}?`,
        h.value, { step: step.step, name }, [step.step], nearby);
    }
  }
  // Only claim an iteration ended when an observed body returns to its header.
  // Break/return exits are deliberately excluded from this question type.
  const byCall = new Map();
  for (const step of trace) {
    if (step.event !== 'line') continue;
    const own = byCall.get(step.callId) ?? [];
    own.push(step);
    byCall.set(step.callId, own);
  }
  for (const own of byCall.values()) {
    for (const loop of record.structure?.loops ?? []) {
      let iteration = 0, entered = false, used = 0;
      for (const step of own) {
        if (used >= 32) break;
        if (step.line === loop.firstBodyLine && step.line !== loop.header) entered = true;
        if (step.line === loop.header && entered) {
          iteration++; entered = false; used++;
          for (const [name, value] of Object.entries(step.locals)) {
            if (value.truncated || !['int', 'float', 'list', 'str'].includes(value.type)) continue;
            const history = histories.get(`${step.functionId}:${name}`) ?? [];
            const nearby = nearbyValues(history, step.step, value.type);
            add('loop_end', `After completed iteration ${iteration} of the loop at line ${loop.header}, on returning to its header (call #${step.invocation}), what was ${name}?`,
              value.repr, { step: step.step, name, header: loop.header, iteration, callId: step.callId }, [step.step], nearby);
          }
        }
      }
    }
  }
  const usable = facts.map(fact => {
    const wrong = [...new Set(fact.pool)].filter(x => x !== fact.answer);
    // Only counts use synthetic off-by-one/two choices. Every value choice
    // above was actually observed for this variable/function in this trace.
    if (wrong.length < 3) return null;
    return { ...fact, options: shuffle([fact.answer, ...wrong.slice(0, 3)]) };
  }).filter(Boolean);
  // Prefer variety, then fill with distinct facts. No duplicate padding to five.
  const candidates = shuffle(usable);
  const selected = [], kinds = new Set();
  for (const fact of candidates) {
    if (!kinds.has(fact.kind) && selected.length < count) {
      kinds.add(fact.kind); selected.push(fact);
    }
  }
  for (const fact of candidates) {
    if (selected.length >= count) break;
    if (!selected.includes(fact)) selected.push(fact);
  }
  const questions = selected.map((fact, i) => {
    const { pool, evidenceSteps, ...rest } = fact;
    const anchor = evidenceSteps.at(-1);
    return { id: `q${i + 1}`, ...rest, correctIndex: fact.options.indexOf(fact.answer),
      evidence: { steps: evidenceSteps, lines: [...new Set(evidenceSteps.map(s => trace[s].line))] },
      replay: { start: Math.max(0, anchor - 3), end: Math.min(trace.length - 1, anchor + 3) },
    };
  });
  return { schemaVersion: 1, seed, questions,
    reason: questions.length < count ? `Only ${questions.length} distinct questions with four choices could be supported by this trace.` : null,
    partialTrace: record.status !== 'ok' };
}

/** Grade by question id; missed answers include the immutable replay slice. */
export function gradeQuiz(quiz, answers, record) {
  const results = quiz.questions.map(q => {
    const correct = answers[q.id] === q.correctIndex;
    return { id: q.id, correct, answer: q.answer, correctIndex: q.correctIndex,
      evidence: q.evidence, replay: q.replay,
      replaySteps: correct ? [] : record.trace.slice(q.replay.start, q.replay.end + 1) };
  });
  return { correct: results.filter(r => r.correct).length, total: results.length, results };
}
