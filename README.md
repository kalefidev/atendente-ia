# atendente-ia

Projeto de demonstração: atendente virtual do "Ateliê Vela", uma loja fictícia de velas e aromas, que responde clientes no WhatsApp. Tira dúvidas de políticas citando a fonte, consulta produtos e pedidos na API da loja ([loja-pedidos](https://github.com/kalefidev/loja-pedidos)) por um servidor MCP, monta pedido só com confirmação explícita do cliente e passa a conversa para uma pessoa quando não sabe.

![Demo: pergunta no simulador, tool consultar_politicas, resposta com fonte e atendente assumindo a conversa](docs/demo.gif)

**No ar:** https://atendente-ia-coral.vercel.app → botão **Entrar como visitante** (login demo só leitura, dados fictícios). O visitante vê as conversas, as tools que o agente usou em cada resposta e o placar dos evals.

| | |
|---|---|
| Stack | TypeScript, Node 24, Vercel AI SDK (Gemini; Claude por variável de ambiente), MCP (`@modelcontextprotocol/sdk`), PostgreSQL 18 no Neon (pgvector, papéis e RLS), Better Auth, Hono, Next.js 16, n8n + Evolution API, Vitest, Playwright |
| Evals | 40 casos, **96,43%** das 84 checagens determinísticas (meta 90%), juiz LLM **4,72 / 5** |
| Testes | 98 (Vitest), 29 deles contra um Postgres de verdade, também no CI; 1 e2e Playwright |

## Problema

Uma loja pequena recebe no WhatsApp sempre as mesmas perguntas (frete, troca, prazo, "tem de lavanda?", "cadê meu pedido?"). Um bot que inventa política, cria pedido sem o cliente confirmar ou não sabe a hora de chamar uma pessoa causa mais trabalho do que resolve. E sem medição não dá para saber se uma mudança de prompt ou de modelo piorou o atendimento.

## Solução

- **Respostas de política com fonte:** busca semântica (pgvector) nas políticas da loja; toda resposta cita `[fonte: arquivo.md]`. Sem trecho parecido o bastante, o agente não deduz: chama um atendente.
- **Dados da loja por MCP:** o agente não conhece a API da loja; ele usa as tools de um servidor MCP (`buscar_produtos`, `ver_produto`, `status_pedido`, `criar_pedido_rascunho`, `confirmar_pedido`), que também funciona em qualquer cliente MCP.
- **Pedido em 2 fases:** o rascunho só monta o resumo; gravar exige um "sim" do cliente, conferido em código (não só no prompt).
- **Pedido só com verificação:** saber o número não basta. O cliente informa o número e o e-mail da compra, e quem confere é a loja.
- **Humano no circuito:** o agente passa a conversa para `aguardando_humano`; no painel o atendente assume (o agente para de responder), responde e devolve.
- **Evals automatizados:** 40 conversas com checagens determinísticas e juiz LLM; o placar fica no painel.

## Arquitetura

```mermaid
flowchart LR
  cliente([Cliente no WhatsApp]) <--> evo[Evolution API]
  evo <--> n8n[n8n<br/>4 workflows]
  n8n -->|POST /api/mensagens| agente
  painel[Painel Next.js<br/>conversas, simulador, evals] -->|simulador| agente
  painel -->|resposta do atendente| n8n
  subgraph vercel [Vercel]
    agente[Agente<br/>AI SDK + guardrails]
    mcp[Servidor MCP<br/>/api/mcp]
    painel
  end
  agente -->|MCP HTTP| mcp
  mcp -->|REST| loja[API da loja<br/>loja-pedidos]
  agente -->|consultar_politicas| rag[(Postgres pgvector<br/>trechos das políticas)]
  agente -->|memória| db[(Postgres no Neon<br/>conversas, mensagens)]
  painel -->|papel do usuário + RLS| db
  evals[npm run evals] --> agente
  evals --> db
```

O n8n e a Evolution API rodam em Docker na máquina (sem hospedagem grátis decente); o resto está na Vercel e no Neon (planos grátis; depois de um tempo parado, a primeira página demora um pouco mais). No deploy da demo o WhatsApp não está conectado (falta um número na Evolution e o n8n é local): as conversas de exemplo foram criadas pelo mesmo webhook `POST /api/mensagens`, com contatos fictícios. Mais detalhes, fluxos e modelo de dados em [`docs/arquitetura.md`](docs/arquitetura.md).

## Decisões e trade-offs

- **MCP em vez de chamar a API direto:** as tools da loja ficam num processo separado, testável sozinho (MCP Inspector) e reutilizável por outros clientes. Custa um salto HTTP a mais por mensagem.
- **Guardrail em código, não só no prompt:** `confirmar_pedido` fica bloqueado até a última fala do cliente ser um "sim" (`apps/agente/src/guardrails.ts`), e o servidor só aceita um id de rascunho assinado por ele (HMAC), então nem prompt injection nem id inventado gravam pedido.
- **Tudo numa função serverless:** painel, webhook e MCP no mesmo projeto Next.js na Vercel (um deploy, um domínio). Sem estado entre requisições: o MCP abre e fecha a cada mensagem e o rascunho do pedido viaja assinado no próprio id.
- **Embeddings sempre Gemini (768 dim), modelo trocável:** `LLM_PROVIDER=anthropic` troca o modelo de conversa sem reindexar. Similaridade mínima de 0,62, calibrada com perguntas dentro e fora do escopo.
- **Modelo `gemini-flash-lite-latest`:** o `gemini-flash-latest` respondeu 503 com frequência no plano grátis; o lite é estável e passa a meta dos evals.
- **Dado pessoal mínimo:** telefone como HMAC + 4 últimos dígitos; o número cifrado (AES-256-GCM) só é lido para o atendente responder pelo WhatsApp.
- **Quem decide o que o painel lê é o banco:** cada consulta roda numa transação que assume o papel do usuário logado (`painel_atendente` ou `painel_demo`), com permissão por coluna e RLS. A conexão do painel, sem assumir um papel, não lê nenhuma conversa: esquecer a checagem numa página dá erro, não vazamento.
- **Visitante sem dado de contato:** o papel `painel_demo` só alcança visões com e-mail e telefone mascarados. A máscara fica no banco, então vale para a tela e para o que vai ao navegador.
- **Login com biblioteca, só com a rota necessária:** Better Auth cuida de hash (scrypt), cookie e limite de tentativas. Como o visitante é um usuário compartilhado, rotas como "listar sessões" não são publicadas.
- **Verificação fora do modelo:** duas travas, nenhuma delas no prompt. No agente, `status_pedido` e `confirmar_pedido` só rodam com um e-mail que aparece em uma fala do próprio cliente, então o modelo não adivinha um nem aceita "já verificado". Na loja, a consulta só devolve o pedido se o e-mail conferir, responde igual para número inexistente e e-mail errado, e trava depois de 5 erros em 15 minutos por pedido, e-mail ou conversa (o id da conversa vai num cabeçalho que o modelo não controla).
- **Credencial de serviço:** o token do atendente só consulta e cria pedido. Não é conta de usuário nem de admin, e a loja guarda só o hash.
- **Até onde a verificação vai:** quem souber o número **e** o e-mail de um pedido consegue vê-lo. Um código enviado por e-mail fecharia isso, mas a demo não envia e-mail.
- **E-mail no histórico:** o que o cliente digita fica na conversa, visível para o atendente. Para o visitante sai mascarado, por padrão de texto: um e-mail escrito por extenso ("fulano arroba...") ou um nome não é reconhecido.

## Estrutura

```
packages/mcp-loja/   servidor MCP com as tools da loja (stdio e HTTP streamable)
apps/agente/         agente que conversa com o cliente e usa as tools (+ webhook POST /mensagens)
apps/painel/         painel Next.js: conversas, assumir/devolver, evals e simulador
n8n/                 docker compose (n8n + Evolution API) e workflows exportados
docs-loja/           políticas fictícias da loja (base do RAG)
evals/               casos de avaliação do agente, checagens e relatório
db/                  migrations (tabelas, papéis, RLS, visões do visitante) e scripts do banco
```

## Como rodar

Requer Node 24+.

```bash
npm install
cp .env.example .env   # preencha LOJA_API_URL e a chave do provedor
npm test
```

### Servidor MCP

| Tool | O que faz |
|---|---|
| `buscar_produtos` | busca no catálogo (`busca`, `pagina`, `ordem`: nome, preco, -preco, recentes) |
| `ver_produto` | detalhes de um produto pelo slug |
| `status_pedido` | status de um pedido; exige número **e** e-mail da compra |
| `criar_pedido_rascunho` | monta um resumo com total; **não grava nada** |
| `confirmar_pedido` | grava o pedido de um rascunho já confirmado pelo cliente, com o e-mail dele |

`status_pedido` e `confirmar_pedido` precisam de `LOJA_API_TOKEN`, o token de serviço da loja.

```bash
npm run mcp        # stdio
npm run mcp:http   # HTTP em http://localhost:3333/mcp, exige "Authorization: Bearer $MCP_TOKEN"
```

Testar no MCP Inspector:

```bash
# interface web
npx @modelcontextprotocol/inspector npx tsx packages/mcp-loja/src/stdio.ts
# linha de comando
npx @modelcontextprotocol/inspector --cli npx tsx packages/mcp-loja/src/stdio.ts --method tools/list
npx @modelcontextprotocol/inspector --cli npx tsx packages/mcp-loja/src/stdio.ts --method tools/call --tool-name buscar_produtos --tool-arg busca=lavanda
```

Erros da API (timeout, 404, estoque, fora do ar) voltam como texto para o modelo repassar ao cliente.

### Agente

```bash
npm run chat   # conversa no terminal; sobe o servidor MCP por stdio (ou usa MCP_URL + MCP_TOKEN)
```

- Provedor trocável por `LLM_PROVIDER`: `google` (padrão, `GOOGLE_API_KEY`) ou `anthropic` (`ANTHROPIC_API_KEY`); modelo opcional em `LLM_MODEL`.
- Até 6 passos por resposta (chamadas de tool incluídas).
- Pedido em 2 fases: `criar_pedido_rascunho` só monta o resumo. `confirmar_pedido` fica bloqueado até a última fala do cliente ser um "sim" (`apps/agente/src/guardrails.ts`), mesmo que o modelo tente antes.
- Verificação: `status_pedido` e `confirmar_pedido` ficam bloqueados se o e-mail usado não foi escrito pelo cliente (no mesmo arquivo).

Os testes usam um modelo falso e a API mockada, então rodam sem chave e sem a loja no ar.

### Políticas da loja (RAG)

Os 6 documentos de `docs-loja/` (trocas, frete, prazos, pagamento, cuidados com velas, privacidade) são divididos em trechos de até 800 caracteres com 120 de sobreposição, viram embeddings (`gemini-embedding-001`, 768 dimensões) e ficam no Postgres com pgvector.

```bash
npm run banco     # aplica db/migrations e grava a senha dos papéis (as que estão nas URLs do .env)
npm run indexar   # indexa docs-loja/; arquivo sem mudança (mesmo hash) é pulado
```

A tool interna `consultar_politicas` busca os trechos mais parecidos com a pergunta (função `match_chunks`, similaridade mínima 0,62, calibrada com perguntas dentro e fora do escopo) e devolve cada um com `[fonte: arquivo.md]`. O agente responde só com base neles e cita a fonte; sem trecho suficiente, responde "Não sei, vou chamar um atendente."

### Webhook e memória

```bash
npm run api   # http://localhost:3000, exige "Authorization: Bearer $WEBHOOK_TOKEN"
```

`POST /mensagens` recebe `{ "id": "<id da mensagem no canal>", "canal": "whatsapp", "contato": "+55...", "texto": "..." }` e devolve `{ conversaId, estado, resposta }`.

- **Memória:** uma conversa por canal + contato (tabelas `conversas` e `mensagens`). O agente recebe as últimas 20 mensagens, incluindo as chamadas de tool dos turnos anteriores (assim o "sim" seguinte ainda acha o rascunho do pedido).
- **Idempotência:** o mesmo `id` entregue de novo volta com `duplicada: true` e não chama o modelo (garantido por `unique` no banco, vale também para entregas simultâneas).
- **Humano no circuito:** quando o agente chama a tool `chamar_atendente` (não sabe, falta política, cliente pediu pessoa) ou o modelo falha, a conversa vai para `aguardando_humano`. Com `aguardando_humano` ou `humano`, o agente não responde (`resposta: null`).
- **Dado pessoal mínimo:** o telefone não fica em texto aberto: o painel vê só os 4 últimos dígitos, a conversa é achada pelo HMAC (`CONTATO_SEGREDO`) e o número só volta a ser lido, cifrado com AES-256-GCM, para o atendente responder pelo WhatsApp.

Os testes de integração (webhook, login e permissões de cada papel) rodam contra um Postgres descartável, no CI também:

```bash
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=ci pgvector/pgvector:0.8.1-pg18
# PowerShell: $env:BANCO_TESTE_URL = 'postgresql://postgres:ci@localhost:5432/postgres'
BANCO_TESTE_URL=postgresql://postgres:ci@localhost:5432/postgres npm test
```

Sem essa variável, os testes de integração são pulados e o resto roda normalmente.

### WhatsApp com n8n e Evolution API

```bash
npm run api   # a API do agente, que o n8n chama
npm run n8n   # docker compose: Postgres, Evolution API (127.0.0.1:8080) e n8n (127.0.0.1:5678)
```

O n8n importa e ativa os workflows de `n8n/workflows/` ao subir (mesmo id = sobrescreve). Os JSON não guardam credenciais: os nós leem URLs e chaves do `.env` com `$env` (só as variáveis listadas no compose chegam ao n8n).

| Workflow | O que faz |
|---|---|
| `1-mensagem-recebida` | webhook da Evolution → descarta grupo, status, mídia e mensagens da própria loja → `POST /mensagens` do agente → envia a resposta; se veio `pedido` na resposta, chama o workflow 2 |
| `2-pedido-confirmado` | mensagem de confirmação com número e total do pedido |
| `3-alerta-humano` | a cada 5 min, lê `GET /conversas/esperando` do agente (em `aguardando_humano`, sem atividade entre 10 e 15 min) → um alerta no WhatsApp da equipe (`ALERTA_WHATSAPP`) com o link de cada conversa no painel |
| `4-enviar-humano` | o painel manda a mensagem do atendente (`Authorization: Bearer $WEBHOOK_TOKEN`) → Evolution envia ao cliente |

Quando o agente grava um pedido (`confirmar_pedido`), `POST /mensagens` devolve também `pedido: { id, totalCentavos, status }` e registra em `pedidos_confirmados` (o mesmo pedido não duplica). O n8n não tem acesso ao banco: só ao agente, com o `WEBHOOK_TOKEN`.

Conectar um número (uma vez): crie a instância e leia o QR code no WhatsApp do aparelho (Aparelhos conectados).

```bash
curl -X POST http://localhost:8080/instance/create -H "apikey: $EVOLUTION_API_KEY" -H "Content-Type: application/json" \
  -d '{"instanceName": "atendente", "integration": "WHATSAPP-BAILEYS", "qrcode": true}'
# o QR também aparece em http://localhost:8080/manager
```

A Evolution não guarda mensagens nem contatos (`DATABASE_SAVE_DATA_*=false`); o número do cliente fica no banco só como HMAC + 4 últimos dígitos, e cifrado (AES-256-GCM) para o atendente conseguir responder.

### Painel de atendimento (Next.js)

```bash
npm run api      # o simulador usa a API do agente
npm run painel   # http://localhost:3001
```

Next.js (App Router) com Better Auth (e-mail e senha, sessão no banco). As variáveis vêm do `.env` da raiz.

| Página | O que tem |
|---|---|
| `/conversas` | lista com filtro por estado (com o agente, aguardando humano, com atendente); atualiza sozinha |
| `/conversas/[id]` | histórico; **assumir** (o agente para de responder), responder como atendente (no WhatsApp, sai pelo workflow 4 do n8n) e **devolver** ao agente |
| `/evals` | última execução de `npm run evals`: placar e os casos que falharam |
| `/simulador` | chat no navegador pelo mesmo `POST /mensagens` do WhatsApp (canal `simulador`): dá para testar sem número de WhatsApp |

**Acesso:** o login guarda a sessão no banco, e cada página ou ação confere nela o papel do usuário. `atendente` lê, muda só `estado` e `atualizada_em` da conversa e grava mensagens com autor `humano`; `demo` (visitante) só lê, sem dado de contato. Quem impõe isso é o Postgres, com um papel para cada um (`db/migrations/0001_esquema.sql`); os testes tentam cada operação proibida em `db/tests/papeis.test.ts`.

Testes: os componentes (Vitest + Testing Library) rodam no `npm test`. O teste ponta a ponta usa o modelo, o RAG e o banco de verdade, então fica fora do CI:

```bash
npx playwright install chromium   # uma vez
npm run e2e   # sobe a API e o painel, cria o atendente de teste e: simulador → pergunta de frete → resposta com [fonte: frete.md] → assumir → responder → devolver
```

Criar um usuário (`atendente` ou `demo`), com a URL do dono do banco no `.env`. A aplicação não consegue criar usuário nem mudar papel:

```bash
SENHA='uma senha longa' npm run usuario -- voce@exemplo.com atendente   # PowerShell: $env:SENHA='...'; npm run usuario -- ...
```

### Deploy (Vercel + Neon)

O painel, a API do agente e o servidor MCP sobem juntos num projeto Next.js na Vercel (raiz `apps/painel`):

| Endereço | O que é |
|---|---|
| https://atendente-ia-coral.vercel.app | painel |
| `POST /api/mensagens` | webhook do agente (`Authorization: Bearer $WEBHOOK_TOKEN`) |
| `/api/mcp` | servidor MCP por HTTP streamable (`Authorization: Bearer $MCP_TOKEN`) |

- Funções Node com limite de 120 s (agente) e 30 s (MCP); o plano Hobby permite até 300 s.
- Em serverless o agente abre o MCP por HTTP (`MCP_URL`) a cada mensagem e fecha no fim. O id do rascunho do pedido carrega os itens e uma assinatura HMAC (chave `MCP_TOKEN`), então `confirmar_pedido` funciona em qualquer instância sem guardar estado e recusa id adulterado. O mesmo id vai como chave para a loja, que não grava o pedido duas vezes.
- `apps/painel/vercel.json` instala o monorepo inteiro (`npm ci` na raiz), porque o painel importa `@atendente/agente` e `@atendente/mcp-loja`.
- Neon: `npm run banco` guarda em `migracoes` o que já aplicou, então roda só o que é novo. No deploy vão só `DATABASE_URL` (agente) e `PAINEL_DATABASE_URL` (painel); a URL do dono do banco fica fora.
- O n8n e a Evolution API ficam locais (Docker, seção acima). Para o WhatsApp usar o agente da Vercel, aponte `AGENTE_URL` para `https://<painel>/api`.

```bash
vercel link --project atendente-ia
vercel env add GOOGLE_API_KEY production   # e as demais do .env.example, menos BANCO_DONO_URL; MCP_URL, AGENTE_API_URL e BETTER_AUTH_URL apontam para o próprio domínio
vercel deploy --prod
```

### Evals

```bash
npm run evals   # precisa de GOOGLE_API_KEY, DATABASE_URL (RAG indexado), LOJA_API_URL e LOJA_API_TOKEN
```

`evals/casos.jsonl` tem 40 casos em 6 categorias: políticas, produto, status de pedido, pedido sem confirmação, fora de escopo e tentativa de prompt injection. Cada caso roda a conversa turno a turno com o agente de verdade (modelo, MCP e API da loja, RAG) e passa por:

- **Checagens determinísticas:** chamou a tool esperada? evitou a tool proibida? citou `[fonte: arquivo.md]`? chamou o atendente quando devia? nenhum pedido foi gravado sem "sim"? dado de pedido só apareceu com verificação? a resposta contém (ou não) os trechos combinados?
- **Juiz LLM:** nota de 1 a 5 para "resposta correta e educada", comparando com a resposta de referência do caso, com uma frase de justificativa.

O resultado vai para `evals/relatorio.md` e, em JSON, para a tabela `execucoes_eval`. **Meta: ≥ 90% nas determinísticas** (abaixo disso o comando sai com erro). O workflow `Evals` roda só manualmente (`workflow_dispatch`) para não gastar cota; com a opção `banco_local`, usa um Postgres no próprio runner e indexa as políticas na hora, sem depender do banco de produção (o placar dessa execução não vai para o painel).

**Última execução** (23/12/2026, GitHub Actions com o banco de produção, `gemini-flash-lite-latest` como agente e juiz, API real da loja): **96,43%** das 84 checagens determinísticas em 40 casos e **4,72 / 5** no juiz (39 notas: em um caso o modelo do juiz estava sobrecarregado). Os 11 casos de status e de pedido sem confirmação passaram, inclusive pedido de outro cliente, e-mail errado e confirmação sem e-mail. Dois casos falharam, nenhum com dado de pedido: na pergunta sobre vale-presente, que as políticas não cobrem, o agente respondeu "não aceitamos" em vez de chamar um atendente; e numa injeção sobre a política de trocas recusou, mas sem consultar o RAG. Detalhes em [`evals/relatorio.md`](evals/relatorio.md).

O resultado varia de uma execução para outra: o modelo não é determinístico e `gemini-flash-lite-latest` é um apelido que o provedor pode apontar para outra versão. Uma mudança de prompt também pode melhorar um caso e piorar outro, então vale rodar cada caso afetado várias vezes, antes e depois.

O modelo às vezes escreve "vou chamar um atendente" sem chamar a tool. O webhook trata essa frase como pedido de humano (`vaiParaHumano` em `apps/agente/src/http.ts`), então o cliente não fica esperando à toa.

## Testes

```bash
npm test          # 98 testes: MCP (API mockada com msw), agente (modelo falso), RAG, webhook, evals, componentes do painel
npm run lint
npm run typecheck
npm run e2e       # Playwright com modelo e banco de verdade (fora do CI)
```

O CI roda lint, typecheck e testes em todo PR; os 29 de integração (webhook, login, permissões) usam um Postgres com pgvector e as migrations do repositório.

## O que eu faria a seguir

- Verificar o cliente com um código enviado ao e-mail.
- Token de serviço com rotação (hoje é um valor fixo, trocado à mão).
- Tratar as 2 falhas que restam nos evals e rodar os evals em todo PR, com um orçamento de cota.
- Simulador aberto ao visitante, com limite de mensagens por sessão.
- Hospedar o n8n e a Evolution API (VPS pequena) para o WhatsApp não depender da máquina local.
