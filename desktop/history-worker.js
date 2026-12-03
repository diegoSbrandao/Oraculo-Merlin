"use strict";
const { parentPort, workerData } = require('worker_threads');
if (workerData.home) require('os').homedir = () => workerData.home;
const usage = require('./usage');
const cache = new Map();
const methods = {
  providersSnapshot: () => require('./providers-local').getSnapshot(),
  antigravitySnapshot: () => require('./antigravity').getSnapshot(),
  listSessions: () => require('./sessions').listSessions(),
  sessionDetail: key => require('./sessions').sessionDetail(key),
  sessionSkills: key => require('./sessions').sessionSkills(key),
  analysisInput: key => require('./sessions').analysisInput(key),
  titleInput: key => require('./sessions').titleInput(key),
};
parentPort.on('message', ({ id, method, args }) => require('./history-progress').withRequest(id, async () => {
  try {
    const key = JSON.stringify([method, args]);
    const previous = cache.get(key);
    if (previous && Date.now() - previous.at < 60000) {
      parentPort.postMessage({ id, value: previous.value }); return;
    }
    const value = await (methods[method] ? methods[method](...args) : usage[method](...args));
    if (!['sessionDetail', 'sessionSkills', 'analysisInput', 'titleInput'].includes(method)) cache.set(key, { at: Date.now(), value });
    parentPort.postMessage({ id, value });
  } catch (error) { parentPort.postMessage({ id, error: error.message }); }
}));
