'use strict';
// The mascot: speaks about what Claude Code and Codex are doing in the
// terminals, plus quota alerts. Roams, teleports and can be dragged.
// The speech balloon (status, clock and message) always sits beside the
// mascot and is hidden while it moves, so the two never overlap.
(() => {
  const NAME = 'MERLIN';
  const PANEL_W = 372, PANEL_H = 620;
  const ZONES = { left: [10, 20], right: [218, 226] }, Y = [60, 70], HOME = { x: 14, y: 64 };
  const wrap = document.getElementById('hex'), body = document.getElementById('hexBody'), video = document.getElementById('hexVideo');
  const face = wrap.querySelector('.hx-face'), panel = document.getElementById('panel'), scene = document.getElementById('limitScene');
  const statusEl = document.getElementById('hexStatus'), bubbleEl = document.getElementById('hexBubble'), bubbleBox = document.getElementById('bubbleBox');
  const RATES = { sleep: 0.45, wave: 1.25, held: 1.6, work: 1.15, alert: 1.3, think: 1.05 };
  const SLEEP_AFTER = 40000, READ_CYCLE = 45000, READ_FOR = 10000, WORK_FRESH = 180000, DONE_FRESH = 120000;
  const t0 = Date.now();
  const s = { x: HOME.x, y: HOME.y, face: 1, moving: false, drag: false, tp: '', roams: 0, nextRoam: Date.now() + 8000,
    ev: null, evUntil: 0, lastAct: Date.now(), activity: null, autonomous: true, reduced: false, cine: null,
    ctx: { label: 'Claude', low: false, lowInfo: '', limit: 80, noQuota: false, attention: false }, waiting: [] };
  document.getElementById('hexName').textContent = NAME;
  const ledEl = document.getElementById('hexLed');
  let state = { visual: 'idle', label: 'VIGIANDO', text: '' }, moveTimer = 0, tpTimers = [], dragState = null, skipClick = false, evTimer = 0;
  const osReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => s.reduced || osReduced.matches;
  const clamp = (v, [a, b]) => Math.max(a, Math.min(b, v));
  const onLeft = x => x + 68 <= 186;

  // ---------- what the mascot says ----------
  // What the agents are doing, as the mascot says it. `phrase` comes from
  // terminal-activity.js (e.g. "rodando os testes", "editando app.css").
  const shortProject = name => (name && name.length > 22 ? name.slice(0, 21) + '…' : name || '');
  const where = a => (a.project ? ' em ' + shortProject(a.project) : '');
  const KINDS = {
    prompt: ['think', 'OUVINDO'], thinking: ['think', 'PENSANDO'], read: ['work', 'LENDO'], list: ['work', 'LENDO'],
    search: ['think', 'PROCURANDO'], edit: ['work', 'ESCREVENDO'], command: ['work', 'CONJURANDO'], test: ['work', 'TESTANDO'],
    git: ['work', 'VERSIONANDO'], install: ['work', 'INSTALANDO'], build: ['work', 'COMPILANDO'], web: ['think', 'PESQUISANDO'],
    agent: ['work', 'CONVOCANDO'], skill: ['work', 'USANDO SKILL'], plan: ['think', 'PLANEJANDO'], ask: ['wave', 'AGUARDANDO'],
    tool: ['work', 'TRABALHANDO'], done: ['idle', 'CONCLUÍDO'],
  };
  function speak(a) {
    const [visual, label] = KINDS[a.kind];
    if (a.kind === 'prompt') return { visual, label, text: 'Você chamou o ' + a.tool + where(a) + '. Ele está lendo o seu pedido.' };
    if (a.kind === 'thinking') return { visual, label, text: 'O ' + a.tool + ' está pensando no próximo passo' + where(a) + '…' };
    if (a.kind === 'done') return { visual, label, text: 'O ' + a.tool + ' terminou' + where(a) + '. Sua vez de falar.' };
    if (a.kind === 'ask') return { visual, label, text: 'O ' + a.tool + ' está ' + (a.phrase || 'esperando você') + ' no terminal' + where(a) + '.' };
    if (a.kind === 'agent') return { visual, label, text: 'O ' + a.tool + ' ' + (a.phrase || 'chamou um subagente') + '.' };
    return { visual, label, text: 'O ' + a.tool + ' está ' + (a.phrase || 'trabalhando') + where(a) + '.' };
  }
  const ACTIONS = Object.fromEntries(Object.keys(KINDS).map(kind => [kind, speak]));
  function freshActivity(now) {
    const a = s.activity; if (!a || !ACTIONS[a.kind]) return null;
    const age = now - a.at;
    return age <= (a.kind === 'done' ? DONE_FRESH : WORK_FRESH) ? a : null;
  }
  // Terminals stopped waiting for the user (waiting.js): stays on until answered.
  const WAIT_SAYS = { reply: 'terminou e espera sua resposta', question: 'te fez uma pergunta', approval: 'pede sua aprovação', stalled: 'parou: talvez espere sua aprovação' };
  function since(ms) { const m = Math.floor(ms / 60000); return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : 'há ' + Math.floor(m / 60) + ' h'; }
  function waitingSpeech(now) {
    const w = s.waiting;
    if (w.length === 1) { const a = w[0]; return { visual: 'wave', label: 'ESPERANDO VOCÊ', text: 'O ' + a.tool + where(a) + ' ' + WAIT_SAYS[a.kind] + ' (' + since(now - a.since) + ').' }; }
    const names = [...new Set(w.map(a => a.tool + where(a)))];
    return { visual: 'wave', label: 'ESPERANDO VOCÊ', text: w.length + ' terminais esperam você: ' + (names.length <= 2 ? names.join(' e ') : names.slice(0, 2).join(', ') + ' e mais ' + (names.length - 2)) + '.' };
  }
  function ago(ms) { const m = Math.round(ms / 60000); return m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.round(m / 60) + ' h' : 'há ' + Math.round(m / 1440) + ' d'; }
  function compute(now) {
    if (s.cine) return { visual: 'alert', label: 'AVISO DE LIMITE', text: s.cine.provider + ' · ' + s.cine.window + ': ' + s.cine.used + '% usado. Você pediu aviso em ' + s.cine.limit + '%.' };
    // A terminal waiting for you is said before any short reaction (tab change, wave).
    if (s.waiting.length && !(s.ev === 'held' && now < s.evUntil)) return waitingSpeech(now);
    if (s.ev && now < s.evUntil) {
      if (s.ev === 'held') return { visual: 'held', label: 'LEVITANDO', text: 'Ei! Cuidado com o cajado.' };
      if (s.ev === 'wave') return { visual: 'wave', label: 'SALVE', text: 'Salve. Tudo sob controle.' };
      if (s.ev === 'think') return { visual: 'think', label: 'ANALISANDO', text: 'Lendo a quota de ' + s.ctx.label + '…' };
    }
    if (s.ctx.attention) return { visual: 'wave', label: 'AGUARDANDO', text: 'O Claude Code está esperando sua resposta no terminal.' };
    const live = freshActivity(now);
    if (live) return ACTIONS[live.kind](live);
    if (now - s.lastAct > SLEEP_AFTER) return { visual: 'sleep', label: 'MEDITANDO', text: 'Terminais em silêncio. Medito, mas os sigilos seguem vigiando.' };
    if (s.ctx.low) return { visual: 'alert', label: 'ALERTA', text: 'Passou do seu limite de ' + s.ctx.limit + '%. ' + s.ctx.lowInfo + '. Segura o ritmo.' };
    if (s.autonomous && (now - t0) % READ_CYCLE >= READ_CYCLE - READ_FOR) return { visual: 'work', label: 'LENDO', text: 'Lendo o grimório: somando os tokens dos registros locais…' };
    if (s.ctx.noQuota) return { visual: 'idle', label: 'VIGIANDO', text: s.ctx.label + ' conectado, mas a conta não revelou a quota.' };
    if (s.activity && ACTIONS[s.activity.kind]) return { visual: 'idle', label: 'VIGIANDO', text: 'Terminais em silêncio. O último passo do ' + s.activity.tool + where(s.activity) + ' foi ' + ago(now - s.activity.at) + (s.activity.phrase ? ': ' + s.activity.phrase + '.' : '.') };
    return { visual: 'idle', label: 'VIGIANDO', text: 'Terminais em silêncio. Sigo de olho nas suas quotas.' };
  }

  // ---------- render ----------
  function playVideo() {
    if (reduced() || document.hidden) { if (!video.paused) video.pause(); if (reduced()) video.currentTime = 0; return; }
    const rate = RATES[state.visual] || 1;
    if (video.playbackRate !== rate) video.playbackRate = rate;
    if (video.paused) { const p = video.play(); if (p && p.catch) p.catch(() => {}); }
  }
  function render() {
    state = compute(Date.now());
    const cls = 'hx m-' + state.visual;
    if (body.className !== cls) body.className = cls;
    if (statusEl.textContent !== state.label) statusEl.textContent = state.label;
    ledEl.className = 'nx-led' + (state.visual === 'alert' || s.waiting.length ? ' amber' : state.visual === 'sleep' ? ' off' : '');
    bubbleBox.classList.toggle('waiting', !!s.waiting.length && !s.cine);
    if (bubbleEl.textContent !== state.text) bubbleEl.textContent = state.text;
    wrap.style.left = s.x + 'px'; wrap.style.top = s.y + 'px';
    const tilt = s.drag ? s.face * 8 : s.moving ? s.face * 4 : 0;
    face.style.transform = 'scaleX(' + s.face + ') rotate(' + tilt + 'deg)';
    wrap.classList.toggle('is-drag', s.drag);
    wrap.classList.toggle('tp-out', s.tp === 'out');
    wrap.classList.toggle('tp-in', s.tp === 'in');
    wrap.classList.remove('is-hidden');
    scene.classList.toggle('is-on', !!s.cine && !reduced());
    bubbleBox.classList.toggle('cine', !!s.cine);
    const away = !s.cine && (s.drag || s.moving || !!s.tp || s.y > Y[1] + 4 || s.y < Y[0] - 4 || !(s.x <= ZONES.left[1] || s.x >= ZONES.right[0]));
    bubbleBox.classList.toggle('away', away);
    if (s.cine) bubbleBox.classList.remove('left');
    else if (!away) bubbleBox.classList.toggle('left', !onLeft(s.x));
    playVideo();
  }

  // ---------- movement ----------
  function setPos(x, y, snap) {
    wrap.classList.toggle('snap', !!snap);
    s.face = x < s.x ? -1 : x > s.x ? 1 : s.face; s.x = x; s.y = y;
  }
  function glide(x, y) {
    if (reduced()) { setPos(x, y, true); render(); return; }
    setPos(x, y, false); s.moving = true; render();
    clearTimeout(moveTimer); moveTimer = setTimeout(() => { s.moving = false; render(); }, 1800);
  }
  function teleport(x, y) {
    if (reduced()) { setPos(x, y, true); render(); return; }
    tpTimers.forEach(clearTimeout); s.tp = 'out'; render();
    tpTimers = [setTimeout(() => {
      setPos(x, y, true); s.tp = 'in'; render();
      tpTimers.push(setTimeout(() => { s.tp = ''; wrap.classList.remove('snap'); render(); }, 400));
    }, 320)];
  }
  // Nearest resting point beside the balloon.
  function restFor(x, y) { return { x: Math.round(onLeft(x) ? clamp(x, ZONES.left) : clamp(x, ZONES.right)), y: Math.round(clamp(y, Y)) }; }
  function roam() {
    const now = Date.now();
    if (!s.autonomous || s.cine || s.drag || s.tp || s.moving || state.visual === 'work' || reduced()) return;
    if (state.visual === 'sleep' || now < s.nextRoam) return;
    const side = onLeft(s.x) ? 'right' : 'left', z = ZONES[side];
    const x = Math.round(z[0] + Math.random() * (z[1] - z[0])), y = Math.round(Y[0] + Math.random() * (Y[1] - Y[0]));
    s.roams++; s.nextRoam = now + 9000 + Math.random() * 7000;
    if (s.roams % 3 === 0) teleport(x, y); else glide(x, y);
  }
  function fire(ev, ms) { const now = Date.now(); s.ev = ev; s.evUntil = now + ms; s.lastAct = now; render(); clearTimeout(evTimer); evTimer = setTimeout(render, ms + 20); }
  function scale() { const r = panel.getBoundingClientRect(); return r.width ? r.width / PANEL_W : 1; }

  wrap.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { wrap.setPointerCapture(e.pointerId); } catch {}
    dragState = { x: e.clientX, y: e.clientY, wx: s.x, wy: s.y, sc: scale(), moved: false };
  });
  wrap.addEventListener('pointermove', e => {
    const d = dragState; if (!d) return;
    const dx = (e.clientX - d.x) / d.sc, dy = (e.clientY - d.y) / d.sc;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    const now = Date.now();
    if (!d.moved) { d.moved = true; s.drag = true; s.tp = ''; s.ev = 'held'; s.evUntil = now + 600000; }
    s.x = Math.round(Math.max(-12, Math.min(PANEL_W - 124, d.wx + dx)));
    s.y = Math.round(Math.max(0, Math.min(PANEL_H - 133, d.wy + dy)));
    s.face = dx < 0 ? -1 : 1; s.lastAct = now;
    wrap.classList.add('snap'); render();
  });
  function endDrag() {
    const d = dragState; dragState = null;
    if (!d || !d.moved) return;
    const now = Date.now();
    skipClick = true; setTimeout(() => { skipClick = false; }, 60);
    s.drag = false; wrap.classList.remove('snap');
    s.ev = 'wave'; s.evUntil = now + 1500; s.lastAct = now; s.nextRoam = now + 15000;
    const rest = restFor(s.x, s.y);
    if (rest.x !== s.x || rest.y !== s.y) glide(rest.x, rest.y); else render();
  }
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
  wrap.addEventListener('mouseenter', () => { if (!(s.ev === 'wave' && Date.now() < s.evUntil)) fire('wave', 1800); });
  wrap.addEventListener('click', () => { if (!skipClick) fire('wave', 2200); });
  let raf = 0;
  document.addEventListener('mousemove', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0; const now = Date.now();
      const wasAsleep = state.visual === 'sleep';
      s.lastAct = now;
      if (wasAsleep) fire('wave', 1800);
    });
  });
  document.addEventListener('visibilitychange', playVideo);
  osReduced.addEventListener?.('change', render);
  setInterval(() => { if (!document.hidden) { render(); roam(); } }, 1000);

  // ---------- terminal activity ----------
  function setActivity(activity) {
    if (!activity || !Number.isFinite(activity.at)) return;
    const fresh = Date.now() - activity.at < WORK_FRESH;
    s.activity = activity;
    if (fresh) s.lastAct = Math.max(s.lastAct, activity.at);
    render();
  }
  // ---------- limit alert scene ----------
  // Local highlight; no historical screen recording is distributed.
  let cineTimer = 0, cineDone = null;
  function endCine() {
    clearTimeout(cineTimer);
    if (!s.cine) return;
    s.cine = null; try { scene.pause(); } catch {}
    const now = Date.now(); s.lastAct = now; s.nextRoam = now + 9000;
    wrap.classList.remove('snap'); render();
    const done = cineDone; cineDone = null; if (done) done();
  }
  function startCine(info) {
    endCine();
    clearTimeout(cineTimer); dragState = null; s.drag = false; s.tp = ''; s.moving = false; s.ev = null;
    setPos(HOME.x, HOME.y, true); s.cine = info; s.lastAct = Date.now(); render();
    const finished = new Promise(resolve => { cineDone = resolve; });
    cineTimer = setTimeout(endCine, 6000);
    return finished;
  }

  if (window.oraculoApi?.onTerminalActivity) {
    window.oraculoApi.onTerminalActivity(setActivity);
    window.oraculoApi.getTerminalActivity().then(setActivity).catch(() => {});
  }
  render();

  window.oraculoHex = {
    fire, setActivity, startCine, endCine,
    get inScene() { return !!s.cine; },
    setContext(ctx) { s.ctx = { ...s.ctx, ...ctx }; render(); },
    setWaiting(items) { s.waiting = Array.isArray(items) ? items : []; if (s.waiting.length) s.lastAct = Date.now(); render(); },
    get waiting() { return s.waiting; },
    setReducedMotion(value) { s.reduced = !!value; document.body.classList.toggle('reduce-motion', s.reduced); if (s.reduced) setPos(s.x, s.y, true); render(); },
    // Autonomy (roaming and the reading cycle) can be paused, e.g. by automated tests.
    setAutonomy(value) { s.autonomous = !!value; render(); },
    roamNow() { const keep = s.autonomous; s.autonomous = true; s.nextRoam = 0; s.lastAct = Date.now(); roam(); s.autonomous = keep; },
    get mood() { return state.visual; },
    get label() { return state.label; },
    get position() { return { x: s.x, y: s.y }; },
  };
})();
