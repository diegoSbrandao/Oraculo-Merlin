'use strict';
const fs=require('node:fs'),path=require('node:path'),ExcelJS=require('exceljs');
function createHistoryExport({usage,file,dialog}) {
const CACHE_WASTE_MIN_TOKENS=20000,CACHE_WASTE_HIT_RATIO=0.5;
// Mesma logica de abreviacao de tokens do renderer (formatTokens em
// renderer.js), replicada aqui porque o processo main nao carrega o
// bundle do renderer.
function formatTokensShort(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatModelBreakdown(tokensByModel) {
  return Object.entries(tokensByModel || {})
    .sort((a, b) => b[1] - a[1])
    .map(([model, tokens]) => `${model}: ${formatTokensShort(tokens)}`)
    .join(', ');
}

// Avaliacao de "boa pratica" por sessao: media de tokens/mensagem,
// relativa a sessao mais verbosa do PROPRIO historico exportado (nao um
// numero absoluto inventado - mesma logica de "dado real, sem
// benchmark oficial" ja usada em getSevenDayMedian). Mesmas 3 cores do
// esquema de %-uso ja usado no widget (renderCompactPct em renderer.js:
// verde/amarelo/vermelho), so os cortes mudam (60%/90% do pior caso,
// nao 41%/80% de um teto).
const EVAL_TIER_COLOR = {
  ok: 'FFD9F5E3', // tinta clara do verde #3ee673
  warn: 'FFFFF3C4', // tinta clara do amarelo #ffd23f
  bad: 'FFFFD6D1', // tinta clara do vermelho #ff4d3d
};
const EVAL_TIER_LABEL = {
  ok: 'Boa pratica',
  warn: 'Pode melhorar',
  bad: 'Excessiva',
};

// Classificacao de eficiencia de cache por sessao pro export Excel — 3
// faixas (em vez das 2 de CACHE_WASTE_HIT_RATIO) pra dar contexto na
// planilha, nao so alertar/nao alertar. MESMO dado local que ja usamos pro
// badge do mascote (cacheHitRatio de usage.js::parseSessionFile) — nao le
// UMA linha sequer de conteudo de prompt, nao chama nenhuma API/LLM, custo
// de token ZERO (decisao deliberada: "prompt quality" de verdade exigiria
// ler o texto, o que quebraria a linha de privacidade do projeto e custaria
// tokens a cada export — a razao de cache e um proxy que fica so com dados
// que o Claude Code ja registra localmente).
function cacheHealthTier(session) {
  const cacheTotal = (session.cacheCreationTokens || 0) + (session.cacheReadTokens || 0);
  if (session.cacheHitRatio == null || cacheTotal < CACHE_WASTE_MIN_TOKENS) {
    return { label: 'Sem dado', argb: 'FFB8B0A6' };
  }
  if (session.cacheHitRatio >= 0.8) return { label: 'Verde', argb: 'FF3EE673' };
  if (session.cacheHitRatio >= CACHE_WASTE_HIT_RATIO) return { label: 'Amarelo', argb: 'FFFFD23F' };
  return { label: 'Vermelho', argb: 'FFFF4D3D' };
}

async function exportHistorySessions() {
  const sessions = await usage.getSessionHistory();
  const maxAvgTokensPerMessage = Math.max(1, ...sessions.map((s) => s.avgTokensPerMessage));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Oráculo';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Sessoes', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: 'Sessao', key: 'sessionId', width: 12 },
    { header: 'Projeto', key: 'project', width: 22 },
    { header: 'Inicio', key: 'start', width: 18 },
    { header: 'Fim', key: 'end', width: 18 },
    { header: 'Duracao (min)', key: 'durationMin', width: 14 },
    { header: 'Tokens', key: 'tokens', width: 14 },
    { header: 'Tokens entrada', key: 'inputTokens', width: 14 },
    { header: 'Tokens saida', key: 'outputTokens', width: 14 },
    { header: 'Tokens cache (criacao)', key: 'cacheCreationTokens', width: 18 },
    { header: 'Tokens cache (leitura)', key: 'cacheReadTokens', width: 18 },
    { header: 'Modelo principal', key: 'topModel', width: 22 },
    { header: 'Modelos (detalhe)', key: 'modelBreakdown', width: 30 },
    { header: 'Mensagens', key: 'entryCount', width: 12 },
    { header: 'Tokens/mensagem', key: 'avgTokensPerMessage', width: 16 },
    { header: 'Avaliacao', key: 'evaluation', width: 16 },
    { header: 'Cache reaproveitado', key: 'cachePct', width: 18 },
    { header: 'Eficiencia', key: 'efficiency', width: 8 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF1B1712' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD97757' } };
  headerRow.alignment = { vertical: 'middle' };
  headerRow.getCell('evaluation').note =
    'Relativa a sessao mais verbosa (mais tokens/mensagem) do proprio historico exportado, nao um numero oficial da Anthropic. <60% do pior caso = boa pratica, 60-90% = pode melhorar, >=90% = excessiva.';
  headerRow.getCell('efficiency').note =
    'Baseado na razao de tokens de cache lidos vs. criados na sessao (dado local, sem ler o conteudo dos prompts). '
    + 'Verde >=80% reaproveitado, Amarelo >=50%, Vermelho <50%. "Sem dado" = sessao pequena demais pra julgar.';

  for (const s of sessions) {
    const tier = await usage.tierForAvgTokensPerMessage(s.avgTokensPerMessage, maxAvgTokensPerMessage);
    const cacheTier = cacheHealthTier(s);
    const row = sheet.addRow({
      sessionId: s.sessionId.slice(0, 8),
      project: s.project,
      start: new Date(s.startMs),
      end: new Date(s.endMs),
      durationMin: Math.max(1, Math.round((s.endMs - s.startMs) / 60000)),
      tokens: s.totalTokens,
      inputTokens: s.inputTokens,
      outputTokens: s.outputTokens,
      cacheCreationTokens: s.cacheCreationTokens,
      cacheReadTokens: s.cacheReadTokens,
      topModel: s.topModel,
      modelBreakdown: formatModelBreakdown(s.tokensByModel),
      entryCount: s.entryCount,
      avgTokensPerMessage: Math.round(s.avgTokensPerMessage),
      evaluation: EVAL_TIER_LABEL[tier],
      cachePct: s.cacheHitRatio == null ? null : s.cacheHitRatio,
      efficiency: '',
    });
    row.getCell('start').numFmt = 'dd/mm/yyyy hh:mm';
    row.getCell('end').numFmt = 'dd/mm/yyyy hh:mm';
    row.getCell('tokens').numFmt = '#,##0';
    row.getCell('inputTokens').numFmt = '#,##0';
    row.getCell('outputTokens').numFmt = '#,##0';
    row.getCell('cacheCreationTokens').numFmt = '#,##0';
    row.getCell('cacheReadTokens').numFmt = '#,##0';
    row.getCell('avgTokensPerMessage').numFmt = '#,##0';
    row.getCell('cachePct').numFmt = '0%';
    row.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EVAL_TIER_COLOR[tier] } };
    });
    // So a cor da celula (sem texto) — a legenda fica na nota do cabecalho.
    row.getCell('efficiency').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cacheTier.argb } };
  }

  // Aba nova: onde foi gasto tokens por ferramenta (Read, Bash, Grep,
  // etc.), historico inteiro (mesmo escopo das sessoes acima) - pedido
  // do usuario pra saber o que mais pesa alem de olhar sessao por sessao.
  const toolBreakdown = await usage.getToolBreakdownAllTime();
  const toolTotal = Math.max(1, toolBreakdown.reduce((sum, t) => sum + t.approxTokens, 0));
  const toolSheet = workbook.addWorksheet('Ferramentas', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  toolSheet.columns = [
    { header: 'Ferramenta', key: 'name', width: 20 },
    { header: 'Chamadas', key: 'count', width: 12 },
    { header: 'Tokens (aprox.)', key: 'approxTokens', width: 16 },
    { header: '% do total', key: 'pct', width: 12 },
  ];
  const toolHeaderRow = toolSheet.getRow(1);
  toolHeaderRow.font = { bold: true, color: { argb: 'FF1B1712' } };
  toolHeaderRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD97757' } };
  toolHeaderRow.alignment = { vertical: 'middle' };
  toolHeaderRow.getCell('approxTokens').note =
    'Estimativa por tamanho do texto de retorno da ferramenta (chars/4) - nao vem com `usage` proprio da API, so a resposta inteira tem esse dado.';
  for (const t of toolBreakdown) {
    const row = toolSheet.addRow({
      name: t.name,
      count: t.count,
      approxTokens: t.approxTokens,
      pct: t.approxTokens / toolTotal,
    });
    row.getCell('count').numFmt = '#,##0';
    row.getCell('approxTokens').numFmt = '#,##0';
    row.getCell('pct').numFmt = '0.0%';
  }
  if (toolBreakdown.length > 0) {
    toolSheet.getRow(2).font = { bold: true };
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  await workbook.xlsx.writeFile(file);

  dialog.showMessageBox({
    type: 'info',
    title: 'Exportado',
    message: `${sessions.length} sessoes exportadas para:\n${file}`,
  });
}


return exportHistorySessions;
}
module.exports={createHistoryExport};
