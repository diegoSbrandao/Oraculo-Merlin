'use strict';
// Expanded window: session table with filters, search, resume and handoff.
(() => {
  const api = window.oraculoApi;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const FILTERS = [
    // Subagents and reviews show only in their own filter.
    { id: 'all', label: 'Todas', test: s => !s.sub },
    { id: 'live', label: 'Abertas', test: s => !!liveState(s) },
    { id: 'claude', label: 'Claude', test: s => !s.sub && s.tool === 'claude' },
    { id: 'codex', label: 'Codex', test: s => !s.sub && s.tool !== 'claude' },
    { id: 'sub', label: 'Subagentes', test: s => !!s.sub },
  ];
  const NO_RESUME = new Set(['subagent', 'guardian_review']);
  let sessions = null, filter = 'all', query = '', loading = false, timer = 0, error = '', pins = new Set();
  // Period and page size come from Preferências; the sort is the ranking.
  let days = 0, pageSize = 40, shown = 40, sort = 'recent', waitingKeys = new Set();
  const applyPrefs = st => { if (!st) return; days = Number(st.sessionsDays) || 0; pageSize = Number(st.sessionsPage) || 40; shown = pageSize; };
  // Score colors: green from 75, amber from 50, red below.
  const scoreBand = n => n >= 75 ? 'ok' : n >= 50 ? 'mid' : 'low';
  const SCORE_COLOR = { ok: '#3dffb0', mid: '#ffb547', low: '#ff5c6c' };
  function ring(n, cls) {
    const r = el('span', 'pr-ring' + (cls ? ' ' + cls : ''));
    if (n == null) { r.classList.add('none'); r.append(el('strong', null, '—')); return r; }
    r.style.setProperty('--p', n); r.style.setProperty('--c', SCORE_COLOR[scoreBand(n)]);
    r.append(el('strong', null, String(n)));
    return r;
  }
  const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
  const money = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pad = n => String(n).padStart(2, '0');
  function when(iso) {
    const d = new Date(iso); if (isNaN(d)) return '—';
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2) + '\n' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function active(ms) {
    if (!ms) return '—';
    const min = Math.floor(ms / 60000);
    if (min < 1) return '< 1 min';
    if (min < 60) return min + ' min';
    return Math.floor(min / 60) + ' h ' + pad(min % 60);
  }
  function cost(s) {
    if (s.cost == null) return null;
    return s.cost < 0.01 ? '< US$ 0,01' : 'US$ ' + money.format(s.cost);
  }
  function feedback(text, isError) { const f = $('sessionsFeedback'); f.textContent = text; f.classList.toggle('error', !!isError); }

  // ---------- open sessions ----------
  // Open = a Claude Code / Codex CLI process is running for it (s.live, from
  // the main process) or its terminal is waiting for you. Working = activity
  // in the last 3 minutes. Open sessions go to the top of the list.
  const WORKING_MS = 3 * 60000;
  function liveState(s) {
    if (s.sub) return null;
    if (waitingKeys.has(s.key)) return { kind: 'wait', label: 'Espera você' };
    if (!s.live) return null;
    const ago = Date.now() - Date.parse(s.end);
    if (ago < WORKING_MS) return { kind: 'work', label: 'Trabalhando' };
    return { kind: 'idle', label: 'Aberta · ' + (ago < 3600000 ? Math.max(1, Math.round(ago / 60000)) + ' min' : Math.round(ago / 3600000) + ' h') };
  }
  const LIVE_ORDER = { wait: 0, work: 1, idle: 2 };
  // Closing ends the CLI process: first click arms, second click (within 4 s) closes.
  async function closeOne(s, button) {
    if (!button.classList.contains('armed')) {
      button.classList.add('armed'); button.textContent = button.dataset.force === 'true' ? 'Forçar mesmo?' : 'Encerrar?'; button.setAttribute('aria-label', 'Confirmar: encerrar a sessão ' + s.title);
      clearTimeout(button._t); button._t = setTimeout(() => { button.classList.remove('armed'); button.textContent = '✕'; button.setAttribute('aria-label', 'Encerrar a sessão ' + s.title); }, 4000);
      feedback('Clique de novo em “Encerrar?” para fechar o ' + s.toolLabel + ' desta sessão.');
      return;
    }
    clearTimeout(button._t); button.disabled = true;
    try {
      const force = button.dataset.force === 'true';
      const r = await api.closeSession(s.key, { force });
      if (r?.needsForce) { button.dataset.force = 'true'; button.classList.remove('armed'); button.textContent = 'Forçar?'; button.disabled = false; feedback(r.message + ' Clique novamente para confirmar.', true); return; }
      if (r?.ok) { feedback('Sessão encerrada (processo ' + r.pid + '). O terminal volta ao shell; dá para retomar depois.'); await load(); }
      else { feedback(r?.message || 'Não foi possível encerrar.', true); button.disabled = false; }
    } catch { feedback('Não foi possível encerrar.', true); button.disabled = false; }
  }

  // ---------- optional titles ----------
  let titles = null;
  const tiny = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  const usd = n => n == null ? '—' : n > 0 && n < 0.0001 ? '< US$ 0,0001' : 'US$ ' + tiny.format(n);
  function renderTitles() {
    const t = titles, info = $('titlesInfo'), btn = $('titlesAuto');
    btn.setAttribute('aria-pressed', String(!!t?.enabled));
    if (!t) { info.textContent = ''; return; }
    // Compact: "auto · 5 · US$ 0,0041"; details in the tooltip.
    info.textContent = (t.running || t.pending ? 'renomeando…' : t.sessions ? (t.enabled ? 'auto · ' : '') + t.sessions + ' · ' + usd(t.cost) : (t.enabled ? 'auto' : 'manual'));
    btn.title = 'Títulos curtos dados pelo modelo escolhido (' + t.model + ') conforme o que foi pedido. Clique para ' + (t.enabled ? 'desligar' : 'ligar') + ' o automático (sessões abertas e recentes). Use ✦ numa linha para renomear uma sessão.\n'
      + (t.sessions ? t.sessions + (t.sessions === 1 ? ' sessão renomeada' : ' sessões renomeadas') + ' · ' + usd(t.cost) + ' no total · ≈ ' + usd(t.perCall) + ' cada.' : 'Nenhuma sessão renomeada ainda; estimativa disponível após o uso.')
      + '\nCusto equivalente calculado pela tabela de preços do aplicativo; sem preço conhecido, a estimativa fica indisponível. O uso consome a quota da conta conectada.';
    btn.setAttribute('aria-label', 'Títulos automáticos pelo modelo escolhido: ' + (t.enabled ? 'ligado' : 'desligado') + '. ' + (t.sessions ? t.sessions + ' renomeadas, ' + usd(t.cost) + ' no total.' : 'Nenhuma renomeada.'));
  }
  $('titlesAuto').addEventListener('click', async () => {
    try { titles = await api.setAutoTitles(!titles?.enabled); renderTitles(); feedback(titles.enabled ? 'Títulos automáticos ligados: as sessões ativas serão renomeadas pelo modelo escolhido.' : 'Títulos automáticos desligados. Use ✦ numa linha para renomear uma sessão.'); }
    catch { feedback('Não foi possível mudar a opção.', true); }
  });
  api.onTitlesChanged?.(summary => {
    const finished = titles && (titles.running || titles.pending) && !summary.running && !summary.pending;
    titles = summary; renderTitles();
    if (finished) load();
  });
  async function renameOne(s, button) {
    button.disabled = true; button.classList.add('busy'); feedback('O modelo está lendo a sessão “' + s.title + '”…');
    try {
      const r = await api.renameSession(s.key);
      if (r?.ok) { feedback('Renomeada: “' + r.title + '” · ' + usd(r.cost) + ' (' + Math.round((r.usage?.input_tokens || 0) / 1000) + ' mil tokens lidos).'); await load(); }
      else feedback(r?.message || 'Não foi possível renomear.', true);
    } catch { feedback('Não foi possível renomear.', true); }
    finally { button.disabled = false; button.classList.remove('busy'); }
  }

  // Sessions inside the period chosen in Preferências (0 = all).
  function inPeriod() {
    const since = days ? Date.now() - days * 86400000 : 0;
    return (sessions || []).filter(s => !since || Date.parse(s.end) >= since);
  }
  function visible() {
    const q = query.trim().toLowerCase(), test = FILTERS.find(f => f.id === filter).test;
    const list = inPeriod().filter(s => test(s) && (!q || (s.title + ' ' + (s.originalTitle || '') + ' ' + s.project + ' ' + s.toolLabel).toLowerCase().includes(q)));
    const score = s => s.practice ? s.practice.score : null;
    if (sort === 'best' || sort === 'worst') {
      // Ranking: sessions without a score go to the end.
      const dir = sort === 'best' ? -1 : 1;
      return list.slice().sort((a, b) => (score(a) == null) - (score(b) == null) || dir * ((score(a) ?? 0) - (score(b) ?? 0)) || String(b.end).localeCompare(String(a.end)));
    }
    if (sort === 'cost') return list.slice().sort((a, b) => (b.cost || 0) - (a.cost || 0));
    // Pinned sessions first, then the open ones (waiting, working, idle), keeping the recency order inside each group.
    const rank = s => { if (pins.has(s.key)) return 0; const st = liveState(s); return st ? 1 + LIVE_ORDER[st.kind] : 4; };
    return list.map((s, i) => [s, i, rank(s)]).sort((a, b) => a[2] - b[2] || a[1] - b[1]).map(x => x[0]);
  }
  function renderFilters() {
    const base = inPeriod();
    $('sessionFilters').replaceChildren(...FILTERS.map(f => {
      const b = el('button', 'sx-chip'); b.type = 'button'; b.setAttribute('aria-pressed', String(f.id === filter));
      const n = base.filter(f.test).length;
      b.append(f.label + ' ', el('span', null, String(n)));
      // "Abertas" lights up green when some session is open.
      if (f.id === 'live') { b.classList.toggle('live-on', n > 0); b.title = 'Sessões com o Claude Code ou o Codex aberto num terminal agora'; }
      b.addEventListener('click', () => { filter = f.id; shown = pageSize; render(); });
      return b;
    }));
  }
  function row(s) {
    const r = el('div', 'sx-row' + (pins.has(s.key) ? ' pinned' : '')); r.dataset.key = s.key;
    const live = liveState(s); if (live) r.dataset.live = live.kind;
    r.append(el('span', 'sx-when', when(s.end)));
    // Score ring right after the date (column "Nota").
    const scoreBtn = el('button', 'sx-score'); scoreBtn.type = 'button';
    const p = s.practice;
    scoreBtn.append(ring(p ? p.score : null));
    if (p) { scoreBtn.setAttribute('aria-label', 'Nota de boas práticas ' + p.score + ' de 100 da sessão ' + s.title + '. Ver critérios'); scoreBtn.title = 'Nota ' + p.score + '/100 · ver critérios'; scoreBtn.addEventListener('click', e => openPractice(s, e.currentTarget)); }
    else { scoreBtn.disabled = true; scoreBtn.title = s.sub ? 'Subagentes e revisões não recebem nota' : 'Sem nota: sessão curta demais ou sem pedidos para avaliar'; scoreBtn.setAttribute('aria-label', 'Sessão sem nota'); }
    r.append(scoreBtn);
    const act = el('div', 'sx-activity'), title = el('span', 'sx-activity-title'), dot = el('i');
    dot.style.background = s.tool === 'claude' ? '#9b8cff' : '#5ee6d0';
    const strong = el('strong', null, s.title); strong.title = s.originalTitle ? s.title + '\nTítulo do modelo. Original: ' + s.originalTitle : s.title;
    const pin = el('button', 'sx-pin'); pin.type = 'button';
    const pinned = pins.has(s.key), pinLabel = (pinned ? 'Desafixar' : 'Fixar') + ' sessão ' + s.title;
    pin.setAttribute('aria-pressed', String(pinned)); pin.setAttribute('aria-label', pinLabel); pin.title = pinned ? 'Desafixar sessão' : 'Fixar no topo';
    // Pushpin: rounded head, collar and needle. Tilted when free, upright and
    // glowing when pinned (angles in app.css).
    pin.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="pin-head" d="M8.5 3.5h7a1 1 0 0 1 .7 1.7l-1.2 1.2v4.2l2.6 2.3c.6.6.2 1.6-.7 1.6H7.1c-.9 0-1.3-1-.7-1.6L9 10.6V6.4L7.8 5.2a1 1 0 0 1 .7-1.7z"/><path d="M12 14.5v6"/></svg>';
    pin.addEventListener('click', () => togglePin(s.key));
    // ✦ asks the selected model for a title that says what the session is about.
    const rename = el('button', 'sx-rename' + (s.originalTitle ? ' done' : ''), '✦'); rename.type = 'button';
    rename.setAttribute('aria-label', (s.originalTitle ? 'Renomear de novo' : 'Renomear') + ' com o modelo escolhido a sessão ' + s.title);
    rename.title = s.originalTitle ? 'Título do modelo · renomear de novo (consome quota)' : 'Renomear com o modelo escolhido conforme o que foi pedido (consome quota)';
    rename.disabled = !!s.sub;
    rename.addEventListener('click', e => renameOne(s, e.currentTarget));
    title.append(dot, strong, pin, rename);
    const meta = el('span', 'sx-meta'), metaText = el('span', null, s.toolLabel + ' · ' + s.project + ' · ' + s.turns + (s.turns === 1 ? ' turno' : ' turnos'));
    metaText.title = s.cwd || s.project;
    if (live) {
      // Status of the open session (first in the second line) and ✕ to close it.
      meta.append(el('span', 'sx-live-tag ' + live.kind, live.label));
      if (s.live?.confidence === 'exact') {
        const close = el('button', 'sx-close', '✕'); close.type = 'button';
        close.setAttribute('aria-label', 'Encerrar a sessão ' + s.title); close.title = 'Encerrar esta sessão (fecha o ' + s.toolLabel + ', processo ' + s.live.pid + ')';
        close.addEventListener('click', e => closeOne(s, e.currentTarget));
        meta.append(close);
      }
    }
    meta.append(metaText);
    if (s.subKind) meta.append(el('span', 'sx-tag', s.subKind));
    if (waitingKeys.has(s.key)) r.classList.add('waiting');
    act.append(title, meta); r.append(act);
    const models = el('span', 'sx-model');
    (s.models.length ? s.models : ['—']).forEach(m => { const line = el('span', null, m); line.title = m; models.append(line); });
    r.append(models);
    r.append(el('span', 'sx-tokens', s.tokens ? compact.format(s.tokens) : '—'));
    const c = cost(s); r.append(el('span', 'sx-cost' + (c ? '' : ' none'), c || 'sem estimativa'));
    r.append(el('span', 'sx-time', active(s.activeMs)));
    const actions = el('span', 'sx-actions');
    const resume = el('button', 'sx-btn sm', 'Retomar'); resume.type = 'button';
    resume.disabled = !s.resume || s.sub || NO_RESUME.has(s.subKind);
    resume.setAttribute('aria-label', 'Retomar sessão ' + s.title);
    resume.addEventListener('click', e => openDialog(s, 'resume', e.currentTarget));
    const handoff = el('button', 'sx-btn sm', 'Handoff'); handoff.type = 'button';
    handoff.setAttribute('aria-label', 'Handoff da sessão ' + s.title);
    handoff.addEventListener('click', e => openDialog(s, 'handoff', e.currentTarget));
    const skills = el('button', 'sx-btn sm', 'Skills'); skills.type = 'button';
    skills.setAttribute('aria-label', 'Skills da sessão ' + s.title);
    skills.addEventListener('click', e => openSkills(s, e.currentTarget));
    const analyze = el('button', 'sx-btn sm', 'Analisar'); analyze.type = 'button';
    analyze.setAttribute('aria-label', 'Analisar sessão ' + s.title + ' com o modelo escolhido'); analyze.title = 'Analisar sessão com o modelo escolhido';
    analyze.addEventListener('click', e => openAnalysis(s, e.currentTarget));
    actions.append(resume, handoff, skills, analyze); r.append(actions);
    return r;
  }
  function render() {
    renderFilters();
    const list = visible(), rows = $('sessionRows');
    if (!sessions) {
      $('sessionsCount').textContent = loading ? 'lendo registros…' : '—';
      rows.replaceChildren(el('div', 'sx-empty', error || 'Lendo as sessões dos registros locais…'));
      return;
    }
    const period = inPeriod(), scored = list.filter(s => s.practice), avg = scored.length ? Math.round(scored.reduce((a, s) => a + s.practice.score, 0) / scored.length) : null;
    $('sessionsCount').textContent = list.length + ' de ' + (filter === 'sub' ? period.filter(s => s.sub) : period.filter(s => !s.sub)).length + (days ? ' · últimos ' + ({ 180: '6 meses', 365: '12 meses' }[days] || days + ' dias') : '') + (avg != null ? ' · nota média ' + avg : '');
    $('sessionSort').value = sort;
    const page = list.slice(0, shown), rest = list.length - page.length;
    const children = page.length ? page.map(row) : [el('div', 'sx-empty', period.length ? 'Nenhuma sessão corresponde à busca.' : sessions.length ? 'Nenhuma sessão no período escolhido em Preferências.' : 'Nenhuma sessão encontrada nos registros locais.')];
    if (rest > 0) {
      const more = el('button', 'sx-more', 'Mostrar mais ' + Math.min(rest, pageSize) + ' · faltam ' + rest); more.type = 'button'; more.id = 'sessionsMore';
      more.addEventListener('click', () => { const at = shown; shown += pageSize; render(); const next = rows.children[at]; if (next) next.querySelector('button')?.focus(); });
      children.push(more);
    }
    rows.replaceChildren(...children);
  }
  // ---------- good-practice score of a session ----------
  const prDialog = $('practiceDialog');
  let prOpener = null;
  function openPractice(s, from) {
    const p = s.practice; if (!p) return;
    prOpener = from || null;
    $('prTitle').textContent = s.title; $('prMeta').textContent = metaOf(s);
    $('prRing').replaceWith(Object.assign(ring(p.score, 'big'), { id: 'prRing' }));
    const met = p.items.filter(x => x.ok).length;
    $('prSummary').textContent = met + ' de ' + p.items.length + ' critérios cumpridos · ' + p.earned + ' de ' + p.total + ' pontos possíveis nesta sessão.';
    $('prItems').replaceChildren(...p.items.map(item => {
      const card = el('article', 'pr-item' + (item.ok ? ' ok' : ' miss'));
      const head = el('div', 'pr-item-head');
      head.append(el('span', 'pr-mark', item.ok ? '✓' : '✕'), el('strong', null, item.title), el('span', 'pr-points', (item.ok ? '+' + item.weight : '0 de ' + item.weight) + ' pts'));
      card.append(head, el('p', 'pr-evidence', item.evidence), el('p', 'pr-rule', item.rule));
      if (item.tip) card.append(el('p', 'pr-tip', item.tip));
      const links = el('p', 'pr-sources');
      item.sources.forEach((source, i) => { if (i) links.append(' · '); const a = el('a', null, source.title); a.href = source.url; a.target = '_blank'; a.rel = 'noopener'; links.append(a); });
      card.append(links); return card;
    }));
    $('prSkippedBox').classList.toggle('hidden', !p.skipped.length);
    $('prSkipped').replaceChildren(...p.skipped.map(t => el('li', null, t)));
    prDialog.classList.remove('hidden'); $('prClose').focus();
  }
  function closePractice() { prDialog.classList.add('hidden'); if (prOpener && document.contains(prOpener)) prOpener.focus(); }
  $('prClose').addEventListener('click', closePractice);
  $('sessionSort').addEventListener('change', e => { sort = e.target.value; shown = pageSize; render(); });
  window.addEventListener('oraculo-settings', e => { applyPrefs(e.detail); render(); });
  // Sessions whose terminal is waiting for you get a pulsing tag.
  window.addEventListener('oraculo-waiting', e => {
    const next = new Set((e.detail || []).map(i => i.key));
    if ([...next].join() === [...waitingKeys].join()) return;
    waitingKeys = next; if (sessions) render();
  });
  async function load() {
    if (loading) return;
    loading = true; render();
    try {
      const first = sessions === null;
      const [list, pinned, st, sum] = await Promise.all([api.listSessions(), api.getPinnedSessions().catch(() => []), first ? api.getSettings().catch(() => null) : null, api.getTitlesSummary?.().catch(() => null)]);
      if (first) applyPrefs(st);
      if (sum) { titles = sum; renderTitles(); }
      sessions = list; pins = new Set(pinned); error = '';
    }
    catch { error = 'Não foi possível ler as sessões. Tentando de novo em 1 minuto.'; }
    finally { loading = false; render(); }
  }
  async function togglePin(key) {
    try { pins = new Set(await api.pinSession(key, !pins.has(key))); render(); feedback(pins.has(key) ? 'Sessão fixada no topo.' : 'Sessão desafixada.'); }
    catch { feedback('Não foi possível fixar a sessão.', true); }
  }
  // Escape closes and Tab stays inside an open dialog.
  function trapDialog(box, close) {
    document.addEventListener('keydown', e => {
      if (box.classList.contains('hidden')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const controls = [...box.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(n => n.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (e.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    }, true);
    box.addEventListener('mousedown', e => { if (e.target === box) close(); });
  }
  const metaOf = s => s.toolLabel + ' · ' + s.project + ' · ' + when(s.end).replace('\n', ' ');

  // ---------- skills of a session ----------
  const skDialog = $('skillsDialog');
  let skSession = null, skData = null, skSelected = new Set(), skOpener = null, skRequest = 0;
  function updateIncludeButton() {
    const n = skSelected.size;
    $('skCopy').disabled = !n;
    $('skCopy').textContent = n ? 'Incluir ' + n + (n === 1 ? ' skill selecionada' : ' skills selecionadas') : 'Incluir skills selecionadas';
    if (!n) $('skConfirm').classList.add('hidden');
  }
  // Where a skill or MCP comes from: yours or a tool's package, each with its color.
  const ORIGINS = {
    mine: { skills: 'Suas skills', mcps: 'Seus MCPs', color: '#9b8cff' },
    claude: { skills: 'Claude Code · plugins e claude.ai', mcps: 'Claude Code · plugins e conectores', color: '#f0955f' },
    openai: { skills: 'OpenAI · Codex', mcps: 'OpenAI · Codex', color: '#5ee6d0' },
    gemini: { skills: 'Gemini', mcps: 'Gemini', color: '#6aa8ff' },
    other: { skills: 'Outras IAs', mcps: 'Outras IAs', color: '#9aa0c3' },
  };
  const ORDER = ['mine', 'claude', 'openai', 'gemini', 'other'];
  const FIRST = 3, STEP = 10;
  let skShown = {};
  const originOf = x => (ORIGINS[x.origin] ? x.origin : 'other');
  // One colored group per origin: the first 3 items, then "Ver mais N" (10 at a
  // time, or what is left when less than 10). A search shows every match.
  function groups(kind, items, renderItem, searching) {
    return ORDER.map(origin => {
      const list = items.filter(x => originOf(x) === origin); if (!list.length) return null;
      const key = kind + ':' + origin, limit = searching ? list.length : (skShown[key] || FIRST), o = ORIGINS[origin];
      const box = el('section', 'sk-group'); box.style.setProperty('--origin', o.color); box.dataset.origin = origin;
      const head = el('h4', 'sk-group-head'); head.append(el('i'), el('span', null, o[kind]), el('em', null, String(list.length)));
      box.append(head, ...list.slice(0, limit).map(renderItem));
      const rest = list.length - limit;
      if (rest > 0) {
        const more = el('button', 'sk-more', 'Ver mais ' + Math.min(rest, STEP) + (rest > STEP ? ' de ' + rest : '')); more.type = 'button';
        more.addEventListener('click', () => { skShown[key] = limit + STEP; kind === 'skills' ? drawSkillOptions() : drawMcps(); const next = $(kind === 'skills' ? 'skOptions' : 'skMcpGroups').querySelector('[data-origin="' + origin + '"]').children[limit + 1]; if (next) (next.querySelector('input') || next).focus?.(); });
        box.append(more);
      }
      return box;
    }).filter(Boolean);
  }
  function drawSkillOptions() {
    if (!skData) { $('skOptions').replaceChildren(); return; }
    const q = $('skSearch').value.trim().toLowerCase(), used = new Set(skData.used.map(x => x.path)), included = new Set((skData.included || []).map(x => x.path));
    const list = skData.available.filter(x => !q || (x.name + ' ' + x.description).toLowerCase().includes(q));
    const item = skill => {
      const label = el('label', 'sk-option'), box = el('input'); box.type = 'checkbox'; box.checked = skSelected.has(skill.path);
      box.addEventListener('change', () => { box.checked ? skSelected.add(skill.path) : skSelected.delete(skill.path); updateIncludeButton(); });
      const name = el('strong', null, skill.name);
      if (used.has(skill.path)) name.append(el('em', null, 'USADA')); else if (included.has(skill.path)) name.append(el('em', 'pending', 'INCLUÍDA'));
      const desc = el('span', null, skill.description || skill.path); desc.title = skill.path + (skill.clients && skill.clients.length ? '\nInstalada para: ' + skill.clients.join(', ') : '');
      label.append(box, name, desc); return label;
    };
    $('skOptions').replaceChildren(...(list.length ? groups('skills', list, item, !!q) : [el('p', 'sd-help', 'Nenhuma skill encontrada.')]));
    updateIncludeButton();
  }
  function drawMcps() {
    const list = skData?.mcps || [];
    const item = m => {
      const c = el('div', 'sk-mcp' + (m.calls ? ' used' : ''));
      const head = el('div', 'sk-mcp-head'); head.append(el('strong', null, m.name), el('span', 'sk-chip', m.client));
      if (m.calls) head.append(el('em', null, m.calls + (m.calls === 1 ? ' chamada' : ' chamadas')));
      c.append(head, el('span', null, m.scope + (m.detail ? ' · ' + m.detail : ''))); return c;
    };
    $('skMcpGroups').replaceChildren(...(list.length ? groups('mcps', list, item, false) : [el('p', 'sd-help', skData ? 'Nenhum servidor MCP configurado nem usado nesta sessão.' : 'Lendo…')]));
  }
  function showSkTab(which) {
    const mcps = which === 'mcps';
    $('skTabSkills').setAttribute('aria-selected', String(!mcps)); $('skTabMcps').setAttribute('aria-selected', String(mcps));
    $('skPanelSkills').classList.toggle('hidden', mcps); $('skPanelMcps').classList.toggle('hidden', !mcps);
  }
  $('skTabSkills').addEventListener('click', () => showSkTab('skills'));
  $('skTabMcps').addEventListener('click', () => showSkTab('mcps'));
  // Skills included through the app stay listed with their status until the
  // log shows them being used.
  function drawIncluded() {
    const list = skData?.included || [];
    $('skIncludedBox').classList.toggle('hidden', !list.length);
    $('skIncludedTitle').textContent = 'Incluídas por você (' + list.length + ')';
    $('skIncluded').replaceChildren(...list.map(item => {
      const c = el('div', 'sk-card' + (item.used ? '' : ' pending'));
      const when = new Date(item.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      c.append(el('strong', null, item.name), el('span', null, (item.used ? 'Usada pelo agente' : 'Aguardando uso: o agente ainda não leu esta skill') + ' · incluída em ' + when + (item.mode === 'resume' ? ' (sessão aberta no Git Bash)' : ' (pedido copiado)')));
      return c;
    }));
  }
  async function openSkills(s, from) {
    const request = ++skRequest; skSession = s; skData = null; skSelected = new Set(); skOpener = from || null; skShown = {};
    showSkTab('skills'); $('skTabSkillsCount').textContent = ''; $('skTabMcpsCount').textContent = ''; drawMcps();
    $('skTitle').textContent = s.title; $('skMeta').textContent = metaOf(s); $('skSearch').value = ''; $('skResult').textContent = ''; $('skConfirm').classList.add('hidden'); $('skIncludedBox').classList.add('hidden'); $('skIncluded').replaceChildren();
    const canResume = !!s.resume && !s.sub && !NO_RESUME.has(s.subKind);
    $('skResume').disabled = !canResume; $('skResume').title = canResume ? '' : 'Esta sessão não pode ser retomada';
    $('skStatus').textContent = 'Lendo skills locais e o histórico…'; $('skUsed').replaceChildren(); $('skUsedTitle').textContent = 'Usadas nesta sessão'; $('skAllTitle').textContent = 'Incluir skills do PC';
    drawSkillOptions(); skDialog.classList.remove('hidden'); $('skClose').focus();
    try {
      const data = await api.getSessionSkills(s.key); if (request !== skRequest) return;
      skData = data; $('skStatus').textContent = data.note;
      $('skUsedTitle').textContent = 'Usadas nesta sessão (' + data.used.length + ')'; $('skAllTitle').textContent = 'Incluir skills do PC (' + data.available.length + ')';
      $('skUsed').replaceChildren(...(data.used.length ? data.used.map(skill => { const c = el('div', 'sk-card'); c.style.setProperty('--origin', ORIGINS[originOf(skill)].color); const head = el('strong', null, skill.name); head.append(el('span', 'sk-chip', ORIGINS[originOf(skill)].skills)); c.append(head, el('span', null, skill.evidence.join('; ')), el('code', null, skill.path)); return c; }) : [el('p', 'sd-help', 'Nenhum uso identificado no log disponível.')]));
      $('skTabSkillsCount').textContent = String(data.available.length); $('skTabMcpsCount').textContent = String((data.mcps || []).length);
      drawIncluded(); drawSkillOptions(); drawMcps();
    } catch { if (request === skRequest) $('skStatus').textContent = 'Não foi possível ler as skills desta sessão.'; }
  }
  async function includeSkills(mode) {
    const n = skSelected.size, names = skData.available.filter(x => skSelected.has(x.path)).map(x => x.name).join(', ');
    $('skResume').disabled = $('skCopyOnly').disabled = true;
    try {
      const r = await api.includeSkills(skSession.key, [...skSelected], mode);
      if (!r?.ok) { $('skResult').textContent = r?.message || 'Não foi possível incluir.'; return; }
      $('skResult').textContent = mode === 'resume' && r.launched?.ok
        ? 'Incluída' + (n === 1 ? '' : 's') + ': a sessão abriu no Git Bash pedindo para usar ' + names + '. O pedido também foi copiado, caso precise colar de novo. O status muda para "usada" quando o agente ler a skill.'
        : (mode === 'resume' ? (r.launched?.message || 'Não foi possível abrir o Git Bash.') + ' ' : '') + 'Pedido copiado: cole no terminal da sessão para o agente usar ' + names + '.';
      const fresh = await api.getSessionSkills(skSession.key); skData = fresh; skSelected = new Set();
      $('skConfirm').classList.add('hidden'); drawIncluded(); drawSkillOptions();
      $('skResult').scrollIntoView({ block: 'nearest' });
    } catch { $('skResult').textContent = 'Não foi possível incluir as skills.'; }
    finally { $('skCopyOnly').disabled = false; $('skResume').disabled = !(skSession.resume && !skSession.sub && !NO_RESUME.has(skSession.subKind)); }
  }
  function closeSkills() { skRequest++; skDialog.classList.add('hidden'); if (skOpener && document.contains(skOpener)) skOpener.focus(); }
  $('skClose').addEventListener('click', closeSkills);
  $('skSearch').addEventListener('input', drawSkillOptions);
  // Including asks how: open the session already asking for the skills, or copy the request.
  $('skCopy').addEventListener('click', () => {
    const n = skSelected.size; if (!n) return;
    $('skConfirmText').textContent = 'Como incluir ' + (n === 1 ? 'esta skill' : 'estas ' + n + ' skills') + ' na sessão “' + skSession.title + '”?';
    $('skConfirm').classList.remove('hidden'); $('skResult').textContent = '';
    $('skConfirm').scrollIntoView({ block: 'nearest' });
    ($('skResume').disabled ? $('skCopyOnly') : $('skResume')).focus();
  });
  $('skResume').addEventListener('click', () => includeSkills('resume'));
  $('skCopyOnly').addEventListener('click', () => includeSkills('copy'));
  $('skCancel').addEventListener('click', () => { $('skConfirm').classList.add('hidden'); $('skCopy').focus(); });
  trapDialog(skDialog, closeSkills);

  // ---------- session analysis ----------
  const anDialog = $('analysisDialog');
  let anSession = null, anOpener = null, anFile = '', anRequest = 0;
  // Small Markdown renderer that builds DOM nodes (the text never becomes HTML).
  function inline(parent, text) {
    const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    for (const part of parts) {
      if (!part) continue;
      if (/^\*\*[^*]+\*\*$/.test(part)) parent.append(el('strong', null, part.slice(2, -2)));
      else if (/^`[^`]+`$/.test(part)) parent.append(el('code', null, part.slice(1, -1)));
      else parent.append(document.createTextNode(part));
    }
  }
  function renderMarkdown(target, md) {
    target.replaceChildren();
    let list = null, para = [], code = null;
    const flush = () => { if (para.length) { const p = el('p'); inline(p, para.join(' ')); target.append(p); para = []; } };
    for (const raw of String(md).replace(/\r/g, '').split('\n')) {
      const line = raw.trimEnd();
      if (code) { if (/^```/.test(line)) { target.append(code); code = null; } else code.textContent += line + '\n'; continue; }
      if (/^```/.test(line)) { flush(); list = null; code = el('pre'); continue; }
      const h = /^(#{1,4})\s+(.*)$/.exec(line), li = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(line), quote = /^>\s?(.*)$/.exec(line);
      if (h) { flush(); list = null; const node = el(h[1].length <= 2 ? 'h2' : 'h3'); inline(node, h[2]); target.append(node); }
      else if (li) { flush(); if (!list) { list = el(/^\s*\d/.test(line) ? 'ol' : 'ul'); target.append(list); } const item = el('li'); inline(item, li[1]); list.append(item); }
      else if (quote) { flush(); list = null; const q = el('blockquote'); inline(q, quote[1]); target.append(q); }
      else if (!line.trim()) { flush(); list = null; }
      else para.push(line.trim());
    }
    flush(); if (code) target.append(code);
  }
  function showAnalysis(result) {
    anFile = result.file || '';
    $('anShowFile').classList.toggle('hidden', !anFile);
    $('anOutput').classList.remove('hidden'); renderMarkdown($('anOutput'), result.markdown);
    $('anRun').textContent = 'Analisar de novo';
  }
  async function openAnalysis(s, from) {
    const request = ++anRequest; anSession = s; anOpener = from || null; anFile = '';
    $('anTitle').textContent = s.title; $('anMeta').textContent = metaOf(s);
    $('anOutput').classList.add('hidden'); $('anOutput').replaceChildren(); $('anShowFile').classList.add('hidden');
    $('anRun').textContent = 'Revisar e analisar'; $('anRun').disabled = false; $('anStatus').textContent = ''; $('anStatus').classList.remove('an-busy');
    anDialog.classList.remove('hidden'); $('anRun').focus();
    try {
      const saved = await api.getSessionAnalysis(s.key); if (request !== anRequest) return;
      if (saved?.ok) { showAnalysis(saved); $('anStatus').textContent = 'Análise salva em ' + new Date(saved.at).toLocaleString('pt-BR') + '.'; }
    } catch {}
  }
  function closeAnalysis() { anRequest++; anDialog.classList.add('hidden'); if (anOpener && document.contains(anOpener)) anOpener.focus(); }
  $('anClose').addEventListener('click', closeAnalysis);
  $('anShowFile').addEventListener('click', () => { if (anFile) api.showAnalysisFile(anFile); });
  $('anRun').addEventListener('click', async () => {
    const request = anRequest, s = anSession;
    $('anRun').disabled = true; $('anStatus').textContent = 'Preparando análise… pode levar alguns minutos.'; $('anStatus').classList.add('an-busy');
    try {
      const draft = await api.prepareAnalysis(s.key);
      const reviewed = await window.oraculoReview(draft, 'analysis');
      if (!reviewed || request !== anRequest) { $('anStatus').textContent = 'Envio cancelado.'; return; }
      const r = await api.analyzeSession(s.key, reviewed);
      if (request !== anRequest) return;
      if (r?.ok) { showAnalysis(r); $('anStatus').textContent = 'Análise concluída e salva.'; }
      else $('anStatus').textContent = r?.message || 'Não foi possível analisar.';
    } catch { if (request === anRequest) $('anStatus').textContent = 'Não foi possível analisar.'; }
    finally { if (request === anRequest) { $('anRun').disabled = false; $('anStatus').classList.remove('an-busy'); } }
  });
  trapDialog(anDialog, closeAnalysis);

  // ---------- dialog: how to continue a session ----------
  const dialog = $('sessionDialog');
  let current = null, target = '', opener = null;
  function setTarget(value) {
    target = value;
    for (const b of $('sdTargets').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.target === value));
    const label = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI' }[value];
    $('sdHandoffOpen').disabled = !value;
    $('sdHandoffOpen').textContent = label ? 'Gerar e abrir no ' + label : 'Gerar e abrir';
  }
  function result(text, isError, file) {
    $('sdResult').classList.remove('hidden'); $('sdResult').classList.toggle('error', !!isError);
    $('sdResultText').textContent = text;
    $('sdShowFile').classList.toggle('hidden', !file); $('sdShowFile').dataset.file = file || '';
  }
  function openDialog(s, focus, from) {
    current = s; opener = from || null;
    $('sdTitle').textContent = s.title;
    $('sdMeta').textContent = s.toolLabel + ' · ' + s.project + ' · ' + when(s.end).replace('\n', ' ');
    const canResume = !!s.resume && !s.sub && !NO_RESUME.has(s.subKind);
    $('sdResumeOn').classList.toggle('hidden', !canResume); $('sdResumeOff').classList.toggle('hidden', canResume);
    $('sdCommand').textContent = s.resume || ''; $('sdCommand').title = s.resume || '';
    $('sdInProject').checked = false; $('sdResult').classList.add('hidden');
    setTarget(s.tool === 'claude' ? 'codex' : 'claude');
    dialog.classList.remove('hidden');
    (focus === 'handoff' || !canResume ? $('sdTargets').querySelector('[aria-pressed="true"]') : $('sdOpenTerminal')).focus();
  }
  function closeDialog() { dialog.classList.add('hidden'); current = null; if (opener && document.contains(opener)) opener.focus(); }
  async function busy(button, task) { button.disabled = true; try { await task(); } finally { button.disabled = false; if (button.id === 'sdHandoffOpen') setTarget(target); } }
  $('sdClose').addEventListener('click', closeDialog);
  dialog.addEventListener('mousedown', e => { if (e.target === dialog) closeDialog(); });
  $('sdTargets').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTarget(b.dataset.target); });
  $('sdOpenTerminal').addEventListener('click', e => busy(e.currentTarget, async () => {
    try { const r = await api.resumeSession(current.key); result(r?.ok ? 'Git Bash aberto em ' + current.project + '.' + (r.message ? ' ' + r.message : '') : (r?.message || 'Não foi possível abrir o Git Bash.'), !r?.ok); }
    catch { result('Não foi possível abrir o Git Bash.', true); }
  }));
  $('sdCopy').addEventListener('click', e => busy(e.currentTarget, async () => {
    try { const r = await api.copyResumeCommand(current.key); result(r?.ok ? 'Comando copiado. Rode-o na pasta do projeto.' : 'Não foi possível copiar.', !r?.ok); }
    catch { result('Não foi possível copiar.', true); }
  }));
  $('sdOpenFolder').addEventListener('click', e => busy(e.currentTarget, async () => {
    try { const r = await api.openSessionFolder(current.key); if (r?.ok) result('Pasta aberta.'); else result(r?.message || 'Não foi possível abrir a pasta.', true); }
    catch { result('Não foi possível abrir a pasta.', true); }
  }));
  async function handoff(open) {
    try {
      const key = current.key;
      const draft = await api.prepareHandoff(key);
      const reviewed = await window.oraculoReview(draft, 'handoff');
      if (!reviewed || current?.key !== key) return;
      const r = await api.handoffSession(key, { target, inProject: $('sdInProject').checked, open, ...reviewed });
      if (!r?.ok) { result('Não foi possível gerar o handoff.', true); return; }
      const where = 'Salvo em ' + r.file + '.' + (r.warning ? ' ' + r.warning : '');
      if (open && r.launched?.ok) result(where + ' ' + r.targetLabel + ' aberto no Git Bash.' + (r.launched.message ? ' ' + r.launched.message : ''), false, r.file);
      else if (open) result(where + ' ' + (r.launched?.message || 'Não foi possível abrir o Git Bash.') + ' Comando copiado.', true, r.file);
      else result(where + (r.command ? ' Comando para o ' + r.targetLabel + ' copiado.' : ' Pedido de continuação copiado.'), false, r.file);
    } catch { result('Não foi possível gerar o handoff.', true); }
  }
  $('sdHandoffOpen').addEventListener('click', e => busy(e.currentTarget, () => handoff(true)));
  $('sdHandoffCopy').addEventListener('click', e => busy(e.currentTarget, () => handoff(false)));
  $('sdShowFile').addEventListener('click', () => api.showHandoffFile($('sdShowFile').dataset.file));
  document.addEventListener('keydown', e => {
    if (dialog.classList.contains('hidden')) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDialog(); return; }
    if (e.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(n => n.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  }, true);
  window.addEventListener('oraculo-layout', e => {
    if (e.detail === 'expanded') return;
    if (!dialog.classList.contains('hidden')) closeDialog();
    if (!skDialog.classList.contains('hidden')) closeSkills();
    if (!anDialog.classList.contains('hidden')) closeAnalysis();
    if (!prDialog.classList.contains('hidden')) closePractice();
  });

  $('sessionSearch').addEventListener('input', e => { query = e.target.value; shown = pageSize; render(); });
  trapDialog(prDialog, closePractice);
  window.addEventListener('oraculo-layout', e => {
    clearInterval(timer);
    // The list reloads every minute; the states of open sessions ("Aberta · N min") every 20 s.
    if (e.detail === 'expanded') { load(); let tick = 0; timer = setInterval(() => { if (document.hidden) return; if (++tick % 3 === 0) load(); else if (sessions) render(); }, 20000); }
  });
  render();
  window.oraculoSessions = { load, get sessions() { return sessions; } };
})();
