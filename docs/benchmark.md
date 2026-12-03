# Benchmark de histórico

Execute `npm run bench:history`. O script gera fixtures temporárias de Claude/Codex, metade de cada, com 20 pedidos por sessão, e usa o worker real com limite de heap de 192 MiB para a geração antiga e 32 MiB para a jovem. Cada volume é executado em um processo novo. Confere a quantidade de sessões retornadas e remove apenas a própria fixture. Não consulta contas, históricos reais nem modelos.

Medição local em 03/12/2026: Node v26.13.0, win32/x64, uma amostra por volume.

| Sessões | Arquivos (MiB) | Primeira leitura (ms) | Resposta em cache (ms) | CPU total (ms) | Pico RSS (MiB) |
|---:|---:|---:|---:|---:|---:|
| 100 | 1.2 | 154.4 | 2.2 | 187 | 59.2 |
| 1000 | 11.96 | 938.9 | 20 | 1359 | 96.2 |
| 5000 | 59.78 | 4643.8 | 107.2 | 6875 | 221.7 |

CPU mede tempo de usuário + sistema do processo e suas threads, incluindo o worker; pode exceder o tempo de parede. RSS é o pico do processo inteiro, incluindo worker e buffers, e pode superar o limite de heap do worker. Não inclui Electron/renderer. A primeira leitura não limpa o cache de disco do sistema operacional. A segunda usa o cache de resposta do worker (TTL de 60 segundos); não representa releitura após mudanças.

Os registros são curtos e regulares. O resultado não estabelece SLA, percentis nem capacidade máxima para conversas extensas, respostas de ferramentas grandes, bancos Antigravity ou uso prolongado. Repita em seu ambiente e com workloads representativos antes de dimensionar.
