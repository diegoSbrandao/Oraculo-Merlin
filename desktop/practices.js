'use strict';
// Good-practice score of a session (0-100), from signals read in the local
// logs. Each criterion follows a recommendation of the tool's official docs
// (checked on 20/11/2026, sources below). The score is the weight of the
// criteria met over the weight of the criteria that apply to the session:
// a criterion that does not apply (small session, no edits...) is left out
// instead of counting as a failure. It measures usage signals, not the
// quality of the work.
const fs = require('fs'), path = require('path'), os = require('os');

const SOURCES = {
  cc_bp: ['Claude Code · Best practices', 'https://code.claude.com/docs/en/best-practices'],
  cc_how: ['Claude Code · How Claude Code works', 'https://code.claude.com/docs/en/how-claude-code-works'],
  cc_cache: ['Claude Code · Prompt caching', 'https://code.claude.com/docs/en/prompt-caching'],
  cx_bp: ['Codex · Best practices', 'https://learn.chatgpt.com/guides/best-practices'],
  cx_pr: ['Codex · Prompting', 'https://learn.chatgpt.com/docs/prompting'],
};

// Patterns over the user's prompts (Portuguese and English).
const RX = {
  verify: /\b(testes?|testa[rd]?\w*|test(s|ing)?|rod[ae]r?|execut[ae]r?|verifi\w+|confir[ma]\w*|confer\w+|valid\w+|compar\w+|build|lint|pytest|jest|vitest|screenshot|print|evid[eê]ncias?|done when|pronto quando)\b/i,
  rich: /([\w-]+\.(js|cjs|mjs|ts|tsx|jsx|py|go|rs|java|kt|cs|cpp|c|h|json|md|html|css|scss|ya?ml|toml|sql|ps1|sh|cmd|bat|zip|txt|xml|csv|lock))\b|[A-Za-z]:\\|(^|\s)[.~]?\/[\w.-]+\/|https?:\/\/|\b(erro|error|exception|stack ?trace|traceback|falh[ao]u?|crash)\b|`[^`]+`/i,
  plan: /(\/plan\b|\bplan(o|eje|ejar|ejamento|ning)?\b|antes de (alterar|editar|mudar|implementar|codar|mexer)|passo a passo|\bspec\b)/i,
  correction: /(n[aã]o (funcionou|deu certo|era isso|resolveu|mudou nada|fez)|continua (dando|com|igual|o mesmo|errad|aparecendo|sem)|ainda (n[aã]o|est[aá] (errad|igual|quebrad)|continua|aparece|d[aá] erro)|errad[oa]s?\b|de novo\b|still (not|broken|failing|wrong)|(doesn|didn)'?t work|try again|\bwrong\b)/i,
  testCmd: /\b(test|tests|pytest|jest|vitest|mocha|playwright|cypress|cargo (test|check)|go (test|vet)|npm (run )?(test|check|lint|build)|pnpm (test|build)|yarn (test|build)|node --check|tsc\b|eslint|ruff|mypy|dotnet (test|build)|mvn (test|verify)|gradle\w* test|test-[\w-]+\.(js|cjs|py)|check\.cjs|--selftest)\b/i,
};
const words = t => (String(t).match(/\S+/g) || []).length;
const firstLine = t => String(t).split('\n').map(x => x.trim()).find(Boolean) || '';
const clip = (t, n = 140) => { t = firstLine(t); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

function newSignals() {
  return { w1: 0, rich1: false, ex1: '', nVerif: 0, exVerif: '', nPlan: 0, nCorr: 0, exCorr: '', planMode: false,
    edits: 0, seq: 0, lastEdit: 0, lastTest: 0, testCmd: '', compactions: 0, days: Object.create(null), mainModels: Object.create(null), agentsMd: false };
}
// Called for every real prompt of the user (system lines already filtered).
function notePrompt(sig, text, ts) {
  const first = !sig.ex1;
  if (first) { sig.w1 = words(text); sig.rich1 = RX.rich.test(text); sig.ex1 = clip(text); }
  if (RX.verify.test(text)) { sig.nVerif++; if (!sig.exVerif) sig.exVerif = clip(text); }
  if (RX.plan.test(text)) sig.nPlan++;
  if (!first && RX.correction.test(text)) { sig.nCorr++; if (!sig.exCorr) sig.exCorr = clip(text); }
  const d = ts ? new Date(ts) : null;
  if (d && !isNaN(d)) sig.days[d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate()] = 1;
}
function noteEdit(sig) { sig.edits++; sig.lastEdit = ++sig.seq; }
function noteCommand(sig, command) {
  const c = Array.isArray(command) ? command.join(' ') : String(command || '');
  if (RX.testCmd.test(c)) { sig.lastTest = ++sig.seq; sig.testCmd = clip(c.replace(/\s+/g, ' '), 90); }
}

const memoryCache = new Map();
function memoryFile(cwd, names) {
  const key = cwd + '|' + names.join(',');
  const hit = memoryCache.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.value;
  let value = null;
  try { if (cwd && fs.existsSync(cwd)) value = names.find(n => fs.existsSync(path.join(cwd, n))) || ''; } catch { value = null; }
  memoryCache.set(key, { at: Date.now(), value });
  return value;
}

const src = keys => keys.map(k => ({ title: SOURCES[k][0], url: SOURCES[k][1] }));
const q = t => '“' + t + '”';

function scoreSession(s) {
  const sig = s.sig;
  if (!sig || s.sub || !s.nPrompts || !['claude', 'codex'].includes(s.tool)) return null;
  const claude = s.tool === 'claude', acted = sig.edits > 0 || s.cmds > 0;
  if (!acted && s.nPrompts <= 1 && sig.w1 < 6) return null; // greeting or quick test: nothing to grade
  const items = [], skipped = [];
  const put = (id, title, weight, ok, evidence, rule, tip, sources) => items.push({ id, title, weight, ok, evidence, rule, tip: ok ? '' : tip, sources: src(sources) });
  const large = sig.edits >= 5 || s.turns >= 8 || s.cmds >= 40;

  // 1. Verification (25)
  if (!acted) skipped.push('Como verificar: a sessão não rodou comandos nem alterou arquivos.');
  else {
    const ranTest = sig.lastTest > 0 && sig.lastTest > sig.lastEdit && sig.lastEdit > 0, ok = sig.nVerif > 0 || ranTest;
    put('verify', 'Dizer como verificar o resultado', 25, ok,
      (sig.nVerif ? sig.nVerif + ' de ' + s.nPrompts + ' pedidos falam em testar, rodar ou conferir. Exemplo: ' + q(sig.exVerif) + '. ' : 'Nenhum pedido fala em testar, rodar ou conferir. ')
        + (ranTest ? 'Um teste rodou depois da última alteração: ' + q(sig.testCmd) + '.' : sig.edits ? 'Nenhum teste reconhecido rodou depois da última alteração.' : ''),
      claude ? 'A documentação pede algo que o Claude possa rodar e que volte como passou ou falhou, e pede a evidência: o comando e a saída.'
        : 'A documentação pede para o Codex rodar as verificações e confirmar o resultado, dizendo no pedido o que precisa ser verdade para estar pronto.',
      'Feche o pedido com a checagem: qual comando rodar, qual teste deve passar ou o que comparar.',
      claude ? ['cc_bp'] : ['cx_bp']);
  }
  // 2. Specific first prompt (20)
  {
    const ok = sig.w1 >= 15 || sig.rich1;
    put('context', 'Primeiro pedido específico e com contexto', 20, ok,
      'O primeiro pedido tem ' + sig.w1 + (sig.w1 === 1 ? ' palavra' : ' palavras') + (sig.rich1 ? ' e cita arquivo, caminho, link ou erro.' : ' e não cita arquivo, caminho, link nem erro.') + ' Início: ' + q(sig.ex1),
      claude ? 'A documentação recomenda dizer o arquivo, descrever o sintoma e dizer como fica "resolvido" já no pedido.'
        : 'A documentação sugere incluir no pedido o objetivo, o contexto (arquivos, pastas, docs, erros), as restrições e quando está pronto.',
      'Abra com o objetivo, onde está o problema (arquivo, pasta, erro) e o que não pode mudar.',
      claude ? ['cc_bp'] : ['cx_bp', 'cx_pr']);
  }
  // 3. Plan before editing a large task (15)
  if (!large) skipped.push('Plano antes de editar: sessão pequena.');
  else {
    const ok = sig.planMode || sig.nPlan > 0 || sig.w1 >= 150;
    put('plan', 'Planejar antes de editar em tarefa grande', 15, ok,
      'Sessão grande: ' + s.turns + ' turnos, ' + sig.edits + ' edições, ' + s.cmds + ' comandos. '
        + (sig.planMode ? 'O modo plano foi usado.' : sig.nPlan ? 'Há pedido de plano no texto.' : sig.w1 >= 150 ? 'O primeiro pedido já veio estruturado (' + sig.w1 + ' palavras).' : 'Não achei modo plano nem pedido de plano.'),
      claude ? 'No modo plano o Claude explora e propõe um plano sem editar arquivos; a documentação também sugere escrever a especificação antes de implementar.'
        : 'A documentação recomenda pedir um plano antes de codar quando a tarefa é complexa, ambígua ou difícil de descrever (modo plano, /plan).',
      'Em tarefa desse tamanho, peça o plano primeiro e aprove antes da primeira edição.',
      claude ? ['cc_how', 'cc_bp'] : ['cx_bp']);
  }
  // 4. Persistent instructions in the project (15)
  {
    const home = path.resolve(os.homedir()).toLowerCase(), names = claude ? ['CLAUDE.md', path.join('.claude', 'CLAUDE.md')] : ['AGENTS.md'];
    const inHome = s.cwd && path.resolve(s.cwd).toLowerCase() === home;
    if (!s.cwd) skipped.push('Instruções persistentes: a sessão não registrou a pasta.');
    else if (inHome || !(acted || s.turns >= 3)) skipped.push('Instruções persistentes: sessão fora de um projeto ou curta demais.');
    else {
      const found = memoryFile(s.cwd, names), loaded = !claude && sig.agentsMd;
      if (found === null && !loaded) skipped.push('Instruções persistentes: a pasta da sessão não existe mais.');
      else put('memory', 'Instruções persistentes no projeto', 15, !!found || loaded,
        found ? 'Há ' + found + ' na pasta do projeto (checado agora, não na data da sessão).' : loaded ? 'O Codex carregou um AGENTS.md nesta sessão.' : 'Não há ' + names[0] + ' em ' + s.cwd + ' (checado agora).',
        claude ? 'A documentação manda pôr as regras que valem sempre no CLAUDE.md, em vez de depender do histórico da conversa.'
          : 'A documentação diz que o AGENTS.md é carregado sozinho e é o melhor lugar para dizer como o Codex deve trabalhar no repositório.',
        'Crie o arquivo com os comandos de build e teste, as convenções e o que não mexer.',
        claude ? ['cc_how', 'cc_bp'] : ['cx_bp']);
    }
  }
  // 5. One task per conversation (10)
  {
    const nd = Object.keys(sig.days).length;
    if (s.turns < 3) skipped.push('Uma tarefa por conversa: sessão curta.');
    else put('focus', 'Uma tarefa por conversa', 10, sig.compactions === 0 && nd < 3,
      (sig.compactions ? sig.compactions + (sig.compactions === 1 ? ' compactação' : ' compactações') + ' de contexto. ' : 'Sem compactação de contexto. ') + 'Pedidos em ' + nd + (nd === 1 ? ' dia.' : ' dias.'),
      claude ? 'A documentação recomenda /clear entre tarefas sem relação: não custa nada e o contexto não se enche.'
        : 'A documentação recomenda uma conversa por unidade coerente de trabalho; uma conversa para o projeto inteiro incha o contexto.',
      'Ao mudar de assunto, comece outra conversa (ou /clear). Contexto menor custa menos e perde menos instrução.',
      claude ? ['cc_bp'] : ['cx_bp']);
  }
  // 6. Restart after two failed corrections (10) - explicit only in Claude's docs
  if (!claude) skipped.push('Recomeçar depois de duas correções: recomendação só da documentação do Claude Code.');
  else if (s.nPrompts < 3) skipped.push('Recomeçar depois de duas correções: poucos pedidos.');
  else put('corrections', 'Recomeçar em vez de corrigir pela terceira vez', 10, sig.nCorr < 3,
    sig.nCorr + (sig.nCorr === 1 ? ' pedido parece' : ' pedidos parecem') + ' correção de algo que não deu certo' + (sig.exCorr ? '. Exemplo: ' + q(sig.exCorr) + '.' : '.'),
    'A documentação recomenda: depois de duas correções que não resolveram, rodar /clear e escrever um pedido melhor em vez de uma terceira correção.',
    'Na terceira tentativa, pare: /clear e reescreva o pedido com o que aprendeu nas duas primeiras.',
    ['cc_bp']);
  // 7. Pick the model at the start (5) - Claude's prompt cache is per model
  const models = Object.keys(sig.mainModels);
  if (!claude) skipped.push('Modelo escolhido no início: critério ligado ao cache do Claude Code.');
  else if (s.turns < 3) skipped.push('Modelo escolhido no início: sessão curta.');
  else put('model', 'Escolher modelo e esforço no início', 5, models.length <= 1,
    models.length > 1 ? 'A conversa principal usou ' + models.length + ' modelos: ' + models.join(', ') + '.' : 'Um modelo na conversa principal' + (models[0] ? ': ' + models[0] + '.' : '.'),
    'A documentação recomenda escolher modelo e esforço no começo: cada modelo tem o próprio cache, e trocar no meio recalcula a requisição inteira.',
    'Defina o modelo antes de começar a tarefa.',
    ['cc_cache']);

  const total = items.reduce((a, x) => a + x.weight, 0);
  if (!total) return null;
  const earned = items.filter(x => x.ok).reduce((a, x) => a + x.weight, 0);
  return { score: Math.round(earned / total * 100), earned, total, items, skipped };
}

module.exports = { newSignals, notePrompt, noteEdit, noteCommand, scoreSession, SOURCES, RX };
