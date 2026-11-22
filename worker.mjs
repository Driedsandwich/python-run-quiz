import { createRecorder } from './runtime.mjs';
import { generateQuiz } from './quiz.mjs';

let recorder;
let initializing = false;
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      if (recorder || initializing) throw new Error('Worker is already initialized.');
      initializing = true;
      const source = await fetch(new URL('./recorder.py', import.meta.url)).then(r => {
        if (!r.ok) throw new Error(`Recorder fetch failed: ${r.status}`);
        return r.text();
      });
      recorder = await createRecorder({ recorderSource: source, indexURL: data.indexURL });
      // Core has no network work after initialization. Block common Python/JS bridges
      // from using these APIs accidentally; this is not a hostile-code sandbox.
      const blocked = () => { throw new Error('Network access is disabled during execution.'); };
      for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'Worker']) {
        Object.defineProperty(globalThis, name, { value: blocked, configurable: false, writable: false });
      }
      self.postMessage({ type: 'ready', pythonVersion: recorder.pythonVersion });
    } else if (data.type === 'run') {
      if (!recorder) throw new Error('Worker is not ready.');
      const record = recorder.record(data.payload);
      const quiz = generateQuiz(record, { seed: data.seed ?? 197, source: data.payload.source });
      self.postMessage({ type: 'result', id: data.id, record, quiz });
    } else {
      throw new Error('Unknown worker message.');
    }
  } catch (error) {
    self.postMessage({ type: 'error', id: data.id, message: String(error.message ?? error) });
  }
};
