import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import chromium from '@sparticuz/chromium';
import { chromium as playwright } from 'playwright';
import { createStaticServer } from '../server.mjs';
import { generateQuiz } from '../quiz.mjs';

test('string choices and feedback preserve the spaces that determine the answer', async () => {
  const source = `text = "日本語🙂"
for i in range(4):
    text = text.replace("語", " 語")
    print(repr(text))
print(repr(text))`;
  const collision = `items = ["雪  灯", "雪 [2 spaces] 灯", "雪 灯", "雪   灯", "雪    灯", "雪     灯"]
text = '初'
for i in range(len(items)):
    text = items[i]
print(text)`;
  const calls = `def f(v):
    x = 0
    for i in range(4):
        x += len(v)
    return x
f("a b")
f("a  b")`;
  const ticks = calls.replace('a  b', 'a`b').replace('a b', 'ab');
  const generator = `def count():
    x = 0
    for i in range(5):
        x += 1
        yield x
print(list(count()))`;
  const failing = `def fail():
    raise ValueError()
x = 0
for i in range(5):
    try:
        fail()
    except ValueError:
        x += 1
print(x)`;
  const sources = [source, collision, calls, ticks, generator, failing];
  const python = spawnSync('python3', ['-c',
    'import json, sys; from recorder import record; print(json.dumps([record(s) for s in json.load(sys.stdin)]))'],
    { cwd: new URL('../', import.meta.url), input: JSON.stringify(sources), encoding: 'utf8' });
  assert.equal(python.status, 0, python.stderr);
  const records = JSON.parse(python.stdout);
  const runs = Object.fromEntries(sources.map((source, i) => {
    assert.equal(records[i].status, 'ok');
    return [source, { record: records[i], quiz: generateQuiz(records[i], { source }) }];
  }));
  const worker = `const runs = ${JSON.stringify(runs)};
  self.onmessage = ({ data }) => {
    if (data.type === 'init') self.postMessage({ type: 'ready' });
    if (data.type === 'run') {
      const run = runs[data.payload.source];
      if (!run) throw Error('Unexpected source');
      self.postMessage({ type: 'result', id: data.id, ...run });
    }
  };`;
  const server = createStaticServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  let browser;
  try {
    browser = await playwright.launch({ executablePath: await chromium.executablePath(), headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'], timeout: 65000 });
    const context = await browser.newContext();
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/worker.mjs') return route.fulfill({ contentType: 'text/javascript', body: worker });
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(65000);
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 65000 });
    await page.locator('#source').fill(source);
    await page.locator('#quiz-me').click();
    await page.locator('#quiz-screen').waitFor({ state: 'visible', timeout: 65000 });

    const value = spaces => `'日本${' '.repeat(spaces)}語🙂'`;
    const spoken = spaces => spaces === 1 ? value(1) : `${value(1)} (${spaces} spaces at character 4)`;
    const choices = page.locator('.choice-value');
    assert.equal(await choices.count(), 4);
    const rendered = await choices.allInnerTexts();
    assert.deepEqual([...rendered].sort(), [1, 2, 3, 4].map(value).sort());

    for (const answer of [1, 4, 2]) {
      await page.getByRole('radio', { name: spoken(answer), exact: true }).check();
      await page.locator('#check-answer').click();
      const gradedAnswer = answer === 1 ? 3 : answer;
      assert.equal(await page.getByRole('radio', { name: `${spoken(gradedAnswer)} ✓ Correct`, exact: true }).count(), 1);
      if (answer === 1) {
        assert.deepEqual(await page.locator('#answer-feedback code').allInnerTexts(), [value(1), value(3)]);
        assert.ok((await page.locator('#variables dd').allInnerTexts()).includes(value(3)));
        await page.locator('#previous-step').click();
        assert.match(await page.locator('#status').textContent(), /3 spaces at character 4/);
      }
      await page.locator('#next-question').click();
    }
    assert.equal(await page.locator('#score').innerText(), '2/ 3 correct');
    assert.deepEqual(await page.locator('.review-answer strong').allInnerTexts(), [3, 4, 2].map(value));

    await page.locator('#different-code').click();
    await page.locator('#source').fill(collision);
    await page.locator('#quiz-me').click();
    await page.locator('#quiz-screen').waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('radio', { name: "'雪 [2 spaces] 灯'", exact: true }).count(), 1);
    assert.equal(await page.getByRole('radio', { name: "'雪 灯' (2 spaces at character 3)", exact: true }).count(), 1);

    async function openQuiz(button, code) {
      await page.locator(button).click();
      await page.locator('#source').fill(code);
      await page.locator('#quiz-me').click();
      await page.locator('#quiz-screen').waitFor({ state: 'visible' });
      return runs[code].quiz.questions;
    }
    for (const code of [calls, ticks]) {
      const questions = await openQuiz(code === calls ? '#edit-code' : '#different-code', code);
      const prompts = questions.map(q => q.prompt.replaceAll(/(?<!a)`/g, ''));
      assert.ok(prompts.some(text => text.includes(code === calls ? "'a  b'" : "'a`b'")));
      for (const prompt of prompts) {
        assert.equal(await page.locator('#question-title').innerText(), prompt);
        await page.getByRole('radio').first().check();
        await page.locator('#check-answer').click();
        await page.locator('#next-question').click();
      }
      assert.deepEqual(await page.locator('.review-question').allInnerTexts(), prompts.map((p, i) => `${i + 1}. ${p}`));
    }

    for (const [code, kind] of [[generator, 'yield'], [failing, 'unwind']]) {
      const [q] = await openQuiz(kind === 'yield' ? '#different-code' : '#edit-code', code);
      await page.getByRole('radio').nth((q.correctIndex + 1) % 4).check();
      await page.locator('#check-answer').click();
      assert.deepEqual(await page.locator('.trail-value').allTextContents(), ['1', '2', '3', '4', '5']);
      const event = runs[code].record.trace.slice(0, q.target.step).findLast(s => s.returnKind === kind);
      assert.ok(event);
      for (let i = q.target.step; i > event.step; i--) await page.locator('#previous-step').click();
      const names = await page.locator('#variables dt').allInnerTexts();
      assert.match(await page.locator('#replay-moment').innerText(), kind === 'yield' ? /Yielding/ : /exception/);
      assert.equal(names.includes('yielded'), kind === 'yield');
      assert.ok(!names.includes('returned'));
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(() => resolve(undefined)));
  }
});
