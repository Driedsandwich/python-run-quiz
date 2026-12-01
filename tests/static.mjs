import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import sparticuz from '@sparticuz/chromium';
import { chromium } from 'playwright';

const root = process.cwd();
const subpath = `/${encodeURIComponent(basename(root))}/`;
const server = spawn('python3', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1', '--directory', dirname(root)],
  { stdio: ['ignore', 'pipe', 'pipe'] });
const closed = once(server, 'close');
const serverRequests = [];
const logs = createInterface({ input: server.stderr });
logs.on('line', line => {
  const match = line.match(/"(\S+) (\S+) HTTP\/[\d.]+" (\d{3}) /);
  if (match) serverRequests.push({ method: match[1], path: match[2], status: Number(match[3]) });
});

async function tabTo(page, target) {
  for (let i = 0; i < 30; i++) {
    if (await target.evaluate(element => document.activeElement === element)) return;
    await page.keyboard.press('Tab');
  }
  assert.fail(`Tab could not reach ${target}`);
}

let browser;
try {
  const [ready] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const port = ready.toString().match(/ port (\d+) /)?.[1];
  assert.ok(port, 'Python reported its listening port');
  const origin = `http://127.0.0.1:${port}`;
  const flows = [];
  browser = await chromium.launch({ executablePath: await sparticuz.executablePath(), headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  for (const mode of ['pointer', 'keyboard']) {
    const context = await browser.newContext();
    const requests = new Map(), consoleErrors = [], pageErrors = [];
    context.on('request', request => requests.set(request, { method: request.method(), url: request.url(), hasBody: request.postData() !== null }));
    context.on('response', response => { requests.get(response.request()).status = response.status(); });
    context.on('requestfailed', request => { requests.get(request).failure = request.failure(); });
    context.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    const clickOrPress = async target => {
      if (mode === 'pointer') await target.click();
      else {
        await tabTo(page, target);
        await page.keyboard.press('Enter');
      }
    };

    const navigation = performance.now();
    await page.goto(origin + subpath);
    assert.match(await page.locator('.header-note').textContent(), /Python runs in your browser\. Your code is never sent\./);
    assert.ok((await page.title()).startsWith(await page.locator('#brand-name').textContent()));
    const sample = page.getByRole('button', { name: 'Try the sample' });
    if (mode === 'keyboard') await tabTo(page, sample);
    const activation = performance.now();
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await sample.click();
    const title = page.locator('#question-title');
    await title.waitFor({ state: 'visible', timeout: 60000 });
    const result = performance.now();
    assert.ok((await title.textContent()).trim());
    assert.equal(await page.locator('#question-badge').textContent(), 'Question 1 of 5');

    // The fixture finishes with the accumulator at 12. Miss the first question only.
    const answers = ['3', '12', '3', '-1', '0'];
    for (const [index, answer] of answers.entries()) {
      const radio = page.getByRole('radio', { name: answer, exact: true });
      if (mode === 'pointer') await radio.check();
      else {
        const first = page.getByRole('radio').first();
        await tabTo(page, first);
        await page.keyboard.press('Space');
        for (let i = 0; i < 4 && !await radio.isChecked(); i++) await page.keyboard.press('ArrowDown');
        assert.ok(await radio.isChecked(), `Keyboard selected ${answer}`);
      }
      await clickOrPress(page.getByRole('button', { name: 'Check answer' }));
      const feedback = page.locator('#answer-feedback');
      assert.ok(await feedback.isVisible());
      assert.equal(await feedback.evaluate(element => element.classList.contains('incorrect')), index === 0);
      if (index === 0) {
        const position = page.locator('#replay-position');
        const initial = await position.textContent();
        await clickOrPress(page.getByRole('button', { name: /Previous step/ }));
        assert.notEqual(await position.textContent(), initial);
        await clickOrPress(page.getByRole('button', { name: /Next step/ }));
        assert.equal(await position.textContent(), initial);
      }
      await clickOrPress(page.locator('#next-question'));
    }
    assert.ok(await page.locator('#result-title').isVisible());
    assert.equal(await page.locator('#score').textContent(), '4/ 5 correct');
    assert.equal(await page.locator('#review-list .review-icon.incorrect').count(), 1);
    await context.close();

    assert.deepEqual(consoleErrors, []);
    assert.deepEqual(pageErrors, []);
    const traffic = [...requests.values()].map(({ url, ...request }) => {
      const address = new URL(url);
      assert.equal(address.origin, origin);
      assert.ok(address.pathname.startsWith(subpath));
      assert.ok(!address.pathname.includes('/node_modules/'));
      assert.equal(request.method, 'GET');
      assert.equal(request.hasBody, false);
      assert.equal(request.failure, undefined);
      assert.equal(request.status, 200);
      return { path: address.pathname, status: request.status };
    });
    for (const asset of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
      assert.ok(traffic.some(r => r.path === `${subpath}vendor/pyodide/${asset}`), `Fetched ${asset} from the subpath`);
    }
    flows.push({ mode, navigationToQuestionMs: Math.round(result - navigation), sampleToQuestionMs: Math.round(result - activation),
      score: '4/5', replay: 'Previous step and Next step changed the replay position', consoleErrors, pageErrors, requests: traffic });
  }

  await browser.close();
  server.kill();
  await closed;
  assert.ok(serverRequests.some(request => request.path === subpath));
  assert.ok(serverRequests.every(request => request.method === 'GET' && request.status === 200 && request.path.startsWith(subpath)));
  console.log(JSON.stringify({ chromium: browser.version(), subpath,
    rootNodeModulesPresent: existsSync(join(root, 'node_modules')), flows, serverRequests }, null, 2));
} finally {
  await browser?.close();
  server.kill();
  await closed;
}
