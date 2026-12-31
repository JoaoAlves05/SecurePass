const spawnWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

// Resolves to null when there is no estimate, so that nothing ever waits on the estimator to work.
export function createStrengthClient({ spawn = spawnWorker, timeoutMs = 3000 } = {}) {
  let worker = null;
  let lastId = 0;
  const pending = new Map();
  const settle = (id, result) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    request.resolve(result);
  };
  // A hung or broken worker is dropped. The next request starts a new one; nothing is retried.
  const discard = () => {
    worker?.terminate();
    worker = null;
    for (const id of [...pending.keys()]) settle(id, null);
  };
  const start = () => {
    worker = spawn();
    worker.onmessage = ({ data }) => settle(data.id, data.failed ? null : data.result);
    worker.onerror = event => { event.preventDefault?.(); discard(); };
    worker.onmessageerror = discard;
  };
  return {
    assess(password) {
      return new Promise(resolve => {
        const id = ++lastId;
        pending.set(id, { resolve, timer: setTimeout(discard, timeoutMs) });
        try {
          if (!worker) start();
          worker.postMessage({ id, password });
        } catch {
          discard();
        }
      });
    }
  };
}

// For a field that is being typed in: waits for a pause and renders only the newest answer.
export function createLatestAssessment(assess, { delayMs = 150 } = {}) {
  let timer;
  let version = 0;
  return {
    update(password, render) {
      const current = ++version;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const result = await assess(password);
        if (current === version) render(result);
      }, delayMs);
    },
    cancel() {
      version++;
      clearTimeout(timer);
    }
  };
}

let shared;
export const assessStrength = password => (shared ||= createStrengthClient()).assess(password);
