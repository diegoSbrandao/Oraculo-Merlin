'use strict';
const { Worker } = require('node:worker_threads');
const path = require('node:path');
function createHistoryClient({ WorkerClass = Worker, idleMs = 30000, maxMs = 300000 } = {}) {
  let worker = null, counter = 0, tainted = false;
  const pending = new Map(), inFlight = new Map();
  function fail(error) {
    for (const request of pending.values()) { clearTimeout(request.idle); clearTimeout(request.deadline); request.reject(error); }
    pending.clear(); inFlight.clear();
  }
  function stop(error) { const current = worker; worker = null; fail(error); current?.terminate(); }
  function retireIfIdle() { if (tainted && pending.size === 0) { const current = worker; worker = null; tainted = false; current?.terminate(); } }
  function expire(id, error) {
    const request = pending.get(id); if (!request) return;
    clearTimeout(request.idle); clearTimeout(request.deadline); pending.delete(id); request.reject(error); tainted = true; retireIfIdle();
  }
  function arm(request) {
    clearTimeout(request.idle);
    request.idle = setTimeout(() => expire(request.id, Error('Leitura de histórico sem progresso no prazo configurado.')), idleMs);
  }
  function start() {
    if (worker) return worker;
    const current = new WorkerClass(path.join(__dirname, 'history-worker.js'), { workerData: { home: require('node:os').homedir() }, resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32 } });
    worker = current; tainted = false;
    current.on('message', ({ id, value, error, progress }) => {
      if (current !== worker) return;
      if (progress) { const request = pending.get(id); if (request) arm(request); return; }
      const request = pending.get(id); if (!request) return;
      pending.delete(id); clearTimeout(request.idle); clearTimeout(request.deadline);
      error ? request.reject(Error(error)) : request.resolve(value);
      retireIfIdle();
    });
    current.on('error', error => { if (worker === current) stop(error); });
    current.on('exit', () => { if (worker === current) { worker = null; fail(Error('O processamento do histórico foi interrompido; reduza o período ou o volume de registros.')); } });
    return current;
  }
  function call(method, ...args) {
    const key = JSON.stringify([method, args]);
    if (inFlight.has(key)) return inFlight.get(key);
    const promise = new Promise((resolve, reject) => {
      const current = start(), id = ++counter;
      const request = { id, resolve, reject, idle: null, deadline: setTimeout(() => expire(id, Error('Histórico excedeu o prazo máximo configurado.')), maxMs) };
      pending.set(id, request); arm(request); current.postMessage({ id, method, args });
    });
    inFlight.set(key, promise);
    promise.then(() => inFlight.delete(key), () => inFlight.delete(key));
    return promise;
  }
  return { call, close: () => stop(Error('Leitor de histórico encerrado.')) };
}
const client = createHistoryClient();
module.exports = new Proxy({}, { get: (_target, name) => name === 'createHistoryClient' ? createHistoryClient : name === 'close' ? client.close : (...args) => client.call(name, ...args) });
