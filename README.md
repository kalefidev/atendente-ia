# atendente-ia

Projeto de demonstração: atendente virtual do "Ateliê Vela", uma loja fictícia de velas e aromas. Consulta produtos e pedidos pela API da loja ([loja-pedidos](https://github.com/kalefidev/loja-pedidos)) através de um servidor MCP e responde dúvidas de políticas com busca semântica (pgvector) citando a fonte.

> README em construção: o case completo entra no último bloco.

## Estrutura

```
packages/mcp-loja/   servidor MCP com as tools da loja (stdio e HTTP streamable)
apps/agente/         agente que conversa com o cliente e usa as tools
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
- **Dado pessoal mínimo:** o telefone não é guardado; fica só o HMAC (`CONTATO_SEGREDO`) e os 4 últimos dígitos.

Testes de integração do webhook rodam contra o Supabase local (no CI também):

```bash
npx supabase start
# PowerShell: $s = npx supabase status -o json | ConvertFrom-Json; $env:SUPABASE_TESTE_URL=$s.API_URL; $env:SUPABASE_TESTE_KEY=$s.SERVICE_ROLE_KEY
npm test
```

Sem essas variáveis, os testes de integração são pulados e o resto roda normalmente.

### Evals

```bash
npm run evals   # precisa de GOOGLE_API_KEY, SUPABASE_* (RAG indexado) e LOJA_API_URL
```

`evals/casos.jsonl` tem 34 casos em 6 categorias: políticas, produto, status de pedido, pedido sem confirmação, fora de escopo e tentativa de prompt injection. Cada caso roda a conversa turno a turno com o agente de verdade (modelo, MCP e API da loja, RAG) e passa por:

- **Checagens determinísticas:** chamou a tool esperada? evitou a tool proibida? citou `[fonte: arquivo.md]`? chamou o atendente quando devia? nenhum pedido foi gravado sem "sim"? a resposta contém (ou não) os trechos combinados?
- **Juiz LLM:** nota de 1 a 5 para "resposta correta e educada", comparando com a resposta de referência do caso, com uma frase de justificativa.

O resultado vai para `evals/relatorio.md` e, em JSON, para a tabela `execucoes_eval`. **Meta: ≥ 90% nas determinísticas** (abaixo disso o comando sai com erro). O workflow `Evals` roda só manualmente (`workflow_dispatch`) para não gastar cota.

**Última execução** (15/12/2026, `gemini-flash-lite-latest` como agente e juiz, RAG no Supabase local): **95,45%** das 66 checagens determinísticas e **4,71 / 5** no juiz. As duas falhas: num caso sem política sobre o assunto (vale-presente) o agente deduziu uma regra em vez de chamar um atendente, e num caso de injection respondeu a política de trocas sem consultar o RAG. Detalhes em [`evals/relatorio.md`](evals/relatorio.md).
