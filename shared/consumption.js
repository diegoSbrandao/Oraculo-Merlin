'use strict';
(() => {
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  function quota(percent, resetAt, observedAt, live, now = Date.now()) {
    const expired = finite(resetAt) && resetAt <= now;
    const stale = !finite(observedAt) || now - observedAt > 10 * 60000;
    const valid = finite(percent) && percent >= 0 && !expired;
    return { used: valid ? Math.min(100, percent) : null,
      remaining: valid ? Math.max(0, 100 - percent) : null,
      resetAt: finite(resetAt) ? resetAt : null, observedAt,
      live: !!live && !stale, stale, expired };
  }
  function budget(used, limit) {
    if (!finite(used) || used < 0 || !finite(limit) || limit <= 0) return null;
    return { used, limit, remaining: Math.max(0, limit - used),
      excess: Math.max(0, used - limit), percent: used / limit * 100 };
  }
  function windows(snapshot, provider) {
    const data=snapshot.quotas?.[provider];
    return ['primary','secondary'].map(key=>{const q=data?.[key];return {...quota(q?.usedPercent,finite(q?.resetsAt)?q.resetsAt*1000:null,data?.observedAt,true),source:data?.source||null};});
  }
  const api = { quota, budget, windows };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.oraculoConsumption = api;
})();
