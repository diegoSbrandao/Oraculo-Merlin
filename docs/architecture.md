# Arquitetura da edição pública

Autor: Diego Sousa Brandão.

## Fronteira da demonstração

A interface preserva os componentes do Oráculo: quotas, sessões, modais, estados de espera e mascote. Nesta edição, `renderer/demo-api.js` implementa o contrato que a interface consome, usando `renderer/demo-data.js`. Tudo que aparece nas sessões é sintetizado; nenhuma amostra de conversa real foi copiada.

`main.js` contém a janela da demo. `scripts/serve.js` serve somente seus assets no navegador, em `127.0.0.1`. A demo não tem operações privilegiadas.

CSS, mascote, contagem regressiva e normalização de quotas ficam em `shared/`, usados pelos dois modos. Os controladores de aplicação e sessões permanecem separados porque a demo tem prévias e ações simuladas, enquanto o aplicativo funcional executa operações locais.

## Aplicativo funcional

`desktop/main.js` é o ponto de entrada de `npm start`. Usa preload com operações específicas, isolamento de contexto e Node desabilitado no renderer. `native-accounts.js` consulta os clientes locais por CLI e RPC; `client-paths.js` resolve caminhos padrão, PATH e overrides. `history-client.js`/`history-worker.js` limitam processamento do histórico fora da interface.

`sessions.js`, `terminal-activity.js` e `waiting.js` processam registros locais. Retomar/handoff podem abrir terminais; análises e títulos opcionais acionam Codex. As configurações são gravadas na pasta de dados do usuário. Nenhum arquivo de conta do autor acompanha a distribuição. Veja [instalação](setup.md) e [privacidade](privacy.md).

As mensagens IPC exigem a janela, frame principal e URL de entrada esperados. Navegação interna é bloqueada e links externos usam uma lista de hosts de referência. O renderer tem CSP, sandbox explícito e permissões negadas por padrão. Retomadas aceitam somente IDs UUID; abertura de projeto exige diretório local. Encerramento fica disponível apenas para associação exata de processo, revalidada antes da ação.

O worker mantém o limite de memória e usa timeout por inatividade, renovado por progresso real de leitura, com prazo total de cinco minutos. Caches de arquivos têm limite de entradas. Isso reduz interrupções prematuras, mas não promete processar históricos arbitrariamente grandes: o [benchmark sintético](benchmark.md) mede 100, 1.000 e 5.000 sessões. Carga real e indexação persistente ainda precisam ser consideradas para volumes maiores.

## Decisões

| Decisão | Motivo | Limitação |
|---|---|---|
| Dados sintéticos por construção | Evitar depender de anonimização de conversas reais | Não mede qualidade das integrações nativas |
| Estado em memória | Reinício previsível e nenhum arquivo de sessão criado | Alterações não persistem após recarregar |
| Sem backend remoto | Facilitar execução e revisão | Não demonstra colaboração multiusuário |
| Cenários selecionáveis | Reproduzir espera, limites e dados ausentes | Não representa atividade de terminais reais |
| Mesma interface em navegador e Electron | Facilitar experimentação e comparação | Ações do sistema operacional ficam indisponíveis |
| Fontes do sistema e assets locais | Eliminar downloads durante o uso | Aparência da tipografia varia por sistema |

## Comportamentos verificáveis

- Quota ausente não é convertida em zero; quota esgotada tem zero restante.
- A nota didática é a soma dos pesos dos critérios cumpridos sobre os aplicáveis.
- Busca, filtros, ordenação e paginação operam sobre a mesma lista fictícia.
- Fixar, renomear e encerrar modificam apenas o estado da página.
- Handoff abre uma prévia; análise exibe um texto pré-escrito.
- Requisições externas são bloqueadas pela política de conteúdo e pelo Electron.

## Relação com o produto e evolução

As integrações locais fazem parte de `desktop/`. A extensão AWS continua fora deste repositório público.

Uma demonstração futura pode apresentar ingestão de eventos, fila persistente, processamento e painel por equipe. Recursos futuros devem ser identificados como tal e acompanhados de implementação e testes próprios.

## Serviços e fronteiras do contexto

`desktop/services/` separa análise, transferência de contexto, execução restrita do Codex, rascunhos para revisão, terminais, exportação Excel e ciclo de vida da integração Claude. `desktop/main.js` coordena janela, estado e registro de IPC; passou de aproximadamente 920 para 654 linhas nesta rodada.

Rascunhos ficam somente em memória, expiram em 15 minutos e são vinculados à sessão e à operação. Confirmar consome o identificador uma vez. Histórico e instruções seguem canais distintos no CLI. O progresso do worker usa AsyncLocalStorage e ID da requisição; expirar uma leitura não renova nem derruba outra ativa.
