'use strict';
const { parentPort } = require('node:worker_threads');
const { AsyncLocalStorage } = require('node:async_hooks');
const requests = new AsyncLocalStorage();
function progress() {
  const request = requests.getStore();
  const now = Date.now();
  if (parentPort && request && now - request.last >= 1000) { request.last = now; parentPort.postMessage({ id: request.id, progress: true }); }
}
progress.withRequest = (id, operation) => requests.run({ id, last: 0 }, operation);
module.exports = progress;
