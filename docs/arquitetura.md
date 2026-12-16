# Arquitetura

Projeto de demonstração. Visão geral e decisões no [README](../README.md); aqui ficam os componentes, os fluxos e os dados.

## Componentes

| Peça | Onde roda | Código |
|---|---|---|
| Servidor MCP da loja | Vercel (`/api/mcp`) ou local (stdio / `npm run mcp:http`) | `packages/mcp-loja/` |
| Agente + webhook `POST /mensagens` | Vercel (`/api/mensagens`) ou local (`npm run api`) | `apps/agente/` |
| Painel (conversas, simulador, evals) | Vercel | `apps/painel/` |
| n8n + Evolution API + Postgres do n8n | Docker local (`npm run n8n`) | `n8n/` |
| Banco, busca vetorial e login | Supabase | `supabase/migrations/` |
| Evals | local ou GitHub Actions (manual) | `evals/` |

Na Vercel, painel, agente e MCP são um único projeto Next.js (`apps/painel`): as rotas `/api/mensagens` e `/api/mcp` importam os pacotes do monorepo. Cada requisição é independente: o agente abre o cliente MCP por HTTP, usa e fecha.

## Uma mensagem do cliente

```mermaid
sequenceDiagram
  participant C as Cliente
  participant N as n8n (workflow 1)
  participant A as Agente /api/mensagens
  participant DB as Supabase
  participant M as MCP /api/mcp
  participant L as API da loja
  C->>N: mensagem no WhatsApp (via Evolution)
  N->>A: POST {id, canal, contato, texto} + Bearer
  A->>DB: abre a conversa (HMAC do telefone) e grava a fala (id único = idempotência)
  alt conversa com humano ou aguardando
    A-->>N: resposta null (o agente fica quieto)
  else conversa com o agente
    A->>DB: últimas 20 mensagens (com as tools dos turnos anteriores)
    loop até 6 passos
      A->>M: tools/call (ex.: buscar_produtos)
      M->>L: GET /produtos?busca=...
      A->>DB: consultar_politicas (match_chunks, similaridade ≥ 0,62)
    end
    A->>DB: grava a resposta e os passos; chamar_atendente → aguardando_humano
    A-->>N: {conversaId, estado, resposta, pedido}
    N->>C: envia a resposta
  end
```

O painel usa o mesmo webhook no simulador (canal `simulador`), então o caminho testado no navegador é o mesmo do WhatsApp.

## Pedido em 2 fases

1. `criar_pedido_rascunho` consulta preço e estoque de cada item na loja e devolve o resumo com total. Nada é gravado. O id do rascunho carrega os itens e uma assinatura HMAC (`MCP_TOKEN`), então vale em qualquer instância serverless.
2. O agente mostra o resumo e pede um "sim".
3. `confirmar_pedido` só roda se a última fala do cliente for uma confirmação (`clienteConfirmou` em `apps/agente/src/guardrails.ts`); antes disso a tool devolve "Bloqueado". O servidor MCP recusa id sem assinatura válida (inventado ou adulterado) e, na mesma instância, id já confirmado.
4. Com o pedido gravado, o webhook devolve `pedido` e o workflow 2 do n8n manda a confirmação ao cliente e registra em `pedidos_confirmados`.

## Estados da conversa

```mermaid
stateDiagram-v2
  [*] --> bot
  bot --> aguardando_humano: chamar_atendente, resposta "vou chamar um atendente" ou falha do modelo
  aguardando_humano --> humano: atendente assume no painel
  bot --> humano: atendente assume no painel
  humano --> bot: atendente devolve
```

Em `aguardando_humano` e `humano` o agente não responde. O workflow 3 do n8n avisa a equipe no WhatsApp quando uma conversa espera humano há 10 a 15 minutos.

## Dados (Supabase)

| Tabela | O que guarda |
|---|---|
| `documentos`, `chunks` | políticas da loja: hash do arquivo, trechos e embedding `vector(768)` com índice HNSW; função `match_chunks` |
| `conversas` | canal, HMAC do telefone + 4 últimos dígitos, telefone cifrado (AES-256-GCM), estado |
| `mensagens` | autor (cliente, agente, humano), texto, passos do modelo (tools), id externo único por conversa |
| `execucoes_eval` | resumo e casos de cada `npm run evals` |
| `pedidos_confirmados` | pedidos gravados pelo agente (o mesmo pedido não duplica) |

## Segurança

- Webhook e MCP exigem token Bearer próprio (`WEBHOOK_TOKEN`, `MCP_TOKEN`); chaves só em variável de ambiente.
- O backend usa a service role do Supabase; o painel nunca: lê com a sessão do usuário e o RLS filtra por `app_metadata.papel` (`atendente` altera estado e grava mensagem de humano; `demo` só lê; sem papel, nada aparece).
- O painel só consegue alterar as colunas `estado` e `atualizada_em` da conversa (grant por coluna).
- Telefone nunca em texto aberto; a Evolution API não guarda mensagens nem contatos.
- Prompt injection: regras da loja vêm só do RAG com fonte, e gravar pedido depende de código, não do modelo (os evals têm uma categoria para isso).
