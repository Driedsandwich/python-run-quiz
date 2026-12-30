import { QuizWorkerClient } from './client.mjs';
import { gradeQuiz } from './quiz.mjs';

const $ = id => document.getElementById(id);
document.title = `${$('brand-name').textContent} — ${document.title}`;
const client = new QuizWorkerClient();
const sample = `def running_total(xs):
    total = 0
    for i, x in enumerate(xs):
        if x % 2 == 0:
            total += x
        else:
            total -= 1
    return total

running_total([3, 4, 7, 10])`;
let session = null;
let source = '';
let current = 0;
let answers = {};
let replayIndex = 0;
let busy = false;
let runNumber = 0;
let replaySteps = [];
let trail = [];

const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Backticks inside a quoted Python string are part of the value.
// A displayed source line can also end before the Python string closes.
const rich = text => text.split(/(`(?:[^'"`#]|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|#[^`]*)*`|`[^`]*`)/g)
  .map((part, i) => i % 2 ? `<code>${escape(part.slice(1, -1))}</code>` : escape(part)).join('');
const describeSpaces = value => {
  const runs = [...value.matchAll(/ {2,}/g)];
  if (!runs.length) return value;
  // Keep descriptions outside the value so literal text cannot look like a space marker.
  const descriptions = runs.map(run => `${run[0].length} spaces at character ${[...value.slice(0, run.index)].length + 1}`);
  return `${value} (${descriptions.join(', ')})`;
};
const announce = text => { $('status').textContent = text; };
const focus = element => element.focus({ preventScroll: true });
const functionName = name => name === '<module>' ? 'your code' : name.replaceAll('.<locals>.', '.');
function screen(name) {
  for (const id of ['entry', 'quiz', 'result']) $(`${id}-screen`).hidden = id !== name;
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function syntax(line) {
  const pattern = /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:def|return|for|in|if|else|elif|while|break|continue|import|from|as|True|False|None|and|or|not|try|except|class|pass|with|yield|raise)\b|\b\d+(?:\.\d+)?\b)/g;
  return line.split(pattern).map((part, i) => {
    if (i % 2 === 0) return escape(part);
    const type = part.startsWith('#') ? 'comment' : /^["']/.test(part) ? 'string' : /^\d/.test(part) ? 'number' : 'keyword';
    return `<span class="syntax-${type}">${escape(part)}</span>`;
  }).join('');
}
function renderCode(element, code, line = null) {
  element.innerHTML = code.trimEnd().split('\n').map((text, i) => `<div class="code-line${i + 1 === line ? ' current' : ''}" data-line="${i + 1}"${i + 1 === line ? ' aria-current="step"' : ''}><span class="line-number" aria-hidden="true">${i + 1}</span><span class="code-text">${syntax(text) || ' '}</span></div>`).join('');
  if (line) {
    const selected = element.querySelector('.current');
    if (selected) element.scrollTop = Math.max(0, selected.offsetTop - element.offsetTop - element.clientHeight / 2);
  }
}
function error(message) {
  $('entry-error').textContent = message;
  $('entry-error').hidden = false;
  $('source').setAttribute('aria-invalid', 'true');
  focus($('source'));
}
function loading(value) {
  busy = value;
  $('running-state').hidden = !value;
  $('code-form').setAttribute('aria-busy', String(value));
  $('quiz-me').disabled = value;
  $('try-sample').disabled = value;
  $('source').readOnly = value;
  $('quiz-me').textContent = value ? 'Running Python…' : 'Quiz me →';
  if (value) $('stop-running').focus();
}
function executionError(record) {
  const detail = record.message ? ` ${record.message}` : '';
  if (record.status === 'syntax_error') return `Python could not read this code.${detail} Check the syntax, then choose Quiz me.`;
  if (record.status === 'unsupported_input') return 'This code asks for typed input. Replace input() with a value, then choose Quiz me.';
  if (record.status === 'import_error') return `A required module is not available here.${detail} Use Python’s included modules, then choose Quiz me.`;
  if (record.status === 'truncated') return 'This run reached its limit. Use a shorter loop or smaller input, then choose Quiz me.';
  return `The code stopped before it finished.${detail} Fix the error, then choose Quiz me.`;
}
async function run(code) {
  if (busy) return;
  $('entry-error').hidden = true;
  $('source').removeAttribute('aria-invalid');
  if (!code.trim()) { error('Add Python code first, or choose Try the sample.'); return; }
  source = code;
  const token = ++runNumber;
  loading(true);
  announce('Running Python on this device. You can stop the run.');
  try {
    const result = await client.run({ source: code });
    if (token !== runNumber) return;
    loading(false);
    if (result.record.status !== 'ok') { error(executionError(result.record)); return; }
    if (!result.quiz.questions.length) {
      error('This run did not produce enough changing values for a quiz. Include a function call and a loop, or choose Try the sample.');
      return;
    }
    session = result;
    answers = {};
    current = 0;
    screen('quiz');
    renderQuestion();
  } catch (cause) {
    if (token !== runNumber) return;
    loading(false);
    if (/deadline|timed out/.test(cause.message)) error('The run took too long. Shorten the code or its input, then choose Quiz me.');
    else error('Python could not start. Reload this page from the local server, then try again.');
  }
}
function questionText(q) {
  const at = session.record.trace[q.target.step];
  const uniqueCall = at && new Set(session.record.trace.filter(s => s.functionId === at.functionId).map(s => s.callId)).size === 1;
  if (uniqueCall && ['loop_start', 'loop_end'].includes(q.kind)) {
    const location = session.record.structure.loops.length > 1 ? ` of the loop on line ${q.target.header}` : '';
    return `What is \`${q.target.name}\` at the ${q.kind === 'loop_start' ? 'start' : 'end'} of iteration ${q.target.iteration}${location}?`;
  }
  return q.prompt;
}
function renderQuestion() {
  const { questions } = session.quiz;
  const q = questions[current];
  $('question-badge').textContent = `Question ${current + 1} of ${questions.length}`;
  $('progress').innerHTML = questions.map((item, i) => {
    const answered = Object.hasOwn(answers, item.id);
    const correct = answers[item.id] === item.correctIndex;
    return `<li class="${i === current ? 'active' : answered ? correct ? 'correct' : 'incorrect' : ''}" aria-label="Question ${i + 1}: ${answered ? correct ? 'correct' : 'incorrect' : i === current ? 'current' : 'not answered'}"${i === current ? ' aria-current="step"' : ''}>${answered ? correct ? '✓' : '×' : i + 1}</li>`;
  }).join('');
  const at = session.record.trace[q.target.step];
  $('question-context').textContent = q.target.header && at ? `Loop on line ${q.target.header} in ${functionName(at.function)}` : 'Follow the code. Choose one answer.';
  $('question-title').innerHTML = rich(questionText(q));
  $('question-title').dataset.kind = q.kind;
  $('reduced-notice').hidden = !session.quiz.reason;
  $('reduced-notice').textContent = `This code supports ${questions.length} distinct questions. Try the sample for all 5.`;
  $('choice-list').replaceChildren();
  q.choices.forEach((value, i) => {
    const label = document.createElement('label');
    label.className = 'choice';
    label.innerHTML = `<input type="radio" name="answer" value="${i}"><span class="choice-value">${escape(value)}</span><span class="choice-mark"></span>`;
    const spokenValue = describeSpaces(value);
    if (spokenValue !== value) {
      const description = document.createElement('span');
      description.className = 'sr-only';
      description.textContent = spokenValue.slice(value.length);
      label.querySelector('.choice-value').after(description);
    }
    $('choice-list').append(label);
  });
  $('answer-feedback').hidden = true;
  $('answer-feedback').className = 'answer-feedback';
  $('check-answer').hidden = false;
  $('next-question').hidden = true;
  $('next-question').textContent = current === questions.length - 1 ? 'See results →' : 'Next question →';
  $('choice-hint').textContent = 'Choose one answer, then check it.';
  $('replay-empty').hidden = false;
  $('replay-content').hidden = true;
  $('replay-position').textContent = '';
  $('replay-title').textContent = 'Execution replay';
  $('replay-empty').innerHTML = '<span aria-hidden="true">↳</span><p>Choose an answer first.<br>If you miss it, explore the moment here.</p>';
  $('code-location').textContent = 'Python';
  $('code-title').textContent = at?.function && at.function !== '<module>' ? `Code (${functionName(at.function)})` : 'Your code';
  renderCode($('quiz-code'), source);
  focus($('question-title'));
  announce(`Question ${current + 1} of ${questions.length}. Choose one of four answers.${session.quiz.reason ? ` This code supports ${questions.length} distinct questions.` : ''}`);
}
function checkAnswer() {
  const input = document.querySelector('input[name="answer"]:checked');
  if (!input) {
    $('choice-hint').textContent = 'Choose one of the four answers first.';
    announce('Choose one of the four answers first.');
    focus(document.querySelector('input[name="answer"]'));
    return;
  }
  const q = session.quiz.questions[current];
  if (Object.hasOwn(answers, q.id)) return;
  answers[q.id] = Number(input.value);
  const grade = gradeQuiz(session.quiz, answers, session.record).results[current];
  for (const label of document.querySelectorAll('.choice')) {
    const radio = label.querySelector('input');
    radio.setAttribute('aria-disabled', 'true');
    label.classList.add('locked');
    if (Number(radio.value) === q.correctIndex) {
      label.classList.add('is-correct'); label.querySelector('.choice-mark').textContent = '✓ Correct';
    } else if (radio.checked) {
      label.classList.add('is-wrong'); label.querySelector('.choice-mark').textContent = '× Incorrect';
    }
  }
  $('answer-feedback').hidden = false;
  $('answer-feedback').classList.toggle('incorrect', !grade.correct);
  $('answer-feedback').innerHTML = grade.correct ? `<p class="feedback-title">✓ Correct. You followed it.</p><p>Your answer: <code>${escape(q.answer)}</code></p>` : `<p class="feedback-title">× Not quite. Let’s trace it.</p><p>Your answer: <code>${escape(q.choices[answers[q.id]])}</code> &nbsp; Correct answer: <code>${escape(q.answer)}</code></p>`;
  $('check-answer').hidden = true;
  $('next-question').hidden = false;
  $('choice-hint').textContent = grade.correct ? 'Ready for the next moment.' : 'Explore the replay, then keep going.';
  if (grade.correct) {
    $('replay-empty').innerHTML = '<span aria-hidden="true">✓</span><p>Your answer matches this run.<br>Keep going to the next question.</p>';
  } else openReplay(q, grade);
  focus($('answer-feedback'));
  const spokenAnswer = describeSpaces(q.answer);
  announce(grade.correct ? `Correct. Your answer is ${spokenAnswer}.` : `Incorrect. Your answer is ${describeSpaces(q.choices[answers[q.id]])}. The correct answer is ${spokenAnswer}. Execution replay is open.`);
}
function valueTrail(q) {
  if (!q.target.name || !q.target.header) return [];
  const loop = session.record.structure.loops.find(l => l.header === q.target.header);
  if (!loop) return [];
  const own = session.record.trace.filter(s => s.callId === q.target.callId && s.event === 'line');
  let entered = false;
  const moments = [];
  for (const step of own) {
    if (step.line >= loop.firstBodyLine && step.line <= loop.bodyEnd) entered = true;
    else if (step.line === loop.header) {
      if (entered && step.locals[q.target.name]) moments.push({ step: step.step, value: step.locals[q.target.name].repr });
      entered = false;
    } else if (step.line < loop.header || step.line > loop.bodyEnd) entered = false;
  }
  return moments;
}
function openReplay(q, grade) {
  // Keep the core's replay slice, plus its adjacent saved moments so both
  // directions are available at a loop-end answer. Never execute again.
  const first = grade.replaySteps[0].step;
  const last = grade.replaySteps.at(-1).step;
  replaySteps = session.record.trace.slice(Math.max(0, first - 1), Math.min(session.record.trace.length, last + 2));
  const target = q.target.step ?? q.evidence.steps.at(-1);
  replayIndex = Math.max(0, replaySteps.findIndex(s => s.step === target));
  trail = valueTrail(q);
  $('replay-empty').hidden = true;
  $('replay-content').hidden = false;
  $('replay-title').textContent = q.target.iteration ? `Replay: iteration ${q.target.iteration}` : 'Replay: the answer moment';
  renderReplay(false);
}
function renderReplay(shouldAnnounce = true) {
  const q = session.quiz.questions[current];
  const step = replaySteps[replayIndex];
  if (!step) return;
  const resumed = step.event === 'call' && session.record.trace.find(s => s.callId === step.callId) !== step;
  const moment = step.event === 'line' ? `Before line ${step.line} runs` :
    step.event === 'call' ? `${resumed ? 'Resuming' : 'Entering'} ${functionName(step.function)}` :
    step.event === 'exception' ? `An error on line ${step.line}` :
    step.returnKind === 'yield' ? `Yielding on line ${step.line}` :
    step.returnKind === 'unwind' ? `Leaving line ${step.line} due to an exception` :
    `Returning from line ${step.line}`;
  $('replay-moment').textContent = `${moment}. These are the values at this moment.`;
  $('replay-position').textContent = `${replayIndex + 1} / ${replaySteps.length}`;
  $('replay-panel').dataset.step = step.step;
  $('code-location').textContent = `Line ${step.line}`;
  renderCode($('quiz-code'), source, step.line);
  const locals = Object.entries(step.locals).filter(([name, value]) => name !== '__name__' && !['function', 'module'].includes(value.type));
  // Compact scalars first; containers retain their exact recorded representations.
  locals.sort((a, b) => Number(a[1].repr.length > 10) - Number(b[1].repr.length > 10));
  $('variables').innerHTML = locals.map(([name, value]) => `<div class="variable${value.repr.length > 10 ? ' long' : ''}"><dt>${escape(name)}</dt><dd>${escape(value.repr)}${value.truncated ? '…' : ''}</dd></div>`).join('') || '<div class="variable long"><dt>Variables</dt><dd>No values yet.</dd></div>';
  if (step.event === 'return' && step.returnKind !== 'unwind' && step.returnValue) {
    const label = step.returnKind === 'yield' ? 'yielded' : 'returned';
    $('variables').insertAdjacentHTML('beforeend', `<div class="variable"><dt>${label}</dt><dd>${escape(step.returnValue.repr)}</dd></div>`);
  }
  $('value-trail').hidden = !trail.length;
  $('value-trail').innerHTML = trail.length ? `<p class="trail-caption">${escape(q.target.name)} after each iteration</p><div class="trail-values">${trail.map((item, i) => `${i ? '<span class="trail-arrow" aria-hidden="true">→</span>' : ''}<span class="trail-value${item.step === step.step ? ' active' : ''}"${item.step === step.step ? ' aria-current="step"' : ''}>${escape(item.value)}</span>`).join('')}</div>` : '';
  $('previous-step').disabled = replayIndex === 0;
  $('next-step').disabled = replayIndex === replaySteps.length - 1;
  if (shouldAnnounce) announce(`${moment}. ${locals.map(([name, value]) => `${name} equals ${describeSpaces(value.repr)}`).join('. ')}.`);
}
function showResults() {
  const grade = gradeQuiz(session.quiz, answers, session.record);
  screen('result');
  $('score').innerHTML = `${grade.correct}<span>/ ${grade.total} correct</span>`;
  $('result-message').textContent = grade.correct === grade.total ? 'You followed every moment. Try a new piece of code and keep your curiosity going.' : 'You’ve seen where your prediction and the code part ways. Try again with those moments in mind.';
  $('review-title').textContent = `Your ${grade.total === 5 ? 'five' : grade.total} moments`;
  $('review-list').innerHTML = session.quiz.questions.map((q, i) => `<li class="review-item"><span class="review-icon${grade.results[i].correct ? '' : ' incorrect'}" aria-label="${grade.results[i].correct ? 'Correct' : 'Incorrect'}">${grade.results[i].correct ? '✓' : '×'}</span><div><p class="review-question">${i + 1}. ${rich(questionText(q))}</p><p class="review-answer">${grade.results[i].correct ? 'Your answer' : 'Correct answer'}: <strong>${escape(q.answer)}</strong></p></div></li>`).join('');
  focus($('result-title'));
  announce(`Quiz complete. ${grade.correct} of ${grade.total} correct. Try again or use different code.`);
}
function editCode() {
  screen('entry');
  $('entry-error').hidden = true;
  $('source').removeAttribute('aria-invalid');
  focus($('source'));
  announce('Edit your code, then choose Quiz me.');
}
$('code-form').addEventListener('submit', event => { event.preventDefault(); run($('source').value); });
$('try-sample').addEventListener('click', () => { $('source').value = sample; run(sample); });
$('stop-running').addEventListener('click', () => {
  runNumber++;
  client.stop();
  loading(false);
  $('entry-error').hidden = false;
  $('entry-error').textContent = 'The run stopped. Edit your code or choose Quiz me to run it again.';
  focus($('source'));
  announce('The run stopped. Your code is still in the editor.');
});
$('check-answer').addEventListener('click', checkAnswer);
$('next-question').addEventListener('click', () => {
  if (current === session.quiz.questions.length - 1) showResults();
  else { current++; renderQuestion(); window.scrollTo({ top: 0, behavior: 'instant' }); }
});
$('previous-step').addEventListener('click', () => { if (replayIndex > 0) { replayIndex--; renderReplay(); } });
$('next-step').addEventListener('click', () => { if (replayIndex < replaySteps.length - 1) { replayIndex++; renderReplay(); } });
$('edit-code').addEventListener('click', editCode);
$('different-code').addEventListener('click', editCode);
$('try-again').addEventListener('click', () => { answers = {}; current = 0; screen('quiz'); renderQuestion(); });
// Keep answered radios readable/focusable while preventing changes after checking.
$('answer-choices').addEventListener('click', event => { if (session && Object.hasOwn(answers, session.quiz.questions[current].id)) event.preventDefault(); });
$('answer-choices').addEventListener('keydown', event => { if (session && Object.hasOwn(answers, session.quiz.questions[current].id) && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) event.preventDefault(); });
window.addEventListener('pagehide', () => client.stop());
renderCode($('sample-code'), sample);
