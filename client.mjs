/** UI-independent module worker lifecycle, including a main-thread hard deadline. */
export class QuizWorkerClient {
  constructor({ indexURL, workerURL = new URL('./worker.mjs', import.meta.url), hardTimeoutMs = 8000,
    startupTimeoutMs = 60000 } = {}) {
    this.options = { indexURL, workerURL, hardTimeoutMs, startupTimeoutMs };
    this.serial = 0;
    this.worker = null;
    this.pending = null;
    this.ready = null;
  }

  start() {
    if (this.ready) return this.ready;
    const worker = this.worker = new Worker(this.options.workerURL, { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      this.startReject = reject;
      this.startTimer = setTimeout(() => this.stop('Worker startup timed out.'), this.options.startupTimeoutMs);
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        if (data.type === 'ready') {
          clearTimeout(this.startTimer);
          this.startReject = null;
          resolve(data);
        } else if (data.type === 'result' && this.pending?.id === data.id) {
          const pending = this.pending;
          clearTimeout(pending.timer);
          this.pending = null;
          pending.resolve(data);
        } else if (data.type === 'error') {
          this.stop(data.message);
        }
      };
      worker.onerror = event => { if (worker === this.worker) this.stop(event.message || 'Worker failed.'); };
      worker.postMessage({ type: 'init', indexURL: this.options.indexURL });
    });
    return this.ready;
  }

  async run(payload, { seed = 197, hardTimeoutMs = this.options.hardTimeoutMs } = {}) {
    const ready = this.start();
    const worker = this.worker;
    await ready;
    if (worker !== this.worker) throw new Error('Execution stopped by user.');
    if (this.pending) throw new Error('A run is already in progress.');
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop('Execution stopped: worker deadline reached.'), hardTimeoutMs);
      this.pending = { id, resolve, reject, timer };
      this.worker.postMessage({ type: 'run', id, payload, seed });
    });
  }

  stop(message = 'Execution stopped by user.') {
    this.worker?.terminate();
    this.worker = null;
    clearTimeout(this.startTimer);
    this.startReject?.(new Error(message));
    this.startReject = null;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(new Error(message));
      this.pending = null;
    }
    this.ready = null;
  }

  restart() {
    this.stop();
    return this.start();
  }
}
