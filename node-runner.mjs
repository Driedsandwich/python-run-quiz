import { parentPort, workerData } from 'node:worker_threads';
import { createRecorder } from './runtime.mjs';
import { generateQuiz } from './quiz.mjs';

try {
  const recorder = await createRecorder(workerData);
  parentPort.postMessage({ type: 'ready' });
  parentPort.on('message', ({ payloadJSON, source, seed }) => {
    try {
      const record = recorder.recordJSON(payloadJSON);
      parentPort.postMessage({ type: 'result', record, quiz: generateQuiz(record, { seed, source }) });
    } catch (error) {
      parentPort.postMessage({ type: 'error', message: String(error.message ?? error) });
    }
  });
} catch (error) {
  parentPort.postMessage({ type: 'error', message: String(error.message ?? error) });
}
