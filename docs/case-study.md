# Estudo de caso: tornar o trabalho visível

Por Diego Sousa Brandão.

## Problema

Ao trabalhar com vários assistentes de programação, o contexto fica dividido entre terminais: um está executando, outro já terminou e outro aguarda uma resposta. Quotas, histórico e decisões de continuidade ficam espalhados.

## Solução

O Oráculo reúne sinais de acompanhamento em uma interface compacta, com uma visão expandida para investigar sessões. O mascote Merlin comunica estados; a tabela permite comparar e continuar trabalhos.

## Decisões demonstradas ponto a ponto

1. **Hierarquia de informação:** quotas e estado atual na visão compacta; detalhes e ações na visão expandida. Experimente o botão de alternância.
2. **Atenção explícita:** espera por resposta usa destaque âmbar e uma mensagem persistente. O cenário de duas sessões mostra simultaneidade.
3. **Ausência de informação:** o cenário sem quota mostra que ausência não equivale a saldo total nem a zero.
4. **Continuidade:** handoffs apresentam objetivo, entrega e próximo passo, evitando depender somente de um título.
5. **Explicabilidade:** a nota abre os critérios e pesos. O exemplo é didático e não mede a qualidade de uma pessoa ou de uma entrega real.
6. **Organização:** busca, filtros, ordenação, fixação e paginação reduzem a quantidade de informação mostrada de uma vez.
7. **Separação de responsabilidades:** a interface consome um contrato; esta edição usa dados sintéticos no lugar de integrações locais.
8. **Validação:** testes de dados verificam consistência, e testes de interface exercitam os fluxos e a ausência de chamadas externas.

## Limites da evidência

Esta demo comprova os comportamentos da interface sobre cenários controlados. Não comprova compatibilidade com todas as versões dos clientes, ganho de produtividade, precisão de faturamento ou funcionamento da infraestrutura AWS. Essas afirmações precisam de avaliações próprias.
