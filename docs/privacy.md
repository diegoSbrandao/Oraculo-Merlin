# Dados e privacidade

O repositório tem dois modos. **Demo** (`npm run demo` / `npm run demo:desktop`) usa sessões, projetos, contas e métricas fictícios. **Aplicativo funcional** (`npm start`) usa seus clientes e registros locais. O endereço `visitante@example.com` pertence à demo.

## O que a demo não faz

- Não procura pastas de Claude, Codex, Gemini, AWS ou do Oráculo instalado.
- Não lê conversas, credenciais, variáveis de autenticação ou configurações pessoais.
- Não executa comandos, abre terminais, encerra processos ou altera a inicialização do sistema.
- Não chama modelos, registra telemetria ou envia dados a um backend.
- Não grava arquivos de handoff, análise ou exportação. Essas ações abrem prévias na página.

## Estado local

Sessões, fixações e resultados de ações vivem em memória. A interface pode gravar preferências de apresentação e leituras fictícias de quota no armazenamento local do navegador. **Reiniciar demo** limpa o armazenamento desta origem e recarrega a página. O Electron pode criar seu cache normal de aplicação.

## Publicação

O repositório público começa com um novo histórico e um conjunto explícito de arquivos. Não contém o histórico do repositório de desenvolvimento, seus handoffs nem a configuração da instalação do autor. Nome e perfil público do autor aparecem intencionalmente.

## Aplicativo funcional: seus dados

- Consulta conta e quota pelos clientes oficiais autenticados. As credenciais continuam sob controle desses clientes; o Oráculo não cria um arquivo de tokens.
- Lê históricos locais Claude/Codex, metadados de sessões e configuração de skills/MCPs para exibição. A interface pode mostrar conta, projetos e caminhos do seu computador.
- Mantém preferências, handoffs, exportações e análises em `~/.oraculo-merlin`. Esses arquivos podem conter prompts, respostas e caminhos. O instalador Claude salva um backup local das preferências antes de modificá-las.
- Analisar uma sessão exige revisar um rascunho editável antes de enviá-lo ao modelo via Codex. Handoffs também exigem essa revisão antes de gravar ou abrir outro cliente. O app oculta padrões comuns de tokens, chaves privadas, senhas, e-mails e diretórios pessoais; não detecta todos os dados sensíveis. A etapa final repete a ocultação de padrões para reduzir reintrodução acidental. Títulos automáticos enviam trechos quando ativados; começam desligados nesta edição. Essas ações usam sua conta e quota. Retomar e handoff podem iniciar clientes de outros provedores conforme sua escolha.
- Não inclui backend ou coletor AWS. Conteúdo não é enviado a um servidor do mantenedor. Provedores recebem dados nas ações de autenticação e uso dos respectivos clientes.

Revise handoffs, exportações, análises e capturas antes de compartilhar. Não publique arquivos de autenticação, backups de configuração ou históricos pessoais. Veja o [guia de conexão](setup.md).

`npm run audit:public` verifica nomes proibidos e padrões conhecidos de segredos e dados pessoais. Isso complementa revisão humana e visual; uma busca por padrões não é garantia universal de ausência de dados sensíveis.

## Conteúdo histórico e ferramentas

As análises e títulos passam instruções confiáveis como argumento e histórico como JSON em stdin, sem interpolar esse conteúdo em comandos de shell. O Codex usa configuração restritiva, sem carregar a configuração pessoal, pasta de trabalho separada, modo somente leitura, sessão efêmera e shell, imagens, busca, conectores e delegação desativados. A autenticação continua sendo a do cliente. CLI incompatível falha sem alternativa permissiva. As opções seguem a [referência oficial de configuração](https://learn.chatgpt.com/docs/config-file/config-reference) e o [modo não interativo](https://learn.chatgpt.com/docs/non-interactive-mode).

Essas medidas reduzem prompt injection, sem garantir que um modelo ignore toda instrução maliciosa. Handoffs abrem o cliente escolhido com as permissões desse cliente; o Oráculo não redefine a política de ferramentas de Claude/Gemini/Codex interativos. Revise o contexto e as aprovações do destino. Títulos automáticos são uma autorização para envio dos trechos sanitizados sem prévia de cada chamada; mantenha a opção desligada para históricos sensíveis.

O processo de consolidação e os limites da limpeza estão documentados em [histórico público](public-history.md).
