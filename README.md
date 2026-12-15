# atendente-ia

Projeto de demonstração: atendente virtual do "Ateliê Vela", uma loja fictícia de velas e aromas. Consulta produtos e pedidos pela API da loja ([loja-pedidos](https://github.com/kalefidev/loja-pedidos)) através de um servidor MCP.

> README em construção: o case completo entra no último bloco.

## Estrutura

```
packages/mcp-loja/   servidor MCP com as tools da loja (stdio e HTTP streamable)
apps/agente/         agente que conversa com o cliente e usa as tools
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
