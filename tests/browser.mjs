import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { chromium as playwright } from 'playwright';
import chromium from '@sparticuz/chromium';
import { createStaticServer } from '../server.mjs';
import { samples } from './samples.mjs';
import { checkQuality } from './quality.mjs';

await mkdir(new URL('../results/', import.meta.url), { recursive: true });
const requests = [];
const server = createStaticServer({ onRequest: req => requests.push({ method: req.method, url: req.url }) });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const summary = { command: 'npm run test:browser', timestamp: new Date().toISOString(), status: 'failed' };
try {
  const executablePath = await chromium.executablePath();
  browser = await playwright.launch({ executablePath, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  summary.chromium = browser.version();
  const context = await browser.newContext();
  const traffic = [], errors = [];
  context.on('request', request => traffic.push({ url: request.url(), method: request.method(), body: request.postData() }));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const sample = samples[0];
  const coldStart = performance.now();
  await page.goto(origin + '/smoke.html');
  await page.waitForFunction(() => Boolean(window.harness));
  const cold = await page.evaluate(payload => window.harness.run(payload), sample);
  summary.cold = { navigationToFiveQuestionsSeconds: (performance.now() - coldStart) / 1000,
    runToFiveQuestionsSeconds: cold.elapsedMs / 1000, questions: cold.quiz.questions.length, serverRequests: requests.length };
  assert.equal(cold.quiz.questions.length, 5);
  assert.equal(await page.locator('fieldset').count(), 5);
  summary.quality = checkQuality(cold.quiz, cold.record, sample.source);
  summary.renderedChoices = await page.locator('fieldset input[type=radio]').count();
  assert.equal(summary.renderedChoices, 20);
  assert.deepEqual(await page.locator('legend').allTextContents(), cold.quiz.questions.map(q => q.prompt));
  for (const question of cold.quiz.questions) {
    await page.locator(`input[name="${question.id}"][value="${question.correctIndex}"]`).check();
  }
  await page.locator('#grade').click();
  const graded = JSON.parse(await page.locator('#replay').textContent());
  assert.equal(graded.correct, 5);
  const first = cold.quiz.questions[0];
  await page.locator(`input[name="${first.id}"][value="${(first.correctIndex + 1) % 4}"]`).check();
  await page.locator('#grade').click();
  const missed = JSON.parse(await page.locator('#replay').textContent());
  assert.equal(missed.correct, 4);
  assert.ok(missed.results[0].replaySteps.length > 0);
  summary.grading = { allCorrect: graded.correct, withOneWrong: missed.correct, replaySteps: missed.results[0].replaySteps.length };

  // New document + new worker; same browser context, normal HTTP cache enabled.
  const requestBoundary = requests.length;
  const warmStart = performance.now();
  await page.reload();
  await page.waitForFunction(() => Boolean(window.harness));
  const warm = await page.evaluate(payload => window.harness.run(payload), sample);
  summary.cached = { navigationToFiveQuestionsSeconds: (performance.now() - warmStart) / 1000,
    runToFiveQuestionsSeconds: warm.elapsedMs / 1000, questions: warm.quiz.questions.length,
    serverRequests: requests.length - requestBoundary,
    pyodideAssetRequests: requests.slice(requestBoundary).filter(r => r.url.includes('/vendor/pyodide/')).length };
  assert.deepEqual(cold.quiz, warm.quiz);

  summary.restart = await page.evaluate(async payload => {
    const client = window.harness.client;
    // Native sleep cannot be interrupted promptly by line tracing.
    const blocked = client.run({ source: 'import time\ntime.sleep(60)' }, { hardTimeoutMs: 5000 })
      .then(() => 'unexpected completion', error => error.message);
    await new Promise(resolve => setTimeout(resolve, 100));
    const started = performance.now();
    await client.restart();
    const readyMs = performance.now() - started;
    const result = await client.run(payload);
    return { stopToReadySeconds: readyMs / 1000, stopToFiveQuestionsSeconds: (performance.now() - started) / 1000,
      questions: result.quiz.questions.length, stoppedRunMessage: await blocked };
  }, sample);
  assert.equal(summary.restart.questions, 5);
  assert.equal(summary.restart.stoppedRunMessage, 'Execution stopped by user.');

  summary.hardDeadline = await page.evaluate(async payload => {
    const client = window.harness.client;
    const started = performance.now();
    const message = await client.run({ source: 'import time\ntime.sleep(60)' }, { hardTimeoutMs: 150 })
      .then(() => 'unexpected completion', error => error.message);
    const stoppedSeconds = (performance.now() - started) / 1000;
    const recovered = await client.run(payload);
    return { stoppedSeconds, message, recoveryQuestions: recovered.quiz.questions.length };
  }, sample);
  assert.equal(summary.hardDeadline.message, 'Execution stopped: worker deadline reached.');
  assert.equal(summary.hardDeadline.recoveryQuestions, 5);

  const reduced = await page.evaluate(() => window.harness.run({ source: 'x = 1' }));
  assert.equal(reduced.quiz.questions.length, 0);
  assert.ok(reduced.quiz.reason);
  assert.equal(await page.locator('fieldset').count(), 0);
  assert.ok((await page.locator('#status').textContent()).includes(reduced.quiz.reason));
  summary.reducedQuiz = { questions: reduced.quiz.questions.length, reasonDisplayed: true };
  await page.evaluate(payload => window.harness.run(payload), sample);

  summary.customIndexURL = await page.evaluate(async payload => {
    window.harness.client.stop();
    const { QuizWorkerClient } = await import('./client.mjs');
    const indexURL = new URL('./vendor/pyodide/', location.href).href;
    const configured = new QuizWorkerClient({ indexURL });
    try {
      const result = await configured.run(payload);
      return { configured: true, questions: result.quiz.questions.length };
    } finally { configured.stop(); }
  }, sample);
  assert.equal(summary.customIndexURL.questions, 5);

  // The page address must not choose the runtime. Any other origin would show up in summary.network.
  const bundledBoundary = requests.length;
  await page.goto(`${origin}/smoke.html?indexURL=${encodeURIComponent(origin + '/not-the-runtime/')}`);
  await page.waitForFunction(() => Boolean(window.harness));
  const bundled = await page.evaluate(payload => window.harness.run(payload), sample);
  assert.equal(bundled.quiz.questions.length, 5);
  assert.ok(!requests.slice(bundledBoundary).some(r => r.url.startsWith('/not-the-runtime/')));
  summary.addressCannotChooseRuntime = true;

  // Independently check all five actual browser questions using CPython.
  const cp = spawnSync('python3', ['-S', new URL('./cpython_oracle.py', import.meta.url).pathname], {
    input: JSON.stringify({ cases: [{ ...sample, questions: cold.quiz.questions }] }), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(cp.status, 0, cp.stderr);
  const checks = JSON.parse(cp.stdout).results[0].checks;
  summary.browserAnswers = { matched: checks.filter(c => c.matches).length, total: checks.length };
  assert.equal(summary.browserAnswers.matched, summary.browserAnswers.total);
  summary.network = { requests: traffic.length, externalRequests: traffic.filter(r => !r.url.startsWith(origin + '/')).length,
    nonGetRequests: traffic.filter(r => r.method !== 'GET').length,
    requestsWithBody: traffic.filter(r => r.body !== null).length };
  assert.equal(summary.network.externalRequests, 0);
  assert.equal(summary.network.nonGetRequests, 0);
  assert.equal(summary.network.requestsWithBody, 0);
  assert.deepEqual(errors, []);
  summary.pageErrors = errors;
  summary.status = 'passed';
  await writeFile(new URL('../results/browser-requests.json', import.meta.url), JSON.stringify({ server: requests, browser: traffic }, null, 2) + '\n');
  await page.screenshot({ path: new URL('../results/smoke.png', import.meta.url).pathname, fullPage: true });
} catch (error) {
  summary.error = error.stack;
  process.exitCode = 1;
} finally {
  await writeFile(new URL('../results/browser.json', import.meta.url), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
