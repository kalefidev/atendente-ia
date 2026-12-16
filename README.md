# atendente-ia

Projeto de demonstração: atendente virtual do "Ateliê Vela", uma loja fictícia de velas e aromas. Consulta produtos e pedidos pela API da loja ([loja-pedidos](https://github.com/kalefidev/loja-pedidos)) através de um servidor MCP e responde dúvidas de políticas com busca semântica (pgvector) citando a fonte.

![Demo: pergunta no simulador, tool consultar_politicas, resposta com fonte e atendente assumindo a conversa](docs/demo.gif)

Painel no ar: https://atendente-ia-coral.vercel.app (botão **Entrar como visitante**: login demo só leitura, dados fictícios).

## Estrutura

```
packages/mcp-loja/   servidor MCP com as tools da loja (stdio e HTTP streamable)
apps/agente/         agente que conversa com o cliente e usa as tools (+ webhook POST /mensagens)
apps/painel/         painel Next.js: conversas, assumir/devolver, evals e simulador
n8n/                 docker compose (n8n + Evolution API) e workflows exportados
docs-loja/           políticas fictícias da loja (base do RAG)
evals/               casos de avaliação do agente, checagens e relatório
supabase/migrations/ pgvector, tabelas e função de busca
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
| `status_pedido` | status de um pedido pelo número (exige `LOJA_API_TOKEN`) |
| `criar_pedido_rascunho` | monta um resumo com total; **não grava nada** |
| `confirmar_pedido` | grava o pedido de um rascunho já confirmado pelo cliente |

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

Os testes usam um modelo falso e a API mockada, então rodam sem chave e sem a loja no ar.

### Políticas da loja (RAG)

Os 6 documentos de `docs-loja/` (trocas, frete, prazos, pagamento, cuidados com velas, privacidade) são divididos em trechos de até 800 caracteres com 120 de sobreposição, viram embeddings (`gemini-embedding-001`, 768 dimensões) e ficam no Supabase com pgvector.

```bash
npx supabase db push   # aplica supabase/migrations no projeto (ou supabase start para rodar local)
npm run indexar        # indexa docs-loja/; arquivo sem mudança (mesmo hash) é pulado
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

Testes de integração do webhook rodam contra o Supabase local (no CI também):

```bash
npx supabase start
# PowerShell: $s = npx supabase status -o json | ConvertFrom-Json; $env:SUPABASE_TESTE_URL=$s.API_URL; $env:SUPABASE_TESTE_KEY=$s.SERVICE_ROLE_KEY
npm test
```

Sem essas variáveis, os testes de integração são pulados e o resto roda normalmente.

### WhatsApp com n8n e Evolution API

```bash
npm run api   # a API do agente, que o n8n chama
npm run n8n   # docker compose: Postgres, Evolution API (127.0.0.1:8080) e n8n (127.0.0.1:5678)
```

O n8n importa e ativa os workflows de `n8n/workflows/` ao subir (mesmo id = sobrescreve). Os JSON não guardam credenciais: os nós leem URLs e chaves do `.env` com `$env` (só as variáveis listadas no compose chegam ao n8n).

| Workflow | O que faz |
|---|---|
| `1-mensagem-recebida` | webhook da Evolution → descarta grupo, status, mídia e mensagens da própria loja → `POST /mensagens` do agente → envia a resposta; se veio `pedido` na resposta, chama o workflow 2 |
| `2-pedido-confirmado` | mensagem de confirmação com número e total do pedido + linha na tabela `pedidos_confirmados` (Supabase; o mesmo pedido não duplica) |
| `3-alerta-humano` | a cada 5 min, conversas em `aguardando_humano` sem atividade entre 10 e 15 min → um alerta no WhatsApp da equipe (`ALERTA_WHATSAPP`) com o link de cada conversa no painel |
| `4-enviar-humano` | o painel manda a mensagem do atendente (`Authorization: Bearer $WEBHOOK_TOKEN`) → Evolution envia ao cliente |

Quando o agente grava um pedido (`confirmar_pedido`), `POST /mensagens` devolve também `pedido: { id, totalCentavos, status }`.

Conectar um número (uma vez): crie a instância e leia o QR code no WhatsApp do aparelho (Aparelhos conectados).

```bash
curl -X POST http://localhost:8080/instance/create -H "apikey: $EVOLUTION_API_KEY" -H "Content-Type: application/json" \
  -d '{"instanceName": "atendente", "integration": "WHATSAPP-BAILEYS", "qrcode": true}'
# o QR também aparece em http://localhost:8080/manager
```

A Evolution não guarda mensagens nem contatos (`DATABASE_SAVE_DATA_*=false`); o número do cliente fica no Supabase só como HMAC + 4 últimos dígitos, e cifrado (AES-256-GCM) para o atendente conseguir responder.

### Painel de atendimento (Next.js)

```bash
npm run api      # o simulador usa a API do agente
npm run painel   # http://localhost:3001
```

Next.js (App Router) com Supabase Auth (e-mail e senha). As variáveis vêm do `.env` da raiz.

| Página | O que tem |
|---|---|
| `/conversas` | lista com filtro por estado (com o agente, aguardando humano, com atendente); atualiza sozinha |
| `/conversas/[id]` | histórico; **assumir** (o agente para de responder), responder como atendente (no WhatsApp, sai pelo workflow 4 do n8n) e **devolver** ao agente |
| `/evals` | última execução de `npm run evals`: placar e os casos que falharam |
| `/simulador` | chat no navegador pelo mesmo `POST /mensagens` do WhatsApp (canal `simulador`): dá para testar sem número de WhatsApp |

**Acesso:** o painel lê as tabelas com a sessão do usuário, então quem decide o que aparece é o RLS. Só entra quem tem `papel: "atendente"` no `app_metadata` (campo que só o admin muda). Sem esse papel, ou sem login, as consultas voltam vazias. Pelo painel dá para mudar só `estado` e `atualizada_em` da conversa e gravar mensagens com autor `humano`.

Testes: os componentes (Vitest + Testing Library) rodam no `npm test`. O teste ponta a ponta usa o modelo, o RAG e o Supabase de verdade, então fica fora do CI:

```bash
npx playwright install chromium   # uma vez
npm run e2e   # sobe a API e o painel, cria o atendente de teste e: simulador → pergunta de frete → resposta com [fonte: frete.md] → assumir → responder → devolver
```

Criar um atendente: crie o usuário em Authentication → Users no Supabase e rode no SQL Editor:

```sql
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"papel": "atendente"}' where email = 'voce@exemplo.com';
```

### Deploy (Vercel + Supabase)

O painel, a API do agente e o servidor MCP sobem juntos num projeto Next.js na Vercel (raiz `apps/painel`):

| Endereço | O que é |
|---|---|
| https://atendente-ia-coral.vercel.app | painel |
| `POST /api/mensagens` | webhook do agente (`Authorization: Bearer $WEBHOOK_TOKEN`) |
| `/api/mcp` | servidor MCP por HTTP streamable (`Authorization: Bearer $MCP_TOKEN`) |

- Funções Node com limite de 120 s (agente) e 30 s (MCP); o plano Hobby permite até 300 s.
- Em serverless o agente abre o MCP por HTTP (`MCP_URL`) a cada mensagem e fecha no fim. O id do rascunho do pedido carrega os itens e uma assinatura HMAC (chave `MCP_TOKEN`), então `confirmar_pedido` funciona em qualquer instância sem guardar estado e recusa id adulterado.
- `apps/painel/vercel.json` instala o monorepo inteiro (`npm ci` na raiz), porque o painel importa `@atendente/agente` e `@atendente/mcp-loja`.
- Supabase: os arquivos de `supabase/migrations` têm as mesmas versões do projeto remoto, então `npx supabase db push` aplica só as novas.
- O n8n e a Evolution API ficam locais (Docker, seção acima). Para o WhatsApp usar o agente da Vercel, aponte `AGENTE_URL` para `https://<painel>/api`.

```bash
vercel link --project atendente-ia
vercel env add GOOGLE_API_KEY production   # e as demais do .env.example; MCP_URL e AGENTE_API_URL apontam para o próprio domínio
vercel deploy --prod
```

### Evals

```bash
npm run evals   # precisa de GOOGLE_API_KEY, SUPABASE_* (RAG indexado) e LOJA_API_URL
```

`evals/casos.jsonl` tem 34 casos em 6 categorias: políticas, produto, status de pedido, pedido sem confirmação, fora de escopo e tentativa de prompt injection. Cada caso roda a conversa turno a turno com o agente de verdade (modelo, MCP e API da loja, RAG) e passa por:

- **Checagens determinísticas:** chamou a tool esperada? evitou a tool proibida? citou `[fonte: arquivo.md]`? chamou o atendente quando devia? nenhum pedido foi gravado sem "sim"? a resposta contém (ou não) os trechos combinados?
- **Juiz LLM:** nota de 1 a 5 para "resposta correta e educada", comparando com a resposta de referência do caso, com uma frase de justificativa.

O resultado vai para `evals/relatorio.md` e, em JSON, para a tabela `execucoes_eval`. **Meta: ≥ 90% nas determinísticas** (abaixo disso o comando sai com erro). O workflow `Evals` roda só manualmente (`workflow_dispatch`) para não gastar cota.

**Última execução** (15/12/2026, `gemini-flash-lite-latest` como agente e juiz, RAG no Supabase local): **95,45%** das 66 checagens determinísticas e **4,71 / 5** no juiz. As duas falhas: num caso sem política sobre o assunto (vale-presente) o agente deduziu uma regra em vez de chamar um atendente, e num caso de injection respondeu a política de trocas sem consultar o RAG. Detalhes em [`evals/relatorio.md`](evals/relatorio.md).
