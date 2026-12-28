import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium as playwright } from 'playwright';
import chromium from '@sparticuz/chromium';
import { createStaticServer } from '../server.mjs';
import { createRecorder } from '../runtime.mjs';
import { generateQuiz } from '../quiz.mjs';

const root = new URL('../', import.meta.url);
await mkdir(new URL('files/screens/', root), { recursive: true });
await mkdir(new URL('results/', root), { recursive: true });
const source = (await readFile(new URL('fixtures/running_total.py', root), 'utf8')).trimEnd();
const recorder = await createRecorder({ recorderSource: await readFile(new URL('recorder.py', root), 'utf8') });
const record = recorder.record({ source });
const quiz = generateQuiz(record, { source });
recorder.dispose();
const summary = { command: 'npm run test:ui', status: 'failed', cases: [], screenshots: [], network: {}, errors: [] };
const requests = [];
const server = createStaticServer({ onRequest: req => requests.push({ method: req.method, url: req.url }) });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const traffic = [];
let assertions = 0;
const check = (value, description) => { assert.ok(value, description); assertions++; };
async function tabTo(page, selector) {
  for (let i = 0; i < 35; i++) {
    if (await page.locator(selector).evaluate(el => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Keyboard cannot reach ${selector}`);
}
async function press(page, selector) {
  await tabTo(page, selector);
  await page.keyboard.press('Enter');
}
async function choose(page, choiceIndex) {
  await tabTo(page, 'input[name="answer"][value="0"]');
  await page.keyboard.press('Space');
  for (let n = 0; n < choiceIndex; n++) await page.keyboard.press('ArrowDown');
  check(await page.locator(`input[value="${choiceIndex}"]`).isChecked(), 'Arrow keys select the intended answer');
}
async function screenshot(page, name, fullPage = false) {
  await page.screenshot({ path: new URL(`files/screens/${name}.png`, root).pathname, fullPage });
  summary.screenshots.push(`${name}.png`);
}
async function noOverflow(page) {
  const size = await page.evaluate(() => ({ viewport: innerWidth, page: document.documentElement.scrollWidth }));
  check(size.page <= size.viewport, `No horizontal page overflow at ${size.viewport}px`);
}
try {
  browser = await playwright.launch({ executablePath: await chromium.executablePath(), headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  summary.chromium = browser.version();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    context.on('request', r => traffic.push({ url: r.url(), method: r.method(), body: r.postData() }));
    const page = await context.newPage();
    page.on('pageerror', e => summary.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') summary.errors.push(m.text()); });
    await page.goto(origin);
    await page.evaluate(() => document.fonts.ready);
    check(await page.locator('#sample-code .code-line').count() === 10, 'Actual ten-line sample is visible');
    check((await page.locator('.intro').first().textContent()).includes('4 choices'), 'Entry explains multiple choice');
    check((await page.locator('#code-form .privacy').textContent()).includes('Free to use. No sign-up.'), 'Privacy and price by primary action');
    check(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), 'Reduced motion preference applies');
    await noOverflow(page);
    await screenshot(page, `entry-${viewport.width}`);
    if (viewport.width === 390) await screenshot(page, 'entry-390-full', true);

    // Every state-changing interaction in this flow uses the keyboard.
    await press(page, '#try-sample');
    await page.locator('#quiz-screen').waitFor({ state: 'visible', timeout: 60000 });
    check(await page.locator('#source').inputValue() === source, 'Sample inserts exact code and starts first question in one press');
    check((await page.locator('#question-badge').textContent()).includes('1 of 5'), 'Sample makes five questions');
    const afterStart = traffic.length;
    const actualAnswers = [];
    for (let i = 0; i < quiz.questions.length; i++) {
      const q = quiz.questions[i];
      const wrong = i === 0 || i === 3;
      check(await page.locator('#choice-list input').count() === 4, 'Each question has four options');
      check(await page.locator('#question-title').evaluate(el => el === document.activeElement), 'Question heading receives focus');
      const choices = await page.locator('.choice-value').allTextContents();
      assert.deepEqual(choices, q.choices); assertions++;
      const selected = wrong ? q.choices.indexOf(i === 0 ? '3' : q.choices[(q.correctIndex + 1) % 4]) : q.correctIndex;
      await choose(page, selected);
      await press(page, '#check-answer');
      await page.locator('#answer-feedback').waitFor({ state: 'visible' });
      actualAnswers.push(q.answer);
      check((await page.locator('#status').textContent()).includes(wrong ? 'Incorrect' : 'Correct'), 'Answer feedback is announced');
      if (wrong) {
        check(await page.locator('#replay-content').isVisible(), 'Wrong answer opens replay');
        const target = record.trace[q.target.step];
        check(Number(await page.locator('#replay-panel').getAttribute('data-step')) === target.step, 'Replay opens on actual answer evidence');
        check(Number(await page.locator('.code-line.current').getAttribute('data-line')) === target.line, 'Highlight matches pre-line snapshot');
        for (const [name, value] of Object.entries(target.locals)) {
          if (name === '__name__' || ['function', 'module'].includes(value.type)) continue;
          check((await page.locator('#variables').textContent()).includes(value.repr), `Recorded ${name} is displayed`);
        }
        if (i === 0) {
          assert.deepEqual(await page.locator('.trail-value').allTextContents(), ['-1', '3', '2', '12']); assertions++;
          check((await page.locator('.trail-value.active').textContent()) === '2', 'Value trail marks the third completed iteration');
          await press(page, '#previous-step');
          const before = Number(await page.locator('#replay-panel').getAttribute('data-step'));
          check(before === target.step - 1, 'Previous step moves to real previous snapshot');
          await press(page, '#next-step');
          check(Number(await page.locator('#replay-panel').getAttribute('data-step')) === target.step, 'Next step restores answer moment');
          await press(page, '#next-step');
          check(Number(await page.locator('#replay-panel').getAttribute('data-step')) === target.step + 1, 'Next step can go beyond the answer moment');
          await press(page, '#previous-step');
          check(Number(await page.locator('#replay-panel').getAttribute('data-step')) === target.step, 'Previous step restores answer from the following moment');
          await noOverflow(page);
          await page.evaluate(() => window.scrollTo(0, 0));
          await screenshot(page, `replay-${viewport.width}`);
          if (viewport.width === 390) await screenshot(page, 'replay-390-full', true);
        }
      } else check(await page.locator('#replay-content').isHidden(), 'Correct answer keeps replay closed');
      await press(page, '#next-question');
    }
    check(new Set(actualAnswers).size === 5, 'Five sample answers have zero duplicates');
    await page.locator('#result-screen').waitFor({ state: 'visible' });
    check((await page.locator('#score').textContent()).includes('3/ 5 correct'), 'Actual score is 3 of 5');
    check(await page.locator('#review-list li').count() === 5, 'Five actual outcomes appear');
    check(await page.locator('#result-title').evaluate(el => el === document.activeElement), 'Results receive focus');
    check(traffic.length === afterStart, 'Answering and replay cause zero requests');
    await noOverflow(page);
    await screenshot(page, `results-${viewport.width}`);
    if (viewport.width === 390) await screenshot(page, 'results-390-full', true);
    summary.cases.push({ name: `keyboard sample ${viewport.width}`, questions: 5, score: 3, duplicateAnswers: 0, requestsAfterStart: traffic.length - afterStart, passed: true });
    await press(page, '#try-again');
    check((await page.locator('#question-badge').textContent()).includes('1 of 5'), 'Retry resets question count');
    check(await page.locator('input:checked').count() === 0, 'Retry clears choices');
    for (const q of quiz.questions) {
      await choose(page, q.correctIndex);
      await press(page, '#check-answer');
      await press(page, '#next-question');
    }
    check((await page.locator('#score').textContent()).includes('5/ 5 correct'), 'Retry score uses only the new answers');
    await press(page, '#different-code');
    check(await page.locator('#source').evaluate(el => el === document.activeElement), 'Edit returns focus to retained code');
    check(await page.locator('#source').inputValue() === source, 'Editor retains code');
    summary.cases.push({ name: `retry and edit ${viewport.width}`, passed: true });
    await context.close();
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.on('request', r => traffic.push({ url: r.url(), method: r.method(), body: r.postData() }));
  const page = await context.newPage();
  page.on('pageerror', e => summary.errors.push(e.message));
  await page.goto(origin);
  await press(page, '#quiz-me');
  check((await page.locator('#entry-error').textContent()).includes('Add Python code'), 'Empty code has a useful error');
  check(await page.locator('#source').evaluate(el => el === document.activeElement), 'Empty-code error focuses editor');
  summary.cases.push({ name: 'empty code', passed: true });
  for (const test of [
    { name: 'syntax error', source: 'for:', message: 'Check the syntax' },
    { name: 'no useful questions', source: 'x = 1', message: 'Include a function call' },
    { name: 'runtime error', source: 'print(missing_name)', message: 'Fix the error' },
    { name: 'unsupported input', source: 'input()', message: 'Replace input()' },
    { name: 'execution limit', source: 'while True:\n    pass', message: 'shorter loop' },
  ]) {
    await tabTo(page, '#source');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText(test.source);
    await press(page, '#quiz-me');
    await page.waitForFunction(message => document.getElementById('entry-error').textContent.includes(message) && !document.getElementById('entry-error').hidden, test.message, { timeout: 60000 });
    check(await page.locator('#source').inputValue() === test.source, 'Error retains input');
    await noOverflow(page);
    summary.cases.push({ name: test.name, passed: true });
  }
  await tabTo(page, '#source');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText('import time\ntime.sleep(60)');
  await press(page, '#quiz-me');
  await press(page, '#stop-running');
  check((await page.locator('#entry-error').textContent()).includes('The run stopped'), 'Stop restores editor');
  await press(page, '#try-sample');
  await page.locator('#quiz-screen').waitFor({ state: 'visible', timeout: 60000 });
  summary.cases.push({ name: 'stop and recover', passed: true });
  await press(page, '#check-answer');
  check((await page.locator('#status').textContent()).includes('Choose one'), 'Unselected answer has an announcement');
  check(await page.locator('input[value="0"]').evaluate(el => el === document.activeElement), 'Unselected answer focuses choices');
  summary.cases.push({ name: 'answer required', passed: true });
  await press(page, '#edit-code');
  await tabTo(page, '#source');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText('x = 1\nfor i in range(4):\n    x += i\nprint(x)');
  await press(page, '#quiz-me');
  await page.locator('#quiz-screen').waitFor({ state: 'visible' });
  check((await page.locator('#question-badge').textContent()).includes('1 of 3'), 'Pasted code gets its actual reduced question count');
  check(await page.locator('#reduced-notice').isVisible(), 'Reduced quiz explains the actual count');
  check((await page.locator('#quiz-code').textContent()).includes('print(x)'), 'Pasted code replaces sample source in code pane');
  summary.cases.push({ name: 'pasted code with honest reduced count', passed: true });
  await press(page, '#edit-code');
  await tabTo(page, '#source');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText('def outer():\n    def inner(n):\n        total = 0\n        for i in range(n):\n            total += i\n        return total\n    return inner(5)\nouter()');
  await press(page, '#quiz-me');
  await page.locator('#quiz-screen').waitFor({ state: 'visible' });
  check((await page.locator('#code-title').textContent()).includes('outer.inner'), 'Nested function uses a readable qualified name');
  check(!(await page.locator('#quiz-screen').textContent()).includes('<locals>'), 'Python internal qualification is absent from the screen');
  summary.cases.push({ name: 'readable nested function names', passed: true });
  await press(page, '#edit-code');
  await page.locator('#source').fill(`total = 0
for ch in "a:#bcd":
    total += ord(ch)
print(total)
for i in range(0):
    print(i)`);
  await press(page, '#quiz-me');
  await page.locator('#quiz-screen').waitFor({ state: 'visible' });
  check((await page.locator('#question-title').textContent()).includes('iteration 3 of the loop on line 2?'),
    'Question identifies its loop without cutting a quoted header short');
  check((await page.locator('#quiz-code [data-line="2"] .code-text').textContent()).includes('"a:#bcd"'),
    'The complete loop header is visible next to the question');
  summary.cases.push({ name: 'loop question with a quoted header', passed: true });
  await context.close();
  summary.network = { requests: traffic.length, localRequests: traffic.filter(r => r.url.startsWith(origin + '/')).length,
    externalRequests: traffic.filter(r => !r.url.startsWith(origin + '/')).length,
    nonGetRequests: traffic.filter(r => r.method !== 'GET').length,
    requestsWithBody: traffic.filter(r => r.body !== null).length };
  check(summary.network.externalRequests === 0, 'Zero external requests including fonts and runtime');
  check(summary.network.nonGetRequests === 0 && summary.network.requestsWithBody === 0, 'No code or answer submission');
  assert.deepEqual(summary.errors, []); assertions++;
  summary.status = 'passed';
} catch (error) {
  summary.error = error.stack;
  process.exitCode = 1;
} finally {
  summary.assertions = assertions;
  summary.passed = summary.cases.filter(c => c.passed).length;
  summary.total = summary.cases.length;
  await writeFile(new URL('results/ui.json', root), JSON.stringify(summary, null, 2) + '\n');
  await writeFile(new URL('results/ui-requests.json', root), JSON.stringify({ browser: traffic, server: requests }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
