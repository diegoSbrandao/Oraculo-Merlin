# Instalar e conectar suas contas no Windows

O aplicativo funcional (`npm start`) acompanha seus clientes locais. A demonstração (`npm run demo`) usa dados fictícios.

## 1. Instalar

Pré-requisitos: Windows, Node.js 22.13 ou superior e Git for Windows com Git Bash. Instale também os assistentes que deseja acompanhar; não é necessário ter os três.

No PowerShell:

```powershell
git clone https://github.com/diegoSbrandao/Oraculo-Merlin.git
cd Oraculo-Merlin
npm ci
npm start
```

O app inicia como widget. Expanda para ver sessões e use a engrenagem para **Contas e conexões**. Fechar a janela oculta o app; para sair, use o menu da bandeja.

Esta edição usa a pasta de dados `~/.oraculo-merlin`. Não importa automaticamente configurações de outras instalações ou nomes anteriores. Os históricos continuam sendo lidos das pastas dos clientes oficiais.

## 2. Claude Code

1. Instale o cliente nativo pelo [guia oficial de Windows](https://code.claude.com/docs/en/setup).
2. Execute `claude auth login` e conclua a autenticação oficial. Confira com `claude auth status --json`.
3. Na pasta do Oráculo, execute `npm run connect:claude`. Instala o coletor de status line com backup das preferências. Se já existir uma status line personalizada, o comando para sem substituí-la.
4. Para avisos precisos de espera, use `npm run connect:claude -- --hooks`. Os hooks existentes são preservados. São instalados sinais locais de notificação e limpeza, sem guardar o conteúdo do hook.
5. Reinicie o Claude Code, use uma sessão normalmente e clique em **Verificar** no card Claude. Quotas aparecem quando o cliente disponibiliza `rate_limits`; versões ou contas sem esses campos ficam sem quota informada.

O coletor recebe JSON pela [status line oficial](https://code.claude.com/docs/en/statusline). Só percentuais e horários são gravados para a quota. Para desfazer, execute `npm run uninstall:claude` (ou `npm run restore:claude`). A remoção restaura a status line anterior quando ainda pertence à instalação e remove somente os hooks registrados pelo Oráculo, preservando alterações posteriores. Coletores editados pelo usuário e backups locais são mantidos. Falhas na gravação da instalação preservam as preferências originais. Backups usam `settings.json.oraculo-backup-<id>`; nunca os publique. Instalações antigas sem manifesto devem ser reinstaladas antes da remoção automática; para recuperar uma status line anterior, confira o backup original manualmente.

## 3. ChatGPT / Codex

1. Instale um cliente Codex Windows com `codex.exe` e suporte a `app-server --stdio`. Consulte a [documentação oficial](https://learn.chatgpt.com/docs/app-server).
2. Entre com sua conta ChatGPT no cliente, ou clique em **Entrar** no card ChatGPT/Codex e conclua o login na página oficial aberta.
3. Clique em **Verificar**. O Oráculo usa `account/read` e `account/rateLimits/read`. Autenticação somente por chave de API não equivale à conta ChatGPT esperada por esse conector.
4. Abra sessões normalmente. O histórico local alimenta a tabela; o app não importa todo o histórico do site ChatGPT.

## 4. Gemini / Antigravity

1. Instale o [Antigravity CLI](https://antigravity.google/docs/cli-getting-started), execute `agy` e entre com sua conta Google.
2. No Oráculo, clique em **Entrar** ou **Verificar** no card Google. O conector usa ACP para autenticação e `agy --print /usage --output-format json --print-timeout 15s` para quota.
3. A resposta precisa identificar a consulta `usage`, zero rodadas e zero tokens. Versões sem esse contrato mostram quota indisponível.

Gemini CLI pode fornecer autenticação alternativa via ACP, conforme a versão, mas quota depende do Antigravity CLI. O histórico de sessões Gemini não é importado pela tabela atual. Veja os [recursos oficiais do CLI](https://antigravity.google/docs/cli-features).

## 5. Cliente não encontrado

O app procura instalações padrão do usuário e executáveis no PATH. Para instalações diferentes, defina o caminho do seu cliente antes de iniciar:

```powershell
$env:ORACULO_CLAUDE_BIN = (Get-Command claude.exe).Source
$env:ORACULO_CODEX_BIN = (Get-Command codex.exe).Source
$env:ORACULO_AGY_BIN = (Get-Command agy.exe).Source
npm start
```

Defina somente as variáveis dos clientes instalados. Elas apontam para executáveis reais, não atalhos `.cmd`. `ORACULO_GEMINI_JS` aceita o JavaScript do Gemini CLI. `GIT_BASH_PATH` aceita o caminho de `bash.exe` quando Git Bash estiver fora do local padrão. Distribuições npm com apenas um atalho `.cmd` precisam do executável nativo correspondente ou de uma distribuição nativa compatível. Não coloque credenciais nessas variáveis.

## 6. Sessões e dados

- O histórico de Claude e Codex é lido localmente em segundo plano.
- **Retomar** abre Git Bash. **Handoff** primeiro abre uma revisão editável do contexto com ocultação de padrões comuns de segredos; só após confirmar ele grava o documento e pode abrir outro assistente. O destino recebe o histórico como referência e deve aguardar um pedido atual antes de agir. **Encerrar** tenta fechamento normal; o forçado exige nova confirmação, inclusive nativa, e pode perder trabalho não salvo.
- Salvar handoff na pasta do projeto exige confirmação adicional sobre o conteúdo sensível. Os nomes são únicos e não sobrescrevem um arquivo existente. Revise antes de commitar. Projetos em caminhos de rede não são abertos automaticamente.
- O botão de encerrar aparece somente quando o processo foi associado pelo ID exato da sessão. Associações estimadas continuam visíveis, mas devem ser encerradas pelo próprio terminal.
- **Analisar** também exige revisão e edição do contexto antes de enviá-lo ao Codex usando sua conta. Títulos automáticos enviam trechos ao modelo quando habilitados e começam desligados nesta edição. Essas operações consomem quota do plano.
- O modelo padrão é `gpt-6-luna`. Escolha outro identificador em **Preferências → Modelo para análises e títulos** se necessário. `ORACULO_ANALYSIS_MODEL` define o padrão inicial; a preferência salva prevalece. Modelo ou CLI incompatível produz um erro, sem trocar para outro modelo ou remover as restrições automaticamente. O cliente precisa aceitar `--ignore-user-config`, `--strict-config` e as opções restritivas usadas pela aplicação. Quotas e histórico funcionam independentemente desse recurso.
- Dados ficam em `~/.oraculo-merlin` e nas pastas dos clientes oficiais. Handoffs, exportações, backups e análises podem conter informações sensíveis: revise antes de compartilhar.
- Esta edição não inclui coleta/painel AWS nem backend do mantenedor para receber suas sessões.

## Compatibilidade

Autenticação, quota e histórico são capacidades separadas e dependem das versões dos clientes. Estar autenticado não garante quota disponível. Os testes usam contas e sessões fictícias; não representam login real em todos os computadores. A janela Windows requer ambiente gráfico compatível.

Os totais internos extraídos dos bancos Antigravity são identificados no snapshot como estimativas por data de modificação da conversa (`estimated`, `periodBasis`). Retomar uma conversa antiga pode incluir seu total nesse período; esses valores não são consumo exato por dia e não substituem a quota oficial.
