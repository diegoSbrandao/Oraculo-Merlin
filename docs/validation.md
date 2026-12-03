# Validação e limites

## Bateria automatizada

`npm test` executa o runner em `scripts/run-tests.cjs`, incluindo os testes Node e todas as suítes legadas. O CI roda o mesmo comando, a auditoria de publicação e os dois testes de interface.

- Testes Node: dados fictícios, servidor local, integração Claude, segurança, leitores, compatibilidade Excel e progresso/timeout do worker.
- Suítes legadas: consumo, boas práticas, fontes de quota, sessões/handoff, espera, conta/RPC e atividade.
- `npm run test:ui`: 16 verificações da demo, sem tentativas de rede externa nem erros de JavaScript.
- `npm run test:functional-ui`: interface funcional no Chromium com backend simulado; verifica sessões, assets, alerta local, contas, modelo escolhido, cancelamento antes do envio e edição do contexto de análise/handoff.
- `npm run test:window`: smoke da janela funcional Electron com diretório temporário, clientes ausentes, watcher simulado e IPC/preload reais. Aprovado no job Windows da [execução de CI 47118539121](https://github.com/diegoSbrandao/Oraculo-Merlin/actions/runs/47118539121). Não testa login real.
- `npm run audit:public`: padrões de segredos, dados pessoais e arquivos que não devem ser publicados. Não é uma prova absoluta de ausência de informação sensível.
- `npm audit`: dependências verificadas após atualização de Electron e override compatível de UUID, com teste de escrita/leitura Excel.

Na rodada de correção, as suítes legadas aprovaram 109 verificações. Os testes de regressão cobrem IDs usados como opções, arquivos aceitos como pastas, remetentes IPC, navegação local, descoberta de Git Bash, processos ambíguos/PIDs alterados, confirmação de handoff e preservação de diretórios passados por argumento a testes.

As fixtures ficam em diretórios temporários criados pelo próprio teste. O teste de sessões não apaga nem reutiliza uma pasta fornecida pelo usuário. Os testes de interface mantêm evidências em `test-output/`, ignorado pelo Git.

## Histórico grande

Cada requisição tem seu identificador e timeout por falta de progresso, com limite total de cinco minutos. Progresso de uma leitura não renova o prazo de outra. Uma requisição expirada não interrompe outra ainda ativa; o worker é renovado ao ficar ocioso. Caches de arquivos são limitados e o processo mantém uma barreira de memória. A correção evita interromper automaticamente uma leitura ativa só porque passou de 30 segundos. Não comprova capacidade para qualquer volume de histórico; há uma medição reproduzível com dados sintéticos em [benchmark de histórico](benchmark.md). Ela não define um limite universal; indexação persistente continua sendo uma opção para volumes maiores.

## Precisão dos dados

Quotas oficiais, histórico local, projeções de ritmo e equivalência de custo são dados diferentes. Os totais derivados de bancos Antigravity usam a data de modificação da conversa e são marcados como estimativas no snapshot. Não são consumo exato por dia. O preço de títulos não é fixado em um tooltip separado: o app usa sua tabela de preços e informa quando a estimativa não existe.

## Windows: teste local e CI são resultados distintos

| Ambiente | O que foi executado | Resultado e alcance |
|---|---|---|
| Windows local desta revisão | Tentativa de iniciar a janela com Electron 43.8.13 | Bloqueada pela ACL do diretório de runtime antes de abrir a interface. **A tentativa local não foi aprovada.** A sandbox foi mantida; não foram alteradas permissões do sistema para contornar o erro. |
| Windows do GitHub Actions | `npm run test:window`, janela funcional Electron, preload e IPC reais, home temporário, clientes ausentes e watcher simulado | **Smoke aprovado no CI**, conforme o job `windows-renderer` da [execução 47118539121](https://github.com/diegoSbrandao/Oraculo-Merlin/actions/runs/47118539121). Esse ambiente é separado do Windows local. |
| Chromium local e CI | Demo e renderer funcional com backend simulado | Testa interface e interações; não substitui teste de login real ou de todos os clientes nativos. |

O bloqueio local não invalida o smoke do CI, e o smoke do CI não transforma a tentativa local em sucesso. Nenhum desses resultados comprova autenticação real nos provedores. Logins reais, compatibilidade com todas as versões dos clientes e execução de análises com uma conta real continuam sem validação de ponta a ponta. As restrições e os erros do Codex são testados com cliente simulado, sem consumir quota.

Esta edição não inclui o pipeline AWS. A revisão técnica não atesta direitos de terceiros nem substitui a verificação de origem e das licenças dos componentes.
