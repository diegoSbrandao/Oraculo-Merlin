'use strict';
(() => {
  const state = window.createOraculoDemo();
  const listeners = new Map();
  const copy = value => JSON.parse(JSON.stringify(value));
  const emit = (event, value) => (listeners.get(event) || []).forEach(fn => fn(copy(value)));
  const on = event => callback => { const callbacks = listeners.get(event) || []; callbacks.push(callback); listeners.set(event, callbacks); };
  const pins = new Set();
  const included = new Map();
  const analyses = new Map();
  let waiting = [], activity = null, renamed = 0;
  const session = key => { const s = state.sessions.find(item => item.key === key); if (!s) throw Error('Sessão de demonstração desconhecida.'); return s; };
  const titleSummary = () => ({ enabled: false, model: 'simulação local', sessions: renamed, cost: 0, perCall: 0, pending: 0, running: false });
  const snapshot = () => ({ quotas: state.quotas, connections: state.connections, settings: state.settings, attention: false });
  const notice = text => { const output = document.getElementById('demoStatus'); if (output) output.textContent = text; };
  const blocked = async () => { notice('Esta edição demonstra a interface; não abre terminais nem acessa arquivos do computador.'); return { ok: false, message: 'Ação externa desativada na demonstração.' }; };
  const skills = Array.from({ length: 15 }, (_, i) => ({ name: ['Revisar interface', 'Testar navegação', 'Documentar entrega'][i % 3] + ` ${i + 1}`,
    description: 'Skill fictícia para explorar organização e filtros.', path: `demo/skills/exemplo-${i + 1}`, origin: i < 5 ? 'mine' : i < 10 ? 'claude' : 'openai', clients: ['Demonstração'], evidence: ['Uso simulado neste cenário.'] }));
  const skillData = key => ({ note: 'Todos os itens abaixo são fictícios. Nenhuma configuração local foi consultada.',
    available: skills, used: skills.slice(0, 2), included: included.get(key) || [],
    mcps: [{ name: 'Catálogo de exemplo', client: 'Claude Code', origin: 'mine', scope: 'Demonstração', detail: 'Servidor fictício, sem conexão', calls: 4 },
      { name: 'Documentação de exemplo', client: 'Codex', origin: 'openai', scope: 'Demonstração', detail: 'Servidor fictício, sem conexão', calls: 2 }] });
  function preview(title, text) {
    document.getElementById('demoPreviewTitle').textContent = title;
    document.getElementById('demoPreviewText').textContent = text;
    document.getElementById('demoPreview').showModal();
  }
  window.oraculoApi = {
    requestSnapshot: async () => copy(snapshot()), readConnections: async () => copy(state.connections),
    refreshConnections: async () => { notice('Contas fictícias atualizadas localmente.'); return copy(state.connections); },
    connectProvider: blocked,
    listSessions: async () => copy(state.sessions), getSettings: async () => copy(state.settings),
    saveSettings: async next => { for (const key of ['reduceMotion', 'limitAlertEnabled', 'limitAlertPercent', 'sessionsDays', 'sessionsPage', 'analysisModel']) if (key in next) state.settings[key] = next[key]; emit('update', snapshot()); return copy(state.settings); },
    getAutoStart: async () => false, setAutoStart: async () => { notice('Inicialização automática não é alterada pela demo.'); return false; },
    exportXlsx: async () => { preview('Exportação · exemplo', JSON.stringify(state.sessions.map(({ title, project, tokens, cost }) => ({ title, project, tokens, cost })), null, 2)); return true; },
    setLayout: async () => {}, minimizeWindow: async () => {}, moveMini: () => {},
    hideWindow: async () => { await window.oraculoApp.setLayout('mini'); notice('Modo mini. Clique no mascote para expandir.'); },
    getPinnedSessions: async () => [...pins], pinSession: async (key, pinned) => { session(key); pinned ? pins.add(key) : pins.delete(key); return [...pins]; },
    getSessionSkills: async key => { session(key); return copy(skillData(key)); },
    includeSkills: async (key, paths) => { session(key); included.set(key, skills.filter(s => paths.includes(s.path)).map(s => ({ ...s, used: false, at: Date.now(), mode: 'demo' }))); return { ok: true, demo: true }; },
    getSessionAnalysis: async key => copy(analyses.get(key) || { ok: false }),
    prepareAnalysis: async key => ({ draftId: 'demo', text: 'Contexto fictício: ' + session(key).title, redactions: 0 }),
    prepareHandoff: async key => ({ draftId: 'demo', text: 'Contexto fictício: ' + session(key).title, redactions: 0 }),
    analyzeSession: async key => { const s = session(key); const value = { ok: true, at: Date.now(), markdown: `## Análise de demonstração\nExemplo pré-escrito para **${s.title}**, no projeto **${s.project}**. Nenhum modelo foi chamado.\n\n## Observações\n- Objetivo definido e escopo limitado.\n- Validar navegação por teclado.\n- Registrar o resultado antes do handoff.\n\n## Limite\nEste conteúdo é fictício e não avalia uma sessão real.` }; analyses.set(key, value); return copy(value); },
    showAnalysisFile: blocked, resumeSession: blocked, openSessionFolder: blocked,
    copyResumeCommand: async key => { preview('Exemplo de retomada', session(key).resume); return { ok: true, demo: true }; },
    handoffSession: async (key, options = {}) => { const s = session(key); preview('Handoff · exemplo', `Projeto: ${s.project}\nAtividade: ${s.title}\nDestino: ${options.target || 'outro assistente'}\n\nConcluído: estrutura inicial e revisão visual.\nPróximo passo: testar navegação por teclado.\n\nDados fictícios. Nenhum terminal foi aberto e nenhum arquivo foi criado.`); return { ok: true, demo: true }; },
    showHandoffFile: blocked,
    closeSession: async key => { const s = session(key); s.live = null; waiting = waiting.filter(w => w.key !== key); emit('waiting', waiting); return { ok: true, pid: 'simulado', demo: true }; },
    getTitlesSummary: async () => titleSummary(), setAutoTitles: async () => { notice('Títulos automáticos permanecem desligados. Use ✦ para simular uma alteração.'); return titleSummary(); },
    renameSession: async key => { const s = session(key); s.originalTitle ||= s.title; s.title = 'Revisão · ' + s.originalTitle; renamed++; emit('titles', titleSummary()); return { ok: true, title: s.title, cost: 0, usage: { input_tokens: 0 }, demo: true }; },
    getWaiting: async () => copy(waiting), dismissWaiting: async () => { waiting = []; emit('waiting', waiting); return []; },
    getTerminalActivity: async () => copy(activity),
    onUpdate: on('update'), onConnectionsUpdate: on('connections'), onAttentionUpdate: on('attention'),
    onTerminalActivity: on('activity'), onWaiting: on('waiting'), onTitlesChanged: on('titles')
  };
  window.oraculoDemo = {
    scenario(kind) {
      window.oraculoHex?.endCine();
      waiting = [];
      state.quotas.codex.primary.usedPercent = kind === 'limit' ? 92 : 68;
      state.quotas.gemini.primary = kind === 'missing' ? null : { usedPercent: 18, resetsAt: Math.floor((Date.now() + 10800000) / 1000) };
      for (const quota of Object.values(state.quotas)) quota.observedAt = Date.now();
      if (kind === 'waiting' || kind === 'multiple') waiting = state.sessions.slice(0, kind === 'multiple' ? 2 : 1).map(s => ({ key: s.key, provider: s.tool, tool: s.toolLabel, project: s.project, kind: 'reply', since: Date.now() - 120000 }));
      activity = { kind: 'test', tool: 'Claude Code', project: 'Jardim Digital', phrase: 'validando a navegação de exemplo', at: Date.now() };
      emit('activity', activity); emit('waiting', waiting); emit('update', snapshot());
      notice({ normal: 'Cenário normal: quotas e sessões fictícias.', waiting: 'Uma sessão aguarda resposta.', multiple: 'Duas sessões aguardam resposta.', limit: 'Codex atingiu 92% no cenário fictício.', missing: 'Gemini sem quota disponível: o painel deve mostrar ausência de dados.' }[kind]);
    }
  };
})();
