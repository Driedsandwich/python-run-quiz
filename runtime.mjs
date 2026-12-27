/** Shared Pyodide bootstrap. recorderSource is the exact recorder.py file. */
export async function createRecorder({ recorderSource, indexURL } = {}) {
  const node = typeof process !== 'undefined' && Boolean(process.versions?.node);
  const defaultIndex = node ? './node_modules/pyodide/' : './vendor/pyodide/';
  const base = new URL(indexURL || defaultIndex, import.meta.url).href;
  const directory = base.endsWith('/') ? base : `${base}/`;
  const { loadPyodide } = await import(`${directory}pyodide.mjs`);
  const runtime = await loadPyodide({
    indexURL: node && directory.startsWith('file:') ? new URL(directory).pathname : directory,
    stdout: () => {}, stderr: () => {},
  });
  runtime.runPython(recorderSource);
  const pythonRecord = runtime.globals.get('record_json');
  const recordJSON = payloadJSON => JSON.parse(pythonRecord(payloadJSON));
  return {
    pythonVersion: runtime.runPython('sys.version.split()[0]'),
    record(payload) { return recordJSON(JSON.stringify(payload)); },
    recordJSON,
    dispose() { pythonRecord.destroy(); },
  };
}
