import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sparticuz from '@sparticuz/chromium';
import { chromium } from 'playwright';
import { createStaticServer } from '../server.mjs';

const server = createStaticServer();
let browser, origin;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ executablePath: await sparticuz.executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
});
after(async () => {
  await browser?.close();
  await new Promise(resolve => server.close(() => resolve(undefined)));
});

async function withQuiz(code, inspect) {
  const context = await browser.newContext();
  const external = [];
  try {
    await context.route('**/*', route => {
      const url = route.request().url();
      if (new URL(url).origin === origin) return route.continue();
      external.push(url);
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('#source').fill(code);
    await page.locator('#quiz-me').click();
    const quiz = page.locator('#quiz-screen');
    const error = page.locator('#entry-error');
    await quiz.or(error).filter({ visible: true }).first().waitFor({ timeout: 65000 });
    assert.ok(await quiz.isVisible(), await error.textContent());
    await inspect(page);
    assert.deepEqual(external, []);
  } finally {
    await context.close();
  }
}

async function answerThroughQuiz(page) {
  const snippets = [];
  const next = page.locator('#next-question');
  while (await page.locator('#quiz-screen').isVisible()) {
    snippets.push(...await page.locator('#question-title code').allInnerTexts());
    await page.getByRole('radio').first().check();
    await page.locator('#check-answer').click();
    await next.click();
  }
  assert.deepEqual(await page.locator('.review-question code').allInnerTexts(), snippets);
  return snippets;
}

test('the quiz and review preserve distinct Python string arguments', async () => {
  const code = `def price(key):
    cost = 1
    for _ in range(5):
        cost += len(key)
    return cost
print(price("北 行"), price("北  行"), price("北  \`行"))`;
  await withQuiz(code, async page => {
    const snippets = await answerThroughQuiz(page);
    assert.ok(snippets.includes("key = '北  行'"), JSON.stringify(snippets));
    assert.ok(snippets.includes("key = '北  `行'"), JSON.stringify(snippets));
  });
});

test('an apostrophe in a code comment keeps the whole line formatted', async () => {
  const code = `for day in range(6):
    if day < 4:
        print(day)  # learner's example
    if day < 2:
        print(day + 10)`;
  await withQuiz(code, async page => {
    const snippets = await answerThroughQuiz(page);
    assert.ok(snippets.includes("print(day)  # learner's example"), JSON.stringify(snippets));
    assert.ok(snippets.includes('print(day + 10)'));
  });
});

test('the quiz and review format a line that starts a multiline string', async () => {
  const code = `total = 0
for n in range(5):
    if n != 2:
        print("""hi
world""")`;
  await withQuiz(code, async page => {
    assert.ok((await answerThroughQuiz(page)).includes('print("""hi'));
    assert.equal(await page.locator('#review-list .review-question').allInnerTexts()
      .then(prompts => prompts.some(prompt => prompt.includes('`print'))), false);
  });
});

test('the replay distinguishes a yielded value from a return', async () => {
  const code = `def signals():
    total = 10
    for step in range(6):
        total += 2
        yield total
print(list(signals()))`;
  await withQuiz(code, async page => {
    const title = await page.locator('#question-title').innerText();
    const iteration = Number(title.match(/end of iteration (\d+)(?:\?| of )/)?.[1]);
    assert.ok(iteration > 0, title);
    const correct = String(10 + 2 * iteration);
    const choices = await page.locator('.choice-value').allInnerTexts();
    assert.ok(choices.includes(correct));
    await page.getByRole('radio').nth(choices.findIndex(choice => choice !== correct)).check();
    await page.locator('#check-answer').click();
    assert.deepEqual(await page.locator('.trail-value').allInnerTexts(), ['12', '14', '16', '18', '20', '22']);
    await page.locator('#previous-step').click();
    assert.match(await page.locator('#replay-moment').innerText(), /Resuming signals/);
    await page.locator('#previous-step').click();
    assert.match(await page.locator('#replay-moment').innerText(), /Yielding on line 5/);
    assert.equal(await page.locator('#variables dt').last().innerText(), 'yielded');
    assert.equal(await page.locator('#variables dd').last().innerText(), correct);
  });
});
