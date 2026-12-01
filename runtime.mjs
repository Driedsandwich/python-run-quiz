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
  const recordJSON = runtime.globals.get('record_json');
  return {
    pythonVersion: runtime.runPython('sys.version.split()[0]'),
    record(payload) { return JSON.parse(recordJSON(JSON.stringify(payload))); },
    dispose() { recordJSON.destroy(); },
  };
}
