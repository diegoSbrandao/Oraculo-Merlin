'use strict';
(() => {
  function format(resetAt, now = Date.now()) {
    if (!Number.isFinite(resetAt) || resetAt <= 0) return '—';
    const seconds = Math.ceil((resetAt - now) / 1000);
    if (seconds <= 0) return 'Aguardando atualização';
    const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600);
    const minutes = Math.floor(seconds % 3600 / 60), remaining = seconds % 60;
    const pad = n => String(n).padStart(2, '0');
    return days ? `${days}d ${pad(hours)}h ${pad(minutes)}m` : `${pad(hours)}h ${pad(minutes)}m ${pad(remaining)}s`;
  }
  function fromNote(note, observedAt) {
    if (!Number.isFinite(observedAt) || typeof note !== 'string' || !/reset.*\bin\b/i.test(note)) return null;
    const duration = note.match(/\bin\s+(.+)/i)?.[1];
    if (!duration) return null;
    let ms = 0, found = false;
    const units = { d: 86400000, h: 3600000, m: 60000, s: 1000 };
    for (const match of duration.matchAll(/(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![A-Za-z])/gi)) {
      found = true; ms += Number(match[1]) * units[match[2][0].toLowerCase()];
    }
    return found ? observedAt + ms : null;
  }
  const api = { format, fromNote };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') {
    window.oraculoTime = api;
    function tick() {
      if (document.hidden) return;
      for (const el of document.querySelectorAll('[data-reset-at]')) {
        const text = format(Number(el.dataset.resetAt));
        if (el.textContent !== text) el.textContent = text;
      }
    }
    // Chromium can throttle timers while the window is covered or hidden.
    // Always recalculate from the absolute timestamp when the user returns.
    api.tick = tick;
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    document.addEventListener('pointerover', tick, { passive: true });
    setInterval(tick, 1000);
  }
})();
