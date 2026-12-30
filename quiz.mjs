/** Questions use source text for labels and recorded observations for every answer. */
export function generateQuiz(record, { seed = 197, count = 5, source = '' } = {}) {
  const trace = record.trace ?? [];
  const lines = source.split(/\r\n?|\n/);
  const code = line => (lines[line - 1] ?? '').trim();
  const quote = line => `\`${code(line)}\` (line ${line})`;
  const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
  const readable = v => v && !v.truncated && !['function', 'module'].includes(v.type);
  const loops = record.structure?.loops ?? [];
  const branches = record.structure?.branches ?? [];
  const statements = record.structure?.statementLines && new Set(record.structure.statementLines);
  // A lambda frame can revisit the line that defined it without rerunning the statement.
  const isStatement = step => !statements || (statements.has(step.line) && !/(^|\.)<lambda>$/.test(step.function));
  // Older recordings have no parsed label. Leave quoted text in their source intact.
  const loopLabel = loop => loop.label ?? code(loop.header).replace(/("""|'''|"|')(?:\\.|[^\\])*?\1|:\s*(?:#.*)?$/g,
    (part, quote) => quote ? part : '');
  // Keep line numbers when the headers differ only in spacing.
  const visibleLoopLabel = label => label.replace(/[ \t]+/g, ' ');
  const loopLabelCounts = new Map();
  for (const loop of loops) {
    const label = visibleLoopLabel(loopLabel(loop));
    loopLabelCounts.set(label, (loopLabelCounts.get(label) ?? 0) + 1);
  }
  const loopText = loop => {
    const label = loopLabel(loop);
    const location = loopLabelCounts.get(visibleLoopLabel(label)) > 1 ? ` (line ${loop.header})` : '';
    return `\`${label}\`${location}`;
  };
  // Use the parser's scoped bindings when available. Older recordings
  // have only source text for identifying simple loop targets and aliases.
  const scopedBindings = record.structure?.bindings;
  const legacyBindings = new Set(scopedBindings ? [] : loops.flatMap(loop => {
    const match = code(loop.header).match(/^for\s+(.+?)\s+in\s/);
    return match ? match[1].match(/[_\p{ID_Start}][_\p{ID_Continue}]*/gu) ?? [] : [];
  }));
  // Direct aliases of a loop element/counter are equally trivial.
  const copies = scopedBindings ? [] : lines.map(line => line.trim().match(/^([_\p{ID_Start}][_\p{ID_Continue}]*)\s*=\s*([_\p{ID_Start}][_\p{ID_Continue}]*)\s*(?:#.*)?$/u)).filter(Boolean);
  for (let changed = true; changed;) {
    changed = false;
    for (const [, name, value] of copies) if (legacyBindings.has(value) && !legacyBindings.has(name)) { legacyBindings.add(name); changed = true; }
  }
  const outerLoops = loops.filter(loop => !loops.some(other => other !== loop &&
    other.header < loop.header && loop.header <= other.bodyEnd));
  const indentation = (line = '') => {
    let column = 0;
    for (const char of line.match(/^[ \t\f]*/)[0]) {
      if (char === '\f') column = 0;
      else if (char === '\t') column += 8 - column % 8;
      else column++;
    }
    return column;
  };
  const loopsWithElse = new Set(outerLoops.filter(loop => {
    if (loop.hasElse !== undefined) return loop.hasElse;
    // Older records lack the AST flag. Check the next code line's Python indentation.
    let next = loop.bodyEnd;
    while (next < lines.length && /^\s*(?:#|$)/.test(lines[next])) next++;
    return /^\s*else(?=[: \t\f\\]|$)/.test(lines[next] ?? '') &&
      indentation(lines[next]) === indentation(lines[loop.header - 1]);
  }));
  let randomState = (Number(seed) >>> 0) || 1;
  const random = () => {
    randomState ^= randomState << 13; randomState ^= randomState >>> 17; randomState ^= randomState << 5;
    return (randomState >>> 0) / 4294967296;
  };
  const shuffle = values => {
    const a = [...values];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const byCall = new Map(), lineVisits = new Map(), returnPools = new Map(), returnPositions = new Map();
  for (const step of trace) {
    if (!byCall.has(step.callId)) byCall.set(step.callId, { steps: [], lines: [], histories: new Map() });
    const call = byCall.get(step.callId);
    call.steps.push(step);
    if (step.event === 'return' && step.returnKind === 'return' && readable(step.returnValue)) {
      const key = `${step.functionId}:${step.returnValue.type}`;
      const pool = returnPools.get(key) ?? [];
      returnPositions.set(step.step, pool.length);
      pool.push({ value: step.returnValue.repr, step: step.step, basis: 'other_return' });
      returnPools.set(key, pool);
    }
    if (step.event === 'line') {
      call.lines.push(step);
      if (isStatement(step)) {
        const visits = lineVisits.get(step.line) ?? [];
        visits.push(step.step); lineVisits.set(step.line, visits);
      }
    }
    for (const [name, value] of Object.entries(step.locals)) {
      if (!readable(value) || name === '__name__') continue;
      const history = call.histories.get(name) ?? [];
      // Store transitions, not repeated identical snapshots.
      if (history.at(-1)?.value !== value.repr || history.at(-1)?.type !== value.type)
        history.push({ step: step.step, value: value.repr, type: value.type });
      call.histories.set(name, history);
    }
  }
  const contexts = new Map(), functionOccurrences = new Map(), definitions = new Map();
  const displayName = step => step.function.replaceAll('.<locals>.', '.');
  for (const call of byCall.values()) {
    const first = call.steps[0], id = first.functionId;
    functionOccurrences.set(id, (functionOccurrences.get(id) ?? 0) + 1);
    call.args = Object.entries(first.locals).filter(([name, v]) => name !== '__name__' && readable(v));
    // Index the values a learner can see. A prompt may omit a truncated
    // argument, so equality of the complete argument lists is insufficient.
    call.matches = call.args.map(([name, value]) => {
      const key = JSON.stringify([id, name, value.repr]);
      if (!contexts.has(key)) contexts.set(key, []);
      const matches = contexts.get(key);
      matches.push(call);
      return matches;
    });
    const name = displayName(first);
    if (!definitions.has(name)) definitions.set(name, new Set());
    definitions.get(name).add(id);
  }
  for (const call of byCall.values()) {
    const first = call.steps[0];
    const args = call.args;
    const name = displayName(first);
    const location = definitions.get(name).size > 1 ? ` defined on line ${first.line}` : '';
    call.label = first.function === '<module>' ? 'this run' :
      `\`${name}\`${location}${functionOccurrences.get(first.functionId) > 1 && args.length ?
        ` starting with ${args.map(([n, v]) => `\`${n} = ${v.repr}\``).join(', ')}` : ''}`;
  }
  const facts = [], redundant = new Set();
  const rejected = { insufficientChoices: 0, ambiguousContext: 0 };
  const entryFacts = [];
  const nearby = (call, name, step, type) => [...(call.histories.get(name) ?? [])]
    .filter(h => h.type === type).sort((a, b) => Math.abs(a.step - step) - Math.abs(b.step - step))
    .map(h => ({ value: h.value, step: h.step, basis: h.step < step ? 'earlier_state' : 'later_state' }));
  const add = (kind, prompt, answer, target, evidenceSteps, pool, score = 0, replay) => {
    if (!source) return;
    const distinct = new Map();
    for (const item of pool) if (item.value !== answer && !distinct.has(item.value)) distinct.set(item.value, item);
    const alternatives = [...distinct.values()];
    if (alternatives.length < 3) { rejected.insufficientChoices++; return; }
    const fact = { kind, prompt, answer, target, evidenceSteps, alternatives: alternatives.slice(0, 3), score,
      replay: replay ?? { start: Math.max(0, evidenceSteps[0] - 1), end: Math.min(trace.length - 1, evidenceSteps.at(-1) + 1) } };
    facts.push(fact);
    return fact;
  };
  // Only repeated executable statements inside branches: never loop tests, definitions,
  // initializers, or one-time lines. Counts concern exactly the recorded portion.
  const branchLines = new Set();
  for (const branch of branches) {
    for (let line = branch.trueLine; line <= branch.endLine; line++) {
      if (lineVisits.has(line) && code(line) && !/^(?:if|elif|else|for|while|def|class|try|except|finally)\b/.test(code(line)))
        branchLines.add(line);
    }
  }
  const observedCounts = [...lineVisits].filter(([line]) => !loops.some(loop => loop.header === line))
    .map(([line, visits]) => ({ value: String(visits.length), line, basis: 'observed_count' }));
  for (const line of branchLines) {
    const visits = lineVisits.get(line), n = visits.length;
    if (n <= 1) continue;
    add('branch_count', `How many times did the line ${quote(line)} run${record.status === 'ok' ? '' : ' in the recorded part of this run'}?`, String(n), { line }, visits,
      [{ value: String(n - 1), basis: 'count_offset', offset: -1 },
        { value: String(n + 1), basis: 'count_offset', offset: 1 },
        ...[...observedCounts].sort((a, b) => Math.abs(Number(a.value) - n) - Math.abs(Number(b.value) - n))], 60,
      { start: Math.max(0, visits.at(-1) - 3), end: Math.min(trace.length - 1, visits.at(-1) + 3) });
  }
  for (const call of byCall.values()) {
    const first = call.steps[0];
    // Start with the rarest displayed argument, then check the rest.
    const matches = call.matches.reduce((a, b) => !a || b.length < a.length ? b : a, null);
    const ambiguous = matches ? matches.some(other => other !== call && call.args.every(
      ([name, value]) => other.steps[0].locals[name]?.repr === value.repr)) :
      functionOccurrences.get(first.functionId) > 1;
    if (ambiguous) { rejected.ambiguousContext++; continue; }
    const scope = first.function === '<module>' ? 0 : first.line;
    const bindings = scopedBindings ? new Set(scopedBindings[scope] ?? []) : legacyBindings;
    const changed = name => !bindings.has(name) && new Set((call.histories.get(name) ?? []).map(h => h.value)).size > 1;
    const own = call.lines;
    const repeatedLineMatches = (pass, line, matches) => {
      if (pass.lineCounts.get(line) === 1) return true;
      for (let i = pass.startIndex + 1; i < pass.endIndex; i++) {
        if (own[i].line === line && !matches(own[i])) return false;
      }
      return true;
    };
    const lastChangedSteps = new Map();
    const unchangedThroughReturn = (name, step) => {
      if (!lastChangedSteps.has(name)) {
        const final = call.steps.at(-1);
        const last = final.locals[name];
        const different = final.returnKind === 'return' && readable(last) ? call.steps.findLast(s => {
          const value = s.locals[name];
          return !readable(value) || value.type !== last.type || value.repr !== last.repr;
        }) : final;
        lastChangedSteps.set(name, different?.step ?? -1);
      }
      return lastChangedSteps.get(name) < step.step;
    };
    const completed = [];
    const afterLoopFacts = [];
    for (const loop of outerLoops) {
      if (loop.firstBodyLine === loop.header || !/^(for|while)\b.*:\s*(#.*)?$/.test(code(loop.header))) continue;
      let entered = false, start = null, startIndex = 0, iteration = 0;
      const passes = [];
      for (let i = 0; i < own.length; i++) {
        const step = own[i];
        if (step.line >= loop.firstBodyLine && step.line <= loop.bodyEnd && start) entered = true;
        if (step.line === loop.header) {
          if (entered && start) {
            iteration++;
            const lineCounts = new Map();
            for (let j = startIndex + 1; j < i; j++) {
              const line = own[j].line;
              lineCounts.set(line, (lineCounts.get(line) ?? 0) + 1);
            }
            passes.push({ start, end: step, startIndex, endIndex: i, iteration, lineCounts });
          }
          entered = false; start = step; startIndex = i;
        } else if (step.line < loop.header || step.line > loop.bodyEnd) {
          // Break/return exits do not prove a completed pass.
          if (start && !entered && passes.length) {
            const last = passes.at(-1);
            if (last.end === start) {
              for (const [name, value] of Object.entries(step.locals)) {
                // An else suite can change this value before the loop is finished.
                if (loopsWithElse.has(loop) && !unchangedThroughReturn(name, step)) continue;
                if (!readable(value) || !changed(name) || !passes.some(p =>
                  p.start.locals[name]?.repr !== p.end.locals[name]?.repr)) continue;
                const fact = add('after_loop', `After the loop ${loopText(loop)} finished in ${call.label}, what was \`${name}\`?`,
                  value.repr, { step: step.step, name, header: loop.header, callId: step.callId }, [step.step],
                  nearby(call, name, step.step, value.type), 55,
                  { start: last.start.step, end: step.step });
                if (fact) afterLoopFacts.push(fact);
              }
            }
          }
          start = null; entered = false;
        }
      }
      // Prefer unique values on central passes; keep a bounded number of candidates.
      for (const pass of passes) completed.push({ ...pass, loop });
      const names = new Set(passes.flatMap(p => Object.keys(p.end.locals)));
      for (const name of names) {
        if (!changed(name)) continue;
        const eligible = passes.filter(p => readable(p.end.locals[name]) &&
          p.start.locals[name]?.repr !== p.end.locals[name]?.repr);
        const frequency = new Map();
        for (const p of eligible) {
          const v = p.end.locals[name].repr; frequency.set(v, (frequency.get(v) ?? 0) + 1);
        }
        const rank = p => (frequency.get(p.end.locals[name].repr) === 1 ? 10 : 0) -
          Math.abs(p.iteration - (passes.length + 1) / 2) / Math.max(1, passes.length);
        // Lower-priority replacement facts: actual body entry, after loop bindings.
        // Use only when distinct answers would otherwise reduce the original quiz.
        for (const pass of eligible.slice(0, 32)) {
          const entry = own[pass.startIndex + 1];
          const value = entry?.locals[name];
          if (!readable(value)) continue;
          const before = facts.length;
          add('loop_start', `At the start of the ${ordinal(pass.iteration)} pass through the loop ${loopText(loop)} in ${call.label}, what was \`${name}\`?`,
            value.repr, { step: entry.step, name, header: loop.header, iteration: pass.iteration, callId: entry.callId }, [entry.step],
            nearby(call, name, entry.step, value.type), 40 + rank(pass), { start: pass.start.step, end: pass.end.step });
          if (facts.length > before) entryFacts.push(facts.pop());
        }
        for (const pass of eligible.sort((a, b) => rank(b) - rank(a)).slice(0, 32)) {
          const step = pass.end, value = step.locals[name];
          add(value.type === 'list' ? 'list_value' : 'loop_end', `At the end of the ${ordinal(pass.iteration)} pass through the loop ${loopText(loop)} in ${call.label}, what was \`${name}\`?`,
            value.repr, { step: step.step, name, header: loop.header, iteration: pass.iteration, callId: step.callId }, [step.step],
            nearby(call, name, step.step, value.type), 90 + rank(pass), { start: pass.start.step, end: step.step });
        }
      }
    }
    // Four-way branch questions require four distinct observed alternatives.
    // A binary condition alone cannot supply four honest, distinct answers.
    const elifLines = new Set(branches.map(b => b.falseLine).filter(line => /^elif\b/.test(code(line))));
    for (const branch of branches.filter(b => !elifLines.has(b.header))) {
      const arms = [], chain = [branch];
      let current = branch;
      while (current) {
        arms.push(current.trueLine);
        if (!current.falseLine) break;
        const next = branches.find(b => b.header === current.falseLine);
        if (next && /^elif\b/.test(code(next.header))) { chain.push(next); current = next; }
        else { arms.push(current.falseLine); break; }
      }
      const outcomes = [];
      for (let i = 0; i < own.length; i++) {
        if (own[i].line !== branch.header) continue;
        let j = i + 1;
        while (j < own.length && chain.some(b => b.header === own[j].line)) j++;
        if (j < own.length && arms.includes(own[j].line))
          outcomes.push({ decision: own[i], chosen: own[j], value: `The line ${quote(own[j].line)}` });
      }
      const chosenLines = new Map(outcomes.map(({ decision, chosen }) => [decision.step, chosen.line]));
      for (const outcome of outcomes.slice(0, 32)) {
        const pass = completed.find(p => p.start.step < outcome.decision.step && outcome.decision.step < p.end.step);
        if (!pass || !repeatedLineMatches(pass, branch.header,
          step => chosenLines.get(step.step) === outcome.chosen.line)) continue;
        add('branch_choice', `For the condition ${quote(branch.header)}, which branch ran on the ${ordinal(pass.iteration)} pass through the loop ${loopText(pass.loop)} in ${call.label}?`,
          outcome.value, { step: outcome.chosen.step, decisionStep: outcome.decision.step, branch: branch.header,
            header: pass.loop.header, iteration: pass.iteration, callId: outcome.chosen.callId, line: outcome.chosen.line },
          [outcome.decision.step, outcome.chosen.step], outcomes.map(o => ({ value: o.value, step: o.chosen.step, basis: 'other_branch' })),
          80 - Math.abs(pass.iteration - (completed.length + 1) / 2), { start: pass.start.step, end: pass.end.step });
      }
    }
    // Mutated list contents before an unambiguous line; an unchanged input list is excluded.
    for (const [name, history] of call.histories) {
      if (!changed(name) || !history.some(h => h.type === 'list')) continue;
      for (const h of history.slice(1, 33)) {
        const step = trace[h.step];
        if (h.type !== 'list' || step.event !== 'line' || !isStatement(step)) continue;
        const pass = completed.find(p => p.start.step < step.step && step.step < p.end.step);
        if (pass) {
          if (!repeatedLineMatches(pass, step.line, visit => {
            const value = visit.locals[name];
            return readable(value) && value.type === h.type && value.repr === h.value;
          })) continue;
        } else if (own.filter(s => s.line === step.line).length !== 1) continue;
        add('list_value', `Before the line ${quote(step.line)}${pass ? ` on the ${ordinal(pass.iteration)} pass through the loop ${loopText(pass.loop)}` : ''} in ${call.label}, what did \`${name}\` contain?`,
          h.value, { step: step.step, name, ...(pass ? { header: pass.loop.header, iteration: pass.iteration, callId: step.callId } : {}) }, [step.step],
          nearby(call, name, step.step, h.type), 70 - Math.abs(history.indexOf(h) - history.length / 2));
      }
    }
    for (const step of call.steps.filter(s => s.event === 'return' && s.returnKind === 'return' && s.function !== '<module>')) {
      const value = step.returnValue;
      if (!readable(value)) continue;
      const returnedName = code(step.line).match(/^return\s+([_\p{ID_Start}][_\p{ID_Continue}]*)\s*(?:#.*)?$/u)?.[1];
      // Skip literal/unchanged-parameter returns, and never mix unrelated local values.
      const returnExpression = code(step.line).replace(/^return\s+/, '').replace(/#.*$/, '').trim();
      if (!/^return\b/.test(code(step.line)) || /^(?:None|True|False|[-+]?\d+(?:\.\d+)?|['"])/.test(returnExpression)) continue;
      if (returnedName && readable(call.steps[0].locals[returnedName]) && !changed(returnedName)) continue;
      const pool = returnedName ? nearby(call, returnedName, step.step, value.type) : [];
      const otherReturns = returnPools.get(`${step.functionId}:${value.type}`) ?? [];
      const position = returnPositions.get(step.step);
      // Nearby returns are sampled in bounded time, even with many distinct calls.
      for (let distance = 1; distance <= 32; distance++) {
        if (otherReturns[position - distance]) pool.push(otherReturns[position - distance]);
        if (otherReturns[position + distance]) pool.push(otherReturns[position + distance]);
      }
      if (returnedName && !changed(returnedName) && pool.every(p => p.value === value.repr)) continue;
      const returned = add('return_value', functionOccurrences.get(step.functionId) === 1 ? `What value did ${call.label} return?` : `For ${call.label}, what value was returned?`, value.repr, { step: step.step }, [step.step], pool, 85);
      if (returned && returnedName) {
        // A direct return reads the local from the line snapshot without changing it.
        for (const fact of afterLoopFacts) {
          if (fact.target.step === step.step - 1 && fact.target.name === returnedName && fact.answer === returned.answer)
            redundant.add(fact);
        }
      }
    }
  }
  // Highest-quality representative of each type first, then at most a second per type.
  // Seed only breaks equal-score ties and shuffles choices, not educational priority.
  const candidates = shuffle(facts).filter(fact => !redundant.has(fact)).sort((a, b) => b.score - a.score);
  const selected = [], kinds = new Map(), prompts = new Set(), answers = new Set();
  const capacity = new Map();
  for (const fact of candidates) capacity.set(fact.kind, (capacity.get(fact.kind) ?? 0) + 1);
  const desired = Math.min(count, [...capacity.values()].reduce((n, size) => n + Math.min(2, size), 0));
  const duplicateFacts = new Set();
  const choose = fact => {
    kinds.set(fact.kind, (kinds.get(fact.kind) ?? 0) + 1);
    prompts.add(fact.prompt); answers.add(fact.answer); selected.push(fact);
  };
  for (const cap of [1, 2]) for (const fact of candidates) {
    if (selected.length >= count) break;
    if ((kinds.get(fact.kind) ?? 0) >= cap || prompts.has(fact.prompt)) continue;
    if (answers.has(fact.answer)) { duplicateFacts.add(fact); continue; }
    choose(fact);
  }
  for (const fact of shuffle(entryFacts).sort((a, b) => b.score - a.score)) {
    if (selected.length >= desired) break;
    if ((kinds.get(fact.kind) ?? 0) >= 2 || prompts.has(fact.prompt)) continue;
    if (answers.has(fact.answer)) { duplicateFacts.add(fact); continue; }
    choose(fact);
  }
  rejected.duplicateAnswer = duplicateFacts.size;
  rejected.sameObservation = redundant.size;
  const questions = selected.map((fact, i) => {
    const { alternatives, evidenceSteps, score, ...rest } = fact;
    const choices = shuffle([fact.answer, ...alternatives.map(p => p.value)]);
    return { id: `q${i + 1}`, ...rest, choices, options: choices, correctIndex: choices.indexOf(fact.answer),
      distractors: alternatives,
      evidence: { steps: evidenceSteps, lines: [...new Set(evidenceSteps.map(s => trace[s].line))] } };
  });
  return { schemaVersion: 1, seed, questions,
    reason: questions.length < count ? (!source ? 'Source text is required to describe the code.' :
      `Only ${questions.length} questions qualify: trivial or ambiguous facts are excluded, each question needs four distinct supported choices, each type is limited to two, and correct answers cannot repeat.`) : null,
    selection: { requested: count, available: candidates.length + entryFacts.length, selected: questions.length, maxPerKind: 2, rejected },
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
