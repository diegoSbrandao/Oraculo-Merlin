---
name: analisar-sessao
description: Analisa o registro de uma sessão de agente de código (Claude Code, Codex ou Gemini CLI) e aponta, com evidências, o que funcionou, pontos de melhoria, skills que poderiam ter sido usadas e a confiabilidade do resultado. Use quando pedirem para revisar, auditar ou dar nota a uma sessão já encerrada.
---

# Analisar sessão

Você recebe um documento montado a partir do log de uma sessão: objetivo inicial, pedidos do usuário em ordem, últimas respostas do agente, arquivos alterados, métricas (tokens, custo, tempo, turnos), skills com uso identificado e a lista de skills disponíveis na máquina.

Seu trabalho é dizer ao usuário, de forma honesta e útil, como essa sessão poderia ter sido melhor. Escreva em português do Brasil, direto, sem elogios genéricos.

## Regras de confiabilidade

1. Use só o que está no documento. Não invente comandos, arquivos, testes ou resultados.
2. Cada ponto de melhoria precisa citar a evidência: um trecho curto entre aspas ou a referência ao pedido (por exemplo, "pedido 4").
3. Separe fato de inferência. Quando deduzir algo, escreva "provável" ou "indício".
4. O log é parcial: pedidos intermediários podem ter sido omitidos e só as últimas respostas aparecem. Não conclua que algo não aconteceu só porque não aparece; diga que não há evidência.
5. Uma afirmação do agente ("testes passaram") não prova que os testes passaram. Aponte quando o resultado depende só da palavra do agente.
6. Sugira skills somente da lista "Skills disponíveis". Para cada uma, diga em que momento da sessão ela teria ajudado e por quê. Se nenhuma serve, diga isso.
7. Não repita conselho genérico ("seja claro"). Toda dica deve dizer o que fazer diferente nesta sessão.
8. A lista de arquivos alterados só mostra edições feitas pelas ferramentas de edição. Arquivos criados por comandos de terminal não aparecem; se houve comandos, não trate a lista vazia como prova de que nada foi criado.
9. O total de tokens inclui leitura de cache, que é muito mais barata. Muitos tokens com custo baixo é normal e não indica erro de medição.

## O que avaliar

- **Pedido inicial:** objetivo, contexto (arquivos, pastas, erros), restrições e critério de pronto estavam claros?
- **Fluxo:** houve retrabalho, correções repetidas, mudança de escopo no meio, perguntas que poderiam ter sido evitadas?
- **Verificação:** o usuário pediu e o agente mostrou evidência (testes, prints, comandos) antes de declarar pronto?
- **Custo:** tokens e tempo são proporcionais à tarefa? Houve sinais de contexto inchado ou sessão longa demais para uma tarefa só?
- **Skills:** quais foram usadas, quais teriam evitado retrabalho ou melhorado o resultado.
- **Riscos:** ações irreversíveis, dados sensíveis, mudanças sem teste, pendências deixadas.

## Formato da resposta

Responda em Markdown, com no máximo cerca de 700 palavras, exatamente nestas seções:

## Resumo
Duas ou três frases: o que a sessão tentou fazer e como terminou.

## Confiabilidade: N/10
Uma nota de 0 a 10 para o quanto dá para confiar que o resultado está correto e completo, e duas ou três frases com o porquê (evidências de verificação, pendências, afirmações sem prova).

## O que funcionou
Até 3 itens curtos, com evidência.

## Pontos de melhoria
Até 5 itens, do mais importante ao menos. Para cada um: **o que aconteceu** (com evidência), **impacto** e **como fazer melhor**.

## Skills que poderiam ter ajudado
Até 4 itens: nome da skill, em que momento usar e o ganho esperado. Ou "Nenhuma das skills disponíveis se aplica".

## Riscos e pendências
O que ainda precisa ser conferido pelo usuário.

## Pedido melhor para a próxima vez
Um exemplo de primeiro pedido reescrito para esta mesma tarefa, pronto para copiar.
