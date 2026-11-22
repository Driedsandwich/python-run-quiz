import { QuizWorkerClient } from './client.mjs';
import { gradeQuiz } from './quiz.mjs';

const client = new QuizWorkerClient({ indexURL: new URLSearchParams(location.search).get('indexURL') || undefined });
const $ = id => document.getElementById(id);
let current;
async function run(payload = { source: $('source').value, entry: $('entry').value || undefined, args: JSON.parse($('args').value) }) {
  $('status').textContent = 'Running…';
  const started = performance.now();
  try {
    current = await client.run(payload);
    const elapsedMs = performance.now() - started;
    $('status').textContent = `${current.quiz.questions.length} questions; ${elapsedMs.toFixed(1)} ms; ${current.record.status}${current.quiz.reason ? `; ${current.quiz.reason}` : ''}`;
    $('questions').replaceChildren();
    for (const q of current.quiz.questions) {
      const fieldset = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = q.prompt;
      fieldset.append(legend);
      q.choices.forEach((option, i) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = q.id; input.value = String(i);
        label.append(input, document.createTextNode(option));
        fieldset.append(label, document.createElement('br'));
      });
      $('questions').append(fieldset);
    }
    $('grade').hidden = !current.quiz.questions.length;
    return { ...current, elapsedMs };
  } catch (error) {
    $('status').textContent = error.message;
    throw error;
  }
}
$('run').onclick = () => run().catch(() => {});
$('stop').onclick = async () => {
  $('status').textContent = 'Restarting…';
  try { await client.restart(); $('status').textContent = 'Ready after restart.'; }
  catch (error) { $('status').textContent = error.message; }
};
$('grade').onclick = () => {
  const answers = {};
  for (const input of document.querySelectorAll('input[type=radio]:checked')) answers[input.name] = Number(input.value);
  $('replay').textContent = JSON.stringify(gradeQuiz(current.quiz, answers, current.record), null, 2);
};
// Deliberately small harness API for browser measurements.
window.harness = { client, run };
