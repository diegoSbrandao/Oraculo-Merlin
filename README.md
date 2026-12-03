# Oráculo Merlin

**Sessões, quotas e continuidade do trabalho em uma única visão.**

Criado por **[Diego Sousa Brandão](https://github.com/diegoSbrandao)**.

[Instalar e conectar contas](docs/setup.md) · [English](docs/README.en.md) · [Arquitetura](docs/architecture.md) · [Estudo de caso](docs/case-study.md) · [Privacidade](docs/privacy.md)

![Oráculo Merlin em ação: quotas, busca, filtros, skills, análise, handoff e alertas](docs/images/oraculo-merlin-apresentacao.gif)

*Demonstração de 36,5 segundos com 12 ações e dados fictícios. [Abrir o GIF completo](docs/images/oraculo-merlin-apresentacao.gif).*

O Oráculo organiza o acompanhamento de assistentes de programação: o que está em andamento, quem aguarda uma resposta e como continuar uma sessão sem perder contexto. Merlin, o mascote, transforma esses estados em avisos visuais.

Este repositório inclui o **aplicativo funcional para Windows**, com integrações locais de Claude Code, ChatGPT/Codex e Gemini/Antigravity, e uma **demo separada** com dados fictícios para experimentar sem contas.

## Para que serve o painel?

Você trabalha em um projeto com Claude Code, deixa outra tarefa no Codex e quer acompanhar a quota Google. Em vez de conferir cada janela, o Oráculo reúne o estado desses clientes e oferece uma lista das sessões para investigar ou continuar o trabalho.

O painel responde a perguntas práticas: **qual sessão está aberta? Qual espera minha resposta? Quanto da quota foi usado? Em qual projeto eu estava trabalhando? Como retomo ou passo o contexto para outra ferramenta?**

### Visão compacta: acompanhar enquanto você trabalha

- **Abas por serviço:** Claude, Codex e Gemini têm indicadores próprios de quota. Uma conta conectada pode não fornecer quota; o painel mostra essa ausência em vez de inventar um saldo.
- **Rodada atual e semana:** veja uso percentual, horário de renovação e contagem regressiva quando o cliente fornece esses dados. As projeções de ritmo são estimativas, não uma promessa de quando seu plano vai esgotar.
- **Uso por modelo:** consulte a participação dos modelos nos tokens registrados, com períodos de 7 ou 30 dias, quantidade de sessões e tempo ativo estimado. Na tabela atual, esse histórico vem de Claude e Codex.
- **Merlin:** o mascote descreve sinais de atividade dos terminais — leitura, edição, testes e conclusão — e chama atenção para sessões esperando por você.
- **Modo mini:** reduza o widget a um acompanhamento menor e volte à visão completa quando precisar. Arraste o painel para posicioná-lo na tela.

### Visão expandida: encontrar e continuar sessões

Cada linha reúne **última atividade, nota de boas práticas, título, projeto, ferramenta, modelos, tokens, custo equivalente de API e tempo ativo estimado**.

Você pode buscar por atividade ou projeto, filtrar Claude/Codex, ver sessões abertas ou subagentes, ordenar por data, nota ou custo e fixar sessões no topo. Nas preferências, escolha o período do histórico e quantas linhas mostrar antes de carregar mais.

| Ação | O que acontece no aplicativo funcional |
|---|---|
| **Retomar** | Abre Git Bash na pasta do projeto e usa o comando de continuação da sessão |
| **Handoff** | Abre revisão editável com ocultação de padrões sensíveis; após confirmar, gera contexto local para outra ferramenta |
| **Skills / MCPs** | Mostra skills identificadas no registro, itens disponíveis e servidores, agrupados por origem; detecção depende dos sinais disponíveis |
| **Incluir skills** | Prepara um pedido para usar as skills selecionadas; a inclusão não prova que elas já foram usadas |
| **Analisar** | Após revisão editável, envia o contexto ao modelo escolhido para apontar observações e melhorias; consome quota |
| **Nota** | Abre os critérios, pesos e evidências da heurística de boas práticas; não mede a qualidade do trabalho nem a produtividade de pessoas |
| **✦ Título** | Solicita ao Codex um nome curto para a sessão; títulos automáticos começam desligados |
| **Encerrar** | Tenta fechamento normal; o forçado exige confirmação adicional e pode perder trabalho não salvo |

### Alertas e preferências

Sessões esperando resposta recebem destaque âmbar. O cenário com duas sessões na demo mostra como os avisos coexistem. O aviso de limite pode ser configurado nos patamares oferecidos pela interface, com botão para testar a apresentação do alerta.

As preferências também incluem o modelo de análises e títulos, redução de movimentos, inicialização com o Windows e exportação de sessões Claude para Excel. O app funcional grava dados localmente; handoffs, exportações e análises devem ser revisados antes de compartilhar.

A revisão automática detecta apenas padrões conhecidos: confira o texto antes de confirmar. Salvar um handoff no projeto exige confirmação adicional e usa um nome único. Encerrar uma sessão só fica disponível quando há associação exata ao processo; associações estimadas são apenas informativas.

**O custo mostrado é uma equivalência pelas tarifas de API conhecidas pelo app, não a fatura da sua assinatura.** Quotas, tokens registrados e custo equivalente são informações diferentes. Modelos sem preço conhecido ficam sem estimativa.

## Usar com suas contas

Com Windows, Node.js 22.13 ou superior e Git for Windows:

```powershell
git clone https://github.com/diegoSbrandao/Oraculo-Merlin.git
cd Oraculo-Merlin
npm ci
npm start
```

Instale e autentique os clientes oficiais dos assistentes que deseja acompanhar. Abra a engrenagem do Oráculo → **Contas e conexões** → **Entrar / Verificar**. Siga o [guia por assistente](docs/setup.md) para configurar quotas Claude, conta ChatGPT, Antigravity, caminhos alternativos e resolver problemas de conexão.

O histórico é local, não uma importação completa dos sites dos provedores. Recursos disponíveis dependem do cliente e da versão; Gemini não tem histórico na tabela atual. A janela funcional passou no smoke test Windows do CI com contas fictícias; os logins reais continuam sem validação de ponta a ponta.

## Experimentar sem contas

Instale Node.js 22.13 ou superior e Git. Depois execute no terminal:

```sh
git clone https://github.com/diegoSbrandao/Oraculo-Merlin.git
cd Oraculo-Merlin
npm run demo
```

Abra **http://127.0.0.1:4173**. A demo no navegador não precisa instalar dependências. Use `Ctrl+C` para encerrar o servidor.

Para abrir a **demo** em uma janela desktop, execute `npm ci` e `npm run demo:desktop`. `npm start` abre o aplicativo funcional. A instalação inicial baixa as dependências; durante o uso, somente a edição funcional conversa com os clientes e provedores.

## Posso conectar minhas contas?

**Sim, no aplicativo funcional aberto por `npm start`.** As credenciais ficam sob responsabilidade dos clientes oficiais. Não envie senhas, chaves ou arquivos de autenticação para este repositório.

Na **demo** (`npm run demo` ou `npm run demo:desktop`), contas e sessões continuam fictícias. Seus controles não conectam contas nem leem históricos.

A integração AWS fica para uma demonstração separada. Ações de análise e títulos no aplicativo funcional podem enviar conteúdo ao Codex e consumir quota; veja [dados e privacidade](docs/privacy.md).

## Um roteiro de dois minutos

1. **Visão geral:** compare quotas e veja os modelos usados nas sessões fictícias.
2. **Espera por você:** observe o destaque âmbar e a mensagem do Merlin. Experimente duas sessões esperando ao mesmo tempo.
3. **Limite de uso / Sem quota disponível:** compare um alerta realçado com a ausência explícita de informação.
4. **Sessões:** busque um projeto, ordene as linhas, fixe uma sessão e carregue mais resultados.
5. **Nota / Skills / MCPs:** abra os detalhes e veja os critérios e as origens dos exemplos.
6. **Handoff / Analisar:** explore prévias locais de continuidade e análise, sem abrir um terminal.
7. **Compactar / expandir:** compare o acompanhamento compacto com a visão detalhada.

## Aplicativo funcional e demo: o que muda?

![Duas sessões fictícias aguardando resposta](docs/images/waiting.png)

| Recurso | Aplicativo funcional (`npm start`) | Demo (`npm run demo`) |
|---|---|---|
| Contas e quotas | Consulta clientes locais compatíveis e suas contas | Contas e percentuais fictícios |
| Histórico | Registros locais Claude/Codex | 26 sessões sintéticas |
| Espera por resposta | Sinais e heurísticas locais; hooks Claude opcionais | Cenários selecionáveis com um ou dois serviços |
| Boas práticas | Critérios aplicados aos sinais do registro | Três critérios didáticos |
| Skills e MCPs | Configurações e sinais locais | Exemplos agrupados por origem |
| Handoff | Documento local e opção de continuar em outro cliente | Prévia fictícia |
| Análise e títulos | Acionam Codex e consomem quota quando usados | Resultados simulados, sem chamar modelos |
| Encerramento | Encerra o processo CLI após confirmação | Altera somente o estado da página |
| Exportação | Arquivo Excel das sessões Claude | Prévia de dados fictícios |
| AWS | Fora desta edição | Fora desta edição |

Na demo, tokens, custos, nomes de modelos e resultados são ilustrativos. Não representam tarifas, cobranças ou medições reais.

## Como funciona

```mermaid
flowchart LR
  D[Dados sintéticos] --> A[API de demonstração em memória]
  A --> Q[Quotas e alertas]
  A --> S[Sessões e handoffs]
  A --> M[Merlin]
  N[Servidor estático local ou Electron] --> A
```

O diagrama descreve a demo. O aplicativo funcional fica em `desktop/`: processo principal, preload com operações específicas, leitores de histórico em worker e clientes de autenticação/quota. Veja as decisões e limitações na [arquitetura](docs/architecture.md).

## Desenvolvimento

```sh
npm test
npm run test:connections
npm run audit:public
npm ci
npx playwright install chromium
npm run test:ui
```

O teste visual usa Chromium em um contexto isolado, verifica interações e registra tentativas de acesso externo. Capturas de teste ficam em `test-output/`, ignorado pelo Git. Para o teste desktop opcional, use `npm run test:desktop` em um ambiente gráfico funcional.

`npm test` inclui regressões de segurança e leitura, contas/RPC, consumo, boas práticas, fontes de quota, sessões, espera e atividade. O CI roda essa mesma bateria, além dos testes de interface. Veja a [validação e suas limitações](docs/validation.md) e o [benchmark sintético de escala](docs/benchmark.md).

## Autoria e contribuições

Concepção e desenvolvimento: **Diego Sousa Brandão**. Sugestões e relatos reproduzíveis são bem-vindos nas Issues. Consulte [CONTRIBUTING.md](CONTRIBUTING.md), [créditos](THIRD_PARTY_NOTICES.md) e a [licença MIT](LICENSE).

Projeto independente, sem afiliação oficial com os serviços representados.
