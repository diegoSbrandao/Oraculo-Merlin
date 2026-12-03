'use strict';
// Compact panel: tabs, account line, quota cards, registered usage, accounts and preferences.
(() => {
  const api = window.oraculoApi;
  const $ = id => document.getElementById(id);
  const PROVIDERS = ['claude', 'codex', 'gemini'];
  const LABEL = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
  const ACCOUNT_KEY = { claude: 'claude', codex: 'chatgpt', gemini: 'gemini' };
  const SOURCE = { claude: 'status oficial', codex: 'cliente Codex', gemini: 'Antigravity CLI' };
  const STATUS = { unknown: 'Aguardando verificação', connected: 'Conectado', disconnected: 'Não conectado', configured: 'Configurado no cliente, falta validar',
    other_auth: 'Outro método de autenticação', not_installed: 'Cliente oficial não encontrado', connecting: 'Aguardando autenticação…', error: 'Falha na verificação' };
  const ACCOUNTS = [
    { key: 'claude', name: 'Claude Code', how: 'Quota da barra de status oficial', login: 'Entrar' },
    { key: 'chatgpt', name: 'ChatGPT / Codex', how: 'Conta e quota pelo cliente oficial Codex', login: 'Entrar' },
    { key: 'gemini', name: 'Gemini / Antigravity', how: 'Quota pelo Antigravity CLI oficial', login: 'Entrar' },
  ];
  let snapshot = null, connections = {}, selected = 'claude', limit = { enabled: true, percent: 80 };
  const WINDOW_LABEL = ['Rodada atual', 'Semanal'];
  try { const saved = localStorage.getItem('oraculo-provider'); if (PROVIDERS.includes(saved)) selected = saved; } catch {}

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const hhmm = ms => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const plan = p => (p ? String(p).replace(/^\w/, c => c.toUpperCase()) : null);

  function quotas(provider = selected) {
    if (!snapshot) return [null, null];
    return window.oraculoConsumption.windows(snapshot, provider);
  }
  const usedOf = q => Math.round(100 - q.remaining);
  function overLimit(q) { return limit.enabled && q && q.remaining !== null && 100 - q.remaining >= limit.percent; }
  function led(state) { return el('span', 'nx-led' + (state === 'amber' ? ' amber' : state === 'red' ? ' red' : state === 'off' ? ' off' : '')); }
  // Usage colors: green up to 55% used, amber from 56% to 84%, red from 85%.
  // Independent from the limit alert, which only drives the warning.
  const BAND_COLOR = { ok: '#3dffb0', mid: '#ffb547', high: '#ff5c6c' };
  const BAND_LED = { ok: 'on', mid: 'amber', high: 'red' };
  function bandOf(q) { const used = usedOf(q); return used >= 85 ? 'high' : used >= 56 ? 'mid' : 'ok'; }
  function agoText(ms) {
    const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
    return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.floor(m / 60) + ' h' : 'há ' + Math.floor(m / 1440) + (Math.floor(m / 1440) === 1 ? ' dia' : ' dias');
  }

  // ---------- usage pace ----------
  // Readings of the official quota are kept per provider x window (only inside
  // the current renewal window) to estimate the usage rate in % per hour.
  const RATE_KEY = 'oraculo-rate-v1';
  let rates = {};
  try { rates = JSON.parse(localStorage.getItem(RATE_KEY)) || {}; } catch {}
  function recordReadings() {
    if (!snapshot) return;
    let changed = false;
    for (const p of PROVIDERS) quotas(p).forEach((q, i) => {
      if (!q || q.remaining === null || !q.observedAt) return;
      // Same window while the renewal time stays within 5 minutes (services round it differently between readings).
      const key = p + ':' + i, used = 100 - q.remaining, same = rates[key] && Math.abs((rates[key].resetAt || 0) - (q.resetAt || 0)) < 300000, list = same ? rates[key].list : [];
      const last = list[list.length - 1];
      if (last && (q.observedAt <= last.t || used < last.u)) { if (used < last.u) { rates[key] = { resetAt: q.resetAt, list: [{ t: q.observedAt, u: used }] }; changed = true; } return; }
      list.push({ t: q.observedAt, u: used }); if (list.length > 60) list.splice(0, list.length - 60);
      rates[key] = { resetAt: q.resetAt, list }; changed = true;
    });
    if (changed) try { localStorage.setItem(RATE_KEY, JSON.stringify(rates)); } catch {}
  }
  function rateOf(key) {
    const list = rates[key]?.list || [];
    if (list.length < 2) return null;
    const first = list[0], last = list[list.length - 1], hours = (last.t - first.t) / 3600000;
    return hours >= 0.25 ? Math.max(0, (last.u - first.u) / hours) : null;
  }
  const ROUND_HOURS = 5;
  // A window only starts on the first use. Until then the service reports 0%
  // and a renewal of "now + full window" that moves with the clock (seen on
  // Gemini: 5h bucket always ~5h01 ahead), so there is no countdown or pace.
  const WINDOW_MS = [ROUND_HOURS * 3600000, 7 * 86400000];
  function notStarted(q, i) { return !!q && q.remaining !== null && q.remaining > 99.5 && !!q.resetAt && q.resetAt - Date.now() > WINDOW_MS[i] - 600000; }
  function pace(q, i) {
    const muted = 'muted';
    if (notStarted(q, i)) return { cap: i === 1 ? 'RITMO SEGURO' : 'NO RITMO ATUAL', value: 'Sem uso ainda', sub: (i === 1 ? 'semana' : 'rodada') + ' começa no 1º uso', tone: muted };
    // Nothing left: say it plainly instead of "Esgota em 0h00" or "Resta 0%".
    if (q && q.remaining !== null && q.remaining < 0.5) return { cap: i === 1 ? 'RITMO SEGURO' : 'NO RITMO ATUAL', value: 'Esgotado', sub: 'espere a renovação', tone: 'warn' };
    if (i === 1) {
      const cap = 'RITMO SEGURO';
      if (!q || q.remaining === null) return { cap, value: 'Sem dado da conta', sub: '', tone: muted };
      if (!q.resetAt) return { cap, value: 'Resta ' + Math.round(q.remaining) + '%', sub: 'renovação não informada', tone: 'plain' };
      const days = (q.resetAt - Date.now()) / 86400000;
      if (days < 1) return { cap, value: 'Resta ' + Math.round(q.remaining) + '%', sub: 'até a renovação', tone: 'plain' };
      return { cap, value: 'Até ' + Math.round(q.remaining / days) + '% por dia', sub: 'para durar até renovar', tone: 'plain' };
    }
    const cap = 'NO RITMO ATUAL';
    if (!q || q.remaining === null) return { cap, value: 'Sem dado da conta', sub: '', tone: muted };
    // Texts must fit one line of the half-width card (~20 characters).
    if (!q.resetAt) return { cap, value: 'Sem horário', sub: 'não dá para prever', tone: muted };
    // Recent rate from the readings when there are enough; otherwise the
    // average since the 5-hour round started.
    const used = 100 - q.remaining, hoursLeft = Math.max(0, (q.resetAt - Date.now()) / 3600000);
    let rate = rateOf(selected + ':' + i);
    if (rate === null) {
      const elapsed = ROUND_HOURS - hoursLeft;
      if (elapsed < 0.15) return { cap, value: 'Rodada começou', sub: 'ritmo em ~' + Math.max(1, Math.ceil((0.15 - elapsed) * 60)) + ' min', tone: muted };
      rate = used / elapsed;
    }
    const projected = used + rate * hoursLeft;
    if (projected >= 100 && rate > 0) {
      const minutes = Math.round((100 - used) / rate * 60), hh = Math.floor(minutes / 60), mm = minutes % 60;
      if (minutes < 1) return { cap, value: 'Esgota em instantes', sub: 'antes da renovação', tone: 'warn' };
      return { cap, value: 'Esgota em ' + hh + 'h' + String(mm).padStart(2, '0'), sub: 'antes da renovação', tone: 'warn' };
    }
    return { cap, value: 'Dura até renovar', sub: 'fecha com ~' + Math.round(projected) + '% de uso', tone: 'good' };
  }

  // ---------- render ----------
  function renderAccountRow() {
    const account = connections[ACCOUNT_KEY[selected]] || {};
    const line = $('accountLine');
    line.classList.toggle('off', !account.connected);
    line.replaceChildren(led(account.connected ? 'on' : 'amber'),
      document.createTextNode(account.connected ? 'Conectado' + (plan(account.plan) ? ' · ' + plan(account.plan) : '') : STATUS[account.status] || STATUS.unknown));
    const q = snapshot?.quotas?.[selected];
    $('quotaSource').textContent = q?.observedAt ? 'atualizado ' + agoText(q.observedAt) : 'sem consulta';
    $('quotaSource').title = q?.observedAt ? SOURCE[selected] + ' · ' + new Date(q.observedAt).toLocaleString('pt-BR') : '';
  }
  function renderQuotas() {
    const grid = $('quotaGrid'), list = quotas();
    grid.setAttribute('aria-labelledby', selected + 'Tab');
    grid.replaceChildren(...WINDOW_LABEL.map((label, i) => {
      const q = list[i], has = q && q.remaining !== null, over = has && overLimit(q), band = has ? bandOf(q) : null;
      const card = el('article', 'quota-card nx-card' + (!has ? ' empty' : ' band-' + band + (over ? ' warn' : '')));
      const top = el('div', 'quota-top'), badge = el('span', 'quota-badge');
      badge.append(led(!has ? 'off' : BAND_LED[band]), el('span', 'nx-cap', 'CONTA'));
      top.append(el('span', null, label), badge); card.append(top);
      const value = el('div', 'quota-value'), words = el('span', 'quota-words');
      words.append(el('span', null, 'usado'), el('span', 'quota-free', has ? Math.round(q.remaining) + '% livre' : ''));
      value.append(el('strong', null, has ? usedOf(q) + '%' : '—'), words); card.append(value);
      const bar = el('div', 'bar'), fill = el('div');
      bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', LABEL[selected] + ' · ' + label + ' · usado');
      bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
      if (has) { bar.setAttribute('aria-valuenow', String(usedOf(q))); fill.style.width = (100 - q.remaining) + '%'; }
      else { bar.setAttribute('aria-valuetext', 'não informado'); fill.style.width = '0%'; }
      bar.append(fill); card.append(bar);
      const foot = el('div', 'quota-foot');
      if (has && notStarted(q, i)) foot.append(el('span', null, 'renova'), el('strong', null, 'após o 1º uso'));
      else if (has && q.resetAt) { const clock = el('strong', 'nx-glow', window.oraculoTime.format(q.resetAt)); clock.dataset.resetAt = String(q.resetAt); foot.append(el('span', null, 'renova em'), clock); }
      else foot.append(el('span', null, has ? 'renovação não informada' : 'não informado'), el('strong', null, ''));
      card.append(foot);
      const info = pace(has ? q : null, i), box = el('div', 'quota-pace tone-' + info.tone);
      box.append(el('span', 'nx-cap', info.cap), el('strong', null, info.value), el('span', null, info.sub));
      box.title = info.value + (info.sub ? ' · ' + info.sub : '');
      card.append(box);
      return card;
    }));
  }

  // ---------- registered usage (sessions) ----------
  let sessionList = null, sessionsAt = 0, sessionsBusy = false, period = '7';
  try { if (localStorage.getItem('oraculo-usage-period') === '30') period = '30'; } catch {}
  async function refreshSessions(force) {
    if (sessionsBusy || (!force && Date.now() - sessionsAt < 300000)) return;
    sessionsBusy = true;
    try { sessionList = await api.listSessions(); sessionsAt = Date.now(); } catch {}
    finally { sessionsBusy = false; renderUsage(); }
  }
  // Share of tokens per model (top 3, the rest grouped in the third row) plus
  // one line of totals: tokens, main sessions and active time in the period.
  function renderUsage() {
    const tool = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini' }[selected];
    $('usageProvider').textContent = tool;
    for (const b of document.querySelectorAll('#usagePeriods button')) b.setAttribute('aria-pressed', String(b.dataset.period === period));
    const box = $('usageModels'), empty = $('usageEmpty'), totals = $('usageTotals');
    const showEmpty = text => { box.replaceChildren(); box.hidden = true; empty.hidden = false; empty.textContent = text; totals.textContent = ''; totals.hidden = true; };
    if (!sessionList) return showEmpty('Lendo registros…');
    const since = Date.now() - Number(period) * 86400000;
    const list = sessionList.filter(s => s.tool === selected && Date.parse(s.end) >= since);
    const byModel = new Map();
    for (const s of list) for (const [name, t] of s.modelTokens || []) {
      const m = byModel.get(name) || { tokens: 0, sessions: 0 }; m.tokens += t; m.sessions++; byModel.set(name, m);
    }
    const tokens = [...byModel.values()].reduce((sum, m) => sum + m.tokens, 0);
    if (!tokens) return showEmpty(selected === 'gemini' ? 'As sessões do Gemini não são lidas.' : 'Nenhuma sessão registrada no período.');
    const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
    const duration = ms => { const m = Math.round(ms / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'); };
    const pctOf = v => { const r = v / tokens * 100; return r < 1 ? '< 1%' : Math.round(r) + '%'; };
    const ranked = [...byModel].sort((a, b) => b[1].tokens - a[1].tokens).map(([name, m]) => ({ name, ...m }));
    const rows = ranked.length > 3
      ? [...ranked.slice(0, 2), { name: (ranked.length - 2) + ' outros modelos', tokens: ranked.slice(2).reduce((sum, m) => sum + m.tokens, 0), detail: ranked.slice(2).map(m => m.name).join(', ') }]
      : ranked;
    box.replaceChildren(...rows.map(m => {
      const li = el('li', 'usage-model'), head = el('div', 'usage-model-head'), bar = el('div', 'usage-model-bar'), fill = el('span');
      head.append(el('span', 'usage-model-name', m.name), el('strong', null, pctOf(m.tokens)));
      fill.style.width = Math.max(2, m.tokens / tokens * 100) + '%'; bar.append(fill); li.append(head, bar);
      li.title = (m.detail ? m.detail + '\n' : '') + compact.format(m.tokens) + ' tokens' + (m.sessions ? ' · ' + m.sessions + (m.sessions === 1 ? ' sessão' : ' sessões') : '');
      return li;
    }));
    box.hidden = false; empty.hidden = true; totals.hidden = false;
    const main = list.filter(s => !s.sub), subs = list.length - main.length, active = list.reduce((sum, s) => sum + (s.activeMs || 0), 0);
    const longest = main.reduce((best, s) => (!best || s.activeMs > best.activeMs ? s : best), null);
    // Kept short so it fits one line; subagents and the longest session go to the tooltip.
    const short = ms => { const m = Math.round(ms / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0'); };
    totals.textContent = compact.format(tokens) + ' tokens · ' + main.length + (main.length === 1 ? ' sessão' : ' sessões') + (active ? ' · ' + short(active) + ' ativo' : '');
    totals.title = 'Tokens incluem leitura de cache.' + (subs ? '\n' + subs + (subs === 1 ? ' subagente' : ' subagentes') + ' no período.' : '') + (longest && longest.activeMs ? '\nMaior sessão: ' + longest.title + ' · ' + duration(longest.activeMs) : '');
  }
  for (const b of document.querySelectorAll('#usagePeriods button')) b.addEventListener('click', () => {
    period = b.dataset.period; try { localStorage.setItem('oraculo-usage-period', period); } catch {} renderUsage();
  });

  function updateHex() {
    const list = quotas();
    const hitIndex = list.findIndex(overLimit), low = hitIndex >= 0;
    const lowInfo = low ? WINDOW_LABEL[hitIndex] + ': ' + usedOf(list[hitIndex]) + '% usado' : '';
    const noQuota = !!snapshot && list.every(q => !q || q.remaining === null) && !!connections[ACCOUNT_KEY[selected]]?.connected;
    window.oraculoHex.setContext({ label: LABEL[selected], low, lowInfo, limit: limit.percent, noQuota, attention: selected === 'claude' && !!snapshot?.attention });
  }
  // Tabs show the current round usage of each service.
  function renderTabs() {
    for (const p of PROVIDERS) {
      const tab = $(p + 'Tab'), on = p === selected, q = quotas(p)[0], has = q && q.remaining !== null;
      tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1;
      tab.querySelector('.tab-pct').textContent = has ? usedOf(q) + '%' : '—';
      tab.querySelector('.tab-pct').classList.toggle('none', !has);
      tab.querySelector('.tab-pct').style.color = has ? BAND_COLOR[bandOf(q)] : '';
      const fill = tab.querySelector('.tab-bar > span');
      fill.style.width = has ? (100 - q.remaining) + '%' : '0%';
      fill.style.background = !has ? '#3a3f6b' : BAND_COLOR[bandOf(q)];
      tab.setAttribute('aria-label', LABEL[p] + (has ? ', ' + usedOf(q) + '% usado na rodada atual' : ', quota não informada'));
    }
  }
  function renderAll() { recordReadings(); renderTabs(); renderAccountRow(); renderQuotas(); renderUsage(); updateHex(); renderMini(); }

  // ---------- tabs ----------
  for (const p of PROVIDERS) {
    const tab = $(p + 'Tab');
    tab.addEventListener('click', () => {
      if (selected !== p) { selected = p; try { localStorage.setItem('oraculo-provider', p); } catch {} }
      renderAll(); window.oraculoHex.fire('think', 1600);
    });
    tab.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      let i = PROVIDERS.indexOf(p);
      i = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (e.key === 'ArrowRight' ? 1 : -1) + 3) % 3;
      $(PROVIDERS[i] + 'Tab').click(); $(PROVIDERS[i] + 'Tab').focus();
    });
  }

  // ---------- header ----------
  // Layouts: compact panel, expanded with sessions, or the mini widget in the
  // screen corner (Minimizar). The mini goes back to the layout it came from.
  let layout = 'compact', beforeMini = 'compact', waitingItems = [];
  async function setLayout(next) {
    if (next === 'mini' && layout !== 'mini') beforeMini = layout;
    layout = next;
    document.body.classList.toggle('layout-expanded', layout === 'expanded');
    document.body.classList.toggle('layout-compact', layout === 'compact');
    document.body.classList.toggle('layout-mini', layout === 'mini');
    $('mini').hidden = layout !== 'mini';
    $('mini').classList.remove('is-opening');
    const video = $('miniVideo');
    if (layout === 'mini') { renderMini(); if (!document.body.classList.contains('reduce-motion')) video.play().catch(() => {}); } else video.pause();
    const label = layout === 'expanded' ? 'Recolher painel' : 'Expandir com sessões';
    $('layoutBtn').setAttribute('aria-label', label); $('layoutBtn').title = label;
    window.dispatchEvent(new CustomEvent('oraculo-layout', { detail: layout }));
    try { await api.setLayout(layout); } catch {}
  }
  $('layoutBtn').addEventListener('click', () => setLayout(layout === 'expanded' ? 'compact' : 'expanded'));
  $('minimizeBtn').addEventListener('click', () => setLayout('mini'));
  $('closeBtn').addEventListener('click', () => api.hideWindow());

  // ---------- mini widget ----------
  // Ring = % free of the current round of the selected service, colored by the
  // same usage bands as the panel (green / amber / red).
  const RING = { ok: ['#9b8cff', '#5ee6d0', 'rgba(94,230,208,.22)'], mid: ['#ffb547', '#ff9f43', 'rgba(255,181,71,.35)'], high: ['#ff5c6c', '#ff8a5c', 'rgba(255,92,108,.38)'] };
  function renderMini() {
    if (layout !== 'mini') return;
    const q = quotas()[0], has = !!q && q.remaining !== null, band = has ? bandOf(q) : null;
    const free = has ? Math.round(q.remaining) : null, deg = has ? Math.round(q.remaining * 3.6) : 0, [from, to, glow] = has ? RING[band] : [];
    const orb = $('miniOrb');
    orb.style.background = has ? 'conic-gradient(' + from + ' 0deg, ' + to + ' ' + deg + 'deg, #1d2142 ' + deg + 'deg 360deg)' : 'conic-gradient(#1d2142 0deg 360deg)';
    orb.style.boxShadow = has ? '0 0 18px ' + glow : 'none';
    // A terminal waiting for you takes over the pill (and the tile pulses amber); the ring stays.
    const wait = waitingItems[0];
    $('mini').classList.toggle('waiting', !!wait);
    $('miniPill').classList.toggle('waiting', !!wait);
    if (wait) {
      $('miniLed').className = 'nx-led amber';
      $('miniFree').textContent = waitingItems.length > 1 ? String(waitingItems.length) : '⏳';
      $('miniFree').classList.remove('none'); $('miniFree').style.color = '#ffb547';
      $('miniProv').textContent = waitingItems.length > 1 ? 'esperam você' : wait.tool + ' espera';
      $('miniPill').querySelector('span:last-child').firstChild.textContent = '';
      $('miniPill').setAttribute('aria-label', (waitingItems.length > 1 ? waitingItems.length + ' terminais esperam' : wait.tool + ' espera') + ' sua resposta. Clique para trocar de serviço.');
      return;
    }
    $('miniPill').querySelector('span:last-child').firstChild.textContent = 'livre · ';
    $('miniFree').textContent = has ? free + '%' : '—';
    $('miniFree').classList.toggle('none', !has);
    $('miniFree').style.color = has && band !== 'ok' ? BAND_COLOR[band] : '';
    $('miniLed').className = led(has ? BAND_LED[band] : 'off').className;
    $('miniProv').textContent = LABEL[selected];
    $('miniPill').setAttribute('aria-label', (has ? free + '% livre' : 'sem dado') + ' na rodada do ' + LABEL[selected] + '. Clique para trocar de serviço.');
  }
  $('miniPill').addEventListener('click', () => selectTab(PROVIDERS[(PROVIDERS.indexOf(selected) + 1) % PROVIDERS.length]));
  // Opening animation (grows from the corner), then the previous layout.
  let opening = null;
  function openFromMini() {
    if (opening || layout !== 'mini') return;
    const reduce = document.body.classList.contains('reduce-motion');
    $('mini').classList.add('is-opening');
    opening = setTimeout(() => { opening = null; setLayout(beforeMini); }, reduce ? 0 : 260);
  }
  $('miniOrb').addEventListener('click', openFromMini);
  $('miniExpand').addEventListener('click', openFromMini);
  // Click and hold anywhere on the mini (orb and pill included) to move it.
  // Past 4px it is a drag and the click that ends it is swallowed.
  { const tile = $('mini'); let drag = null, dragged = false;
    tile.addEventListener('pointerdown', e => {
      if (e.button !== 0 || layout !== 'mini') return;
      dragged = false;
      drag = { id: e.pointerId, sx: e.screenX, sy: e.screenY, wx: window.screenX, wy: window.screenY, moved: false };
    });
    tile.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.screenX - drag.sx, dy = e.screenY - drag.sy;
      if (!drag.moved) { if (Math.hypot(dx, dy) < 4) return; drag.moved = true; tile.classList.add('is-dragging'); try { tile.setPointerCapture(e.pointerId); } catch {} }
      api.moveMini(drag.wx + dx, drag.wy + dy);
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      dragged = drag.moved;
      drag = null; tile.classList.remove('is-dragging');
    };
    tile.addEventListener('pointerup', end); tile.addEventListener('pointercancel', end);
    tile.addEventListener('click', e => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true); }
  function updateClock() { $('clock').textContent = hhmm(Date.now()); }
  updateClock(); setInterval(updateClock, 10000);

  // ---------- overlays ----------
  let lastFocus = null;
  function openOverlay(id) {
    if (!document.querySelector('.overlay:not(.hidden)')) lastFocus = document.activeElement;
    for (const o of document.querySelectorAll('.overlay')) o.classList.toggle('hidden', o.id !== id);
    $(id).querySelector('.overlay-head .nx-ibtn').focus();
  }
  function closeOverlays() {
    for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden');
    (lastFocus && document.contains(lastFocus) ? lastFocus : $('accountsBtn')).focus();
  }
  function renderAccounts() {
    $('accountList').replaceChildren(...ACCOUNTS.map(a => {
      const data = connections[a.key] || {};
      const card = el('div', 'account-card' + (data.connected ? '' : ' off'));
      const info = el('div'); const status = el('span', 'status');
      if (data.connected) status.append('Conectado · ', el('span', null, plan(data.plan) || 'plano não informado'));
      else status.textContent = STATUS[data.status] || STATUS.unknown;
      info.append(el('strong', null, a.name), status, el('small', null, a.how));
      const button = el('button', 'nx-sbtn', data.connected ? 'Verificar' : a.login);
      button.type = 'button'; button.disabled = data.status === 'connecting';
      button.setAttribute('aria-label', (data.connected ? 'Verificar ' : 'Entrar em ') + a.name);
      button.addEventListener('click', async () => {
        button.disabled = true; $('accountsFeedback').textContent = 'Verificando ' + a.name + '…';
        try {
          if (data.connected) { connections = await api.refreshConnections(); $('accountsFeedback').textContent = 'Conexões verificadas às ' + hhmm(Date.now()) + '.'; }
          else { await api.connectProvider(a.key); $('accountsFeedback').textContent = 'Conclua o login na janela que abriu.'; }
        } catch { $('accountsFeedback').textContent = 'Não foi possível verificar ' + a.name + '.'; }
        renderAccounts(); renderAll();
      });
      card.append(info, button); return card;
    }));
  }
  $('accountsBtn').addEventListener('click', () => { renderAccounts(); openOverlay('accountsPanel'); window.oraculoHex.fire('think', 1400); });
  $('closeAccounts').addEventListener('click', closeOverlays);
  $('refreshConnections').addEventListener('click', async e => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Verificando…';
    try { connections = await api.refreshConnections(); $('accountsFeedback').textContent = 'Conexões verificadas às ' + hhmm(Date.now()) + '.'; }
    catch { $('accountsFeedback').textContent = 'Não foi possível verificar. Tente novamente.'; }
    finally { b.disabled = false; b.textContent = 'Verificar todas as conexões'; renderAccounts(); renderAll(); }
  });

  const prefs = { motion: $('reduceMotionToggle'), start: $('autoStartToggle'), startHint: $('autoStartHint'), feedback: $('preferencesFeedback') };
  const showStartHint = () => { prefs.startHint.textContent = prefs.start.checked ? 'Ligado: o Oráculo abre sozinho quando você entra no Windows.' : 'Desligado: abra o Oráculo pelo atalho quando quiser.'; };
  $('openPreferences').addEventListener('click', async () => {
    openOverlay('preferencesPanel'); prefs.feedback.textContent = 'Carregando…';
    try {
      const [settings, start] = await Promise.all([api.getSettings(), api.getAutoStart()]);
      prefs.motion.checked = settings.reduceMotion === true; prefs.start.checked = !!start; showStartHint(); prefs.feedback.textContent = '';
      $('analysisModel').value = settings.analysisModel || 'gpt-6-luna';
      $('sessionsDays').value = String(settings.sessionsDays ?? 0); $('sessionsPage').value = String(settings.sessionsPage ?? 40);
    } catch { prefs.feedback.textContent = 'Não foi possível carregar as preferências.'; }
  });
  $('closePreferences').addEventListener('click', () => { renderAccounts(); openOverlay('accountsPanel'); });
  $('savePreferences').addEventListener('click', async e => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const saved = await api.saveSettings({ analysisModel: $('analysisModel').value.trim(), reduceMotion: prefs.motion.checked, sessionsDays: Number($('sessionsDays').value), sessionsPage: Number($('sessionsPage').value) });
      window.oraculoHex.setReducedMotion(saved.reduceMotion === true); prefs.feedback.textContent = 'Preferências salvas.';
      window.dispatchEvent(new CustomEvent('oraculo-settings', { detail: saved }));
    } catch { prefs.feedback.textContent = 'Não foi possível salvar. Tente novamente.'; }
    finally { b.disabled = false; }
  });
  prefs.start.addEventListener('change', async () => {
    prefs.start.disabled = true;
    try { prefs.start.checked = await api.setAutoStart(prefs.start.checked); prefs.feedback.textContent = prefs.start.checked ? 'Vai iniciar com o Windows.' : 'Não vai mais iniciar com o Windows.'; }
    catch { prefs.start.checked = !prefs.start.checked; prefs.feedback.textContent = 'Não foi possível atualizar a inicialização.'; }
    finally { prefs.start.disabled = false; showStartHint(); }
  });
  $('exportBtn').addEventListener('click', async () => {
    prefs.feedback.textContent = 'Preparando exportação…';
    try { prefs.feedback.textContent = (await api.exportXlsx()) ? 'Exportação concluída.' : 'Não foi possível exportar.'; }
    catch { prefs.feedback.textContent = 'Não foi possível exportar.'; }
  });
  document.addEventListener('keydown', e => {
    const open = document.querySelector('.overlay:not(.hidden)');
    if (e.key === 'Escape' && open) { e.preventDefault(); closeOverlays(); return; }
    if (e.key !== 'Tab' || !open) return;
    const controls = [...open.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(n => n.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (e.shiftKey && (document.activeElement === first || !open.contains(document.activeElement))) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !open.contains(document.activeElement))) { e.preventDefault(); first?.focus(); }
  });

  // ---------- limit alert ----------
  // Each provider x window plays the scene once when usage crosses the limit,
  // and re-arms when usage drops below it or the window renews.
  const WARNED_KEY = 'oraculo-limit-warned';
  function readWarned() { try { return JSON.parse(localStorage.getItem(WARNED_KEY)) || {}; } catch { return {}; } }
  function writeWarned(value) { try { localStorage.setItem(WARNED_KEY, JSON.stringify(value)); } catch {} }
  function selectTab(provider) { if (selected !== provider) { selected = provider; try { localStorage.setItem('oraculo-provider', provider); } catch {} } renderAll(); }
  function playScene(info) {
    if (window.oraculoHex.inScene) return;
    for (const o of document.querySelectorAll('.overlay')) o.classList.add('hidden');
    selectTab(info.tab);
    window.oraculoHex.startCine({ provider: LABEL[info.tab], window: info.window, used: info.used, limit: limit.percent });
  }
  function checkLimits() {
    if (!snapshot || !limit.enabled) return;
    const warned = readWarned(); let hit = null, changed = false;
    for (const p of PROVIDERS) {
      window.oraculoConsumption.windows(snapshot, p).forEach((q, i) => {
        if (!q || q.remaining === null) return;
        const key = p + ':' + i, stamp = q.resetAt || 0;
        if (overLimit(q)) {
          if (warned[key] !== stamp) { warned[key] = stamp; changed = true; if (!hit) hit = { tab: p, window: WINDOW_LABEL[i], used: usedOf(q) }; }
        } else if (key in warned) { delete warned[key]; changed = true; }
      });
    }
    if (changed) writeWarned(warned);
    if (hit) playScene(hit);
  }
  function applyLimit(next) {
    limit = { enabled: next.limitAlertEnabled !== false, percent: [50, 70, 80, 90, 95].includes(Number(next.limitAlertPercent)) ? Number(next.limitAlertPercent) : 80 };
    $('limitEnabled').checked = limit.enabled; $('limitPercent').value = String(limit.percent); $('limitPercent').disabled = !limit.enabled;
  }
  async function saveLimit() {
    const next = { limitAlertEnabled: $('limitEnabled').checked, limitAlertPercent: Number($('limitPercent').value) };
    applyLimit(next); writeWarned({}); renderAll();
    try { await api.saveSettings(next); $('accountsFeedback').textContent = limit.enabled ? 'Aviso em ' + limit.percent + '% de uso.' : 'Aviso de limite desligado.'; }
    catch { $('accountsFeedback').textContent = 'Não foi possível salvar o aviso.'; }
    checkLimits();
  }
  $('limitEnabled').addEventListener('change', saveLimit);
  $('limitPercent').addEventListener('change', saveLimit);
  $('limitTest').addEventListener('click', () => {
    const list = quotas(), i = list.findIndex(q => q && q.remaining !== null);
    playScene({ tab: selected, window: WINDOW_LABEL[Math.max(0, i)], used: i >= 0 ? usedOf(list[i]) : '—' });
  });

  // ---------- data ----------
  function render(next) {
    snapshot = next;
    if (next?.connections) connections = next.connections;
    if (next?.settings) applyLimit(next.settings);
    window.oraculoHex.setReducedMotion(next?.settings?.reduceMotion === true);
    renderAll();
    if (!$('accountsPanel').classList.contains('hidden')) renderAccounts();
    checkLimits();
  }
  api.onUpdate(render);
  api.onAttentionUpdate(active => { if (snapshot) { snapshot.attention = active; updateHex(); } });

  // ---------- terminals waiting for you ----------
  // Merlin says it, the service tab pulses and the mini changes its pill; it
  // stays until you answer in the terminal. Clicking Merlin's balloon dismisses.
  function applyWaiting(items) {
    waitingItems = Array.isArray(items) ? items : [];
    window.oraculoHex.setWaiting(waitingItems);
    for (const p of PROVIDERS) { const tab = $(p + 'Tab'); if (tab) tab.classList.toggle('waiting', waitingItems.some(i => i.provider === p)); }
    $('bubbleBox').title = waitingItems.length ? 'Clique para dispensar o aviso' : '';
    window.dispatchEvent(new CustomEvent('oraculo-waiting', { detail: waitingItems }));
    renderMini();
  }
  $('bubbleBox').addEventListener('click', () => { if (waitingItems.length) api.dismissWaiting(null).then(applyWaiting).catch(() => {}); });
  api.onWaiting(applyWaiting);
  api.getWaiting().then(applyWaiting).catch(() => {});
  api.onConnectionsUpdate(state => { connections = state || {}; renderAll(); if (!$('accountsPanel').classList.contains('hidden')) renderAccounts(); });
  api.requestSnapshot().then(render).catch(() => { $('accountLine').textContent = 'Não foi possível atualizar os dados.'; });
  refreshSessions(true); setInterval(() => { if (!document.hidden) refreshSessions(false); }, 60000);
  setInterval(() => { if (!document.hidden && snapshot) { renderAccountRow(); } }, 30000);
  renderAll();

  window.oraculoApp = { render, pace, get selected() { return selected; }, get layout() { return layout; }, setLayout };
})();
