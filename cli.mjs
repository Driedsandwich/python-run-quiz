#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';

function parseRequestJSON(text) {
  // Preserve number tokens until Python can distinguish integers from floats.
  return JSON.parse(text, (key, value, context) =>
    typeof value === 'number' ? JSON.rawJSON(context.source) : value);
}

let worker, timer;
try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    json: { type: 'boolean' }, entry: { type: 'string' }, args: { type: 'string' },
    seed: { type: 'string', default: '197' }, 'index-url': { type: 'string' },
    'max-steps': { type: 'string', default: '100000' }, 'timeout-ms': { type: 'string', default: '3000' },
    'hard-timeout-ms': { type: 'string', default: '8000' },
  } });
  if (positionals.length !== 2 || positionals[0] !== 'quiz') {
    throw new Error('Usage: node cli.mjs quiz <file.py|-> --json [--entry f --args "[1,2]"]');
  }
  const fromStdin = positionals[1] === '-';
  const request = fromStdin ? parseRequestJSON(readFileSync(0, 'utf8')) : {};
  if (fromStdin && (typeof request?.source !== 'string' ||
    (request.entry !== undefined && typeof request.entry !== 'string'))) {
    throw new Error('Expected a JSON object with a source string and an optional entry string.');
  }
  const { args: inputArgs = [] } = request;
  const args = values.args === undefined ? inputArgs : parseRequestJSON(values.args);
  if (!Array.isArray(args)) throw new Error('--args must be a JSON array.');
  const seed = Number(values.seed), hardTimeoutMs = Number(values['hard-timeout-ms']);
  if (!Number.isFinite(seed) || !Number.isFinite(hardTimeoutMs) || hardTimeoutMs < 1) {
    throw new Error('Seed and hard timeout must be valid numbers.');
  }
  const [source, recorderSource] = await Promise.all([
    fromStdin ? request.source : readFile(positionals[1], 'utf8'),
    readFile(new URL('./recorder.py', import.meta.url), 'utf8'),
  ]);
  const entry = values.entry ?? request.entry;
  const payloadJSON = JSON.stringify({ source, entry, args: entry === undefined ? undefined : args, limits: {
    maxSteps: Number(values['max-steps']), timeoutMs: Number(values['timeout-ms']),
  } });
  worker = new Worker(new URL('./node-runner.mjs', import.meta.url), {
    workerData: { recorderSource, indexURL: values['index-url'] },
  });
  const result = await new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Worker startup timed out.')), 60000);
    worker.on('error', reject);
    worker.on('exit', code => { if (code !== 0) reject(new Error(`Worker exited with code ${code}.`)); });
    worker.on('message', message => {
      if (message.type === 'ready') {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new Error('Execution stopped: worker deadline reached.')), hardTimeoutMs);
        worker.postMessage({ payloadJSON, source, seed });
      } else if (message.type === 'result') resolve(message);
      else if (message.type === 'error') reject(new Error(message.message));
    });
  });
  const output = { schemaVersion: 1, ...result, sourceLines: source.split(/\r\n?|\n/) };
  delete output.type;
  if (values.json) console.log(JSON.stringify(output));
  else {
    console.log(`Status: ${result.record.status}; steps: ${result.record.stats.steps}`);
    for (const question of result.quiz.questions) console.log(`${question.id}: ${question.prompt}\nAnswer: ${question.answer}; evidence lines: ${question.evidence.lines.join(', ')}`);
    if (result.quiz.reason) console.log(result.quiz.reason);
  }
  if (result.record.status !== 'ok') process.exitCode = 2;
} catch (error) {
  console.log(JSON.stringify({ error: String(error.message ?? error) }));
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  await worker?.terminate();
}
