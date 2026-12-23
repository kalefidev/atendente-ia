# Arquitetura

Projeto de demonstração. Visão geral e decisões no [README](../README.md); aqui ficam os componentes, os fluxos e os dados.

## Componentes

| Peça | Onde roda | Código |
|---|---|---|
| Servidor MCP da loja | Vercel (`/api/mcp`) ou local (stdio / `npm run mcp:http`) | `packages/mcp-loja/` |
| Agente + webhook `POST /mensagens` | Vercel (`/api/mensagens`) ou local (`npm run api`) | `apps/agente/` |
| Painel (conversas, simulador, evals) | Vercel | `apps/painel/` |
| n8n + Evolution API + Postgres do n8n | Docker local (`npm run n8n`) | `n8n/` |
| Banco, busca vetorial e sessões do painel | Neon (Postgres 18 + pgvector) | `db/migrations/` |
| Evals | local ou GitHub Actions (manual) | `evals/` |

Na Vercel, painel, agente e MCP são um único projeto Next.js (`apps/painel`): as rotas `/api/mensagens` e `/api/mcp` importam os pacotes do monorepo. Cada requisição é independente: o agente abre o cliente MCP por HTTP, usa e fecha.

## Uma mensagem do cliente

```mermaid
sequenceDiagram
  participant C as Cliente
  participant N as n8n (workflow 1)
  participant A as Agente /api/mensagens
  participant DB as Postgres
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
3. `confirmar_pedido` só roda se a última fala do cliente for uma confirmação (`clienteConfirmou` em `apps/agente/src/guardrails.ts`) e se o e-mail usado tiver sido escrito por ele; senão a tool devolve "Bloqueado". O servidor MCP recusa id sem assinatura válida (inventado ou adulterado) e, na mesma instância, id já confirmado. O id do rascunho vai para a loja como chave: repetido em outra instância, devolve o mesmo pedido.
4. Com o pedido gravado, o webhook registra em `pedidos_confirmados` e devolve `pedido`; o workflow 2 do n8n manda a confirmação ao cliente.

## Consulta de pedido

```mermaid
sequenceDiagram
  participant C as Cliente
  participant A as Agente
  participant M as MCP
  participant L as API da loja
  C->>A: "status do pedido N"
  A-->>C: pede o e-mail da compra
  C->>A: e-mail
  A->>A: o e-mail está em uma fala do cliente?
  A->>M: status_pedido(N, e-mail) + cabeçalho x-origem (id da conversa)
  M->>L: POST /atendimento/pedidos/consulta (token de serviço)
  alt número e e-mail conferem
    L-->>A: status, total e itens
  else não existe ou não confere
    L-->>A: 404 (mesma resposta nos dois casos)
  else 5 erros em 15 min (pedido, e-mail ou conversa)
    L-->>A: 429, o agente chama um atendente
  end
```

O id da conversa vai no cabeçalho `x-origem`, preenchido pelo servidor; não é argumento de tool, então o modelo não o vê nem o troca. No modo local (`npm run api` e `npm run chat`) não há esse cabeçalho e valem só os limites por pedido e por e-mail.

## Estados da conversa

```mermaid
stateDiagram-v2
  [*] --> bot
  bot --> aguardando_humano: chamar_atendente, resposta "vou chamar um atendente" ou falha do modelo
  aguardando_humano --> humano: atendente assume no painel
  bot --> humano: atendente assume no painel
  humano --> bot: atendente devolve
```

Em `aguardando_humano` e `humano` o agente não responde. O workflow 3 do n8n consulta `GET /conversas/esperando` e avisa a equipe no WhatsApp quando uma conversa espera humano há 10 a 15 minutos.

## Dados (Postgres)

| Tabela | O que guarda |
|---|---|
| `documentos`, `chunks` | políticas da loja: hash do arquivo, trechos e embedding `vector(768)` com índice HNSW; função `match_chunks` |
| `conversas` | canal, HMAC do telefone + 4 últimos dígitos, telefone cifrado (AES-256-GCM), estado |
| `mensagens` | autor (cliente, agente, humano), texto, passos do modelo, nomes das tools (coluna gerada, a única parte dos passos que o painel lê), id externo único por conversa |
| `execucoes_eval` | resumo e casos de cada `npm run evals` |
| `pedidos_confirmados` | pedidos gravados pelo agente (o mesmo pedido não duplica) |
| `usuarios`, `contas`, `sessoes`, `verificacoes`, `limites_login` | login do painel, no formato do Better Auth |
| `demo.conversas`, `demo.mensagens`, `demo.execucoes_eval` | visões do visitante, com e-mail e telefone mascarados |

## Segurança

- Webhook e MCP exigem token Bearer próprio (`WEBHOOK_TOKEN`, `MCP_TOKEN`); chaves só em variável de ambiente.
- A loja é acessada com um token de serviço (`LOJA_API_TOKEN`) que só consulta e cria pedido.
- Dado de pedido exige número e e-mail; o modelo não decide se o cliente está verificado.
- Nenhum acesso de produção usa o dono do banco. Todas as tabelas têm RLS, e cada papel tem só o que precisa:

| Papel do Postgres | Quem usa | O que consegue |
|---|---|---|
| `atendente_agente` | webhook, RAG, evals (`DATABASE_URL`) | ler políticas; gravar conversa e mensagem de cliente ou agente; não lê o telefone cifrado nem o login |
| `atendente_painel` | conexão do painel (`PAINEL_DATABASE_URL`) | tabelas de login; para ler conversas precisa assumir um dos dois papéis abaixo |
| `painel_atendente` | usuário `atendente` | ler conversas; mudar `estado` e `atualizada_em`; inserir mensagem só com autor `humano` |
| `painel_demo` | visitante | `select` nas visões do schema `demo`; nada mais |

- O painel abre uma transação por consulta e assume o papel do usuário logado só dentro dela (`apps/painel/src/lib/papeis.ts`), o que funciona com o pool de conexões do Neon.
- Sessão no banco, cookie assinado e `HttpOnly`, senha com scrypt, 5 tentativas de login por minuto por IP. Criar usuário e mudar papel, só com a URL do dono (`npm run usuario`), e isso derruba as sessões abertas.
- Telefone nunca em texto aberto; a Evolution API não guarda mensagens nem contatos.
- Prompt injection: regras da loja vêm só do RAG com fonte, e gravar e consultar pedido dependem de código, não do modelo (os evals têm uma categoria para isso).
