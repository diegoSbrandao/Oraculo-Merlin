'use strict';
(() => {
  function createDemo(now = Date.now()) {
    const iso = minutes => new Date(now - minutes * 60000).toISOString();
    const projects = ['Jardim Digital', 'Biblioteca Aberta', 'Mapa Cultural', 'Agenda Comunitária', 'Catálogo Solar', 'Oficina Criativa'];
    const tasks = ['Organizar catálogo', 'Revisar acessibilidade', 'Validar formulário', 'Documentar componentes', 'Testar navegação', 'Melhorar busca'];
    const sessions = Array.from({ length: 26 }, (_, i) => {
      const tool = i % 2 ? 'codex' : 'claude';
      const models = tool === 'claude' ? ['Claude · demonstração'] : ['Codex · demonstração'];
      const tokens = 12500 + i * 3700;
      const items = [
        { title: 'Objetivo definido', weight: 30, ok: true, evidence: 'Pedido fictício descreve o resultado esperado.', rule: 'Definir o escopo antes de executar.', sources: [] },
        { title: 'Validação registrada', weight: 40, ok: i % 3 !== 0, evidence: i % 3 ? 'Cenário inclui uma etapa de teste.' : 'Cenário sem teste registrado.', rule: 'Verificar o comportamento alterado.', sources: [] },
        { title: 'Entrega documentada', weight: 30, ok: i % 5 !== 0, evidence: 'Exemplo didático de registro de entrega.', rule: 'Explicar resultado e limitações.', sources: [] }
      ];
      const earned = items.filter(x => x.ok).reduce((sum, x) => sum + x.weight, 0);
      return { key: `${tool}:demo-${i + 1}`, id: `demo-${i + 1}`, tool, toolLabel: tool === 'claude' ? 'Claude Code' : 'Codex',
        title: tasks[i % tasks.length], project: projects[i % projects.length],
        start: iso(i * 110 + 45), end: iso(i < 2 ? i : i * 110), turns: 4 + i % 12,
        tokens, cost: Number((0.12 + i * 0.07).toFixed(2)), activeMs: (18 + i * 3) * 60000,
        models, modelTokens: [[models[0], tokens]], resume: `Exemplo: retomar a sessão demo-${i + 1}`,
        sub: i === 25, subKind: i === 25 ? 'subagent' : null,
        live: i < 2 ? { pid: `demo-${i + 1}` } : null,
        practice: i === 25 ? null : { score: earned, earned, total: 100, items, skipped: [] }
      };
    });
    const quota = (used, weekly) => ({ source: 'Dados fictícios', observedAt: now,
      primary: { usedPercent: used, resetsAt: Math.floor((now + 3 * 3600000) / 1000) },
      secondary: { usedPercent: weekly, resetsAt: Math.floor((now + 4 * 86400000) / 1000) } });
    return { sessions, quotas: { claude: quota(37, 24), codex: quota(68, 42), gemini: quota(18, 12) },
      settings: { autoTitles: false, reduceMotion: false, limitAlertEnabled: true, limitAlertPercent: 80, sessionsDays: 0, sessionsPage: 20 },
      connections: Object.fromEntries(['claude', 'chatgpt', 'gemini'].map(key => [key, { connected: true, status: 'connected', plan: 'Demonstração', email: 'visitante@example.com' }])) };
  }
  if (typeof module !== 'undefined') module.exports = { createDemo };
  if (typeof window !== 'undefined') window.createOraculoDemo = createDemo;
})();
