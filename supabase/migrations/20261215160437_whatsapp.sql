-- Pedidos confirmados no WhatsApp, registrados pelo n8n (workflow 2-pedido-confirmado): o "CRM" mínimo da loja.
create table public.pedidos_confirmados (
  id bigint generated always as identity primary key,
  pedido_id int not null unique, -- id do pedido na API da loja (repetir a mesma confirmação não duplica)
  conversa_id uuid references public.conversas (id) on delete set null,
  total_centavos int not null,
  contato_final text not null, -- só os 4 últimos dígitos, como em conversas
  criado_em timestamptz not null default now()
);

create index pedidos_confirmados_conversa_id_idx on public.pedidos_confirmados (conversa_id);

alter table public.pedidos_confirmados enable row level security;

-- Para o atendente responder pelo WhatsApp, o número precisa voltar a existir em algum lugar:
-- fica cifrado (AES-256-GCM, chave derivada de CONTATO_SEGREDO, que só os servidores têm).
alter table public.conversas add column contato_cifrado text;
