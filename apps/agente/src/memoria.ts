import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { ModelMessage } from 'ai';
import type { Banco } from './banco.ts';

export type Estado = 'bot' | 'aguardando_humano' | 'humano';
export type Autor = 'cliente' | 'agente' | 'humano';
export type Conversa = { id: string; estado: Estado };
type Linha = { autor: Autor; texto: string; passos: ModelMessage[] | null };

/** Dado pessoal mínimo: HMAC do contato (não dá para reverter sem o segredo) + 4 últimos dígitos. */
export function anonimizarContato(canal: string, contato: string, segredo: string) {
  const digitos = contato.replace(/\D/g, '') || contato.trim();
  return {
    contato_hash: createHmac('sha256', segredo).update(`${canal}:${digitos}`).digest('hex'),
    contato_final: digitos.slice(-4),
  };
}

const chaveCifra = (segredo: string) => createHash('sha256').update(`contato:${segredo}`).digest();

/** O número só é lido de volta para o atendente responder no WhatsApp; no banco fica cifrado (AES-256-GCM). */
export function cifrarContato(contato: string, segredo: string) {
  const iv = randomBytes(12);
  const cifra = createCipheriv('aes-256-gcm', chaveCifra(segredo), iv);
  const dados = Buffer.concat([cifra.update(contato, 'utf8'), cifra.final()]);
  return Buffer.concat([iv, cifra.getAuthTag(), dados]).toString('base64');
}

/** Linhas do banco → mensagens do modelo. Resposta do agente volta com os passos (tools) quando houver. */
export function paraMensagens(linhas: Linha[]): ModelMessage[] {
  return linhas.flatMap((l): ModelMessage[] => {
    if (l.autor === 'cliente') return [{ role: 'user', content: l.texto }];
    if (l.passos?.length) return l.passos;
    return [{ role: 'assistant', content: l.texto }];
  });
}

export function criarMemoria(banco: Banco, segredo: string) {
  return {
    async abrirConversa(canal: string, contato: string): Promise<Conversa> {
      const { contato_hash, contato_final } = anonimizarContato(canal, contato, segredo);
      // "do nothing" não devolve a linha que já existia: busca depois.
      await banco.query(
        `insert into conversas (canal, contato_hash, contato_final, contato_cifrado) values ($1, $2, $3, $4)
         on conflict (canal, contato_hash) do nothing`,
        [canal, contato_hash, contato_final, cifrarContato(contato, segredo)],
      );
      const { rows } = await banco.query<Conversa>('select id, estado from conversas where canal = $1 and contato_hash = $2', [
        canal,
        contato_hash,
      ]);
      return rows[0];
    },

    /** Grava a mensagem. Devolve false se o id externo já foi recebido (webhook repetido). */
    async registrar(conversaId: string, autor: Autor, texto: string, extra: { idExterno?: string; passos?: ModelMessage[] } = {}) {
      const { rowCount } = await banco.query(
        `with nova as (
           insert into mensagens (conversa_id, autor, texto, id_externo, passos) values ($1, $2, $3, $4, $5)
           on conflict do nothing
           returning conversa_id
         )
         update conversas set atualizada_em = now() from nova where conversas.id = nova.conversa_id`,
        [conversaId, autor, texto, extra.idExterno ?? null, extra.passos ? JSON.stringify(extra.passos) : null],
      );
      return rowCount === 1;
    },

    /** Últimas `n` mensagens da conversa, da mais antiga para a mais nova, prontas para o modelo. */
    async historico(conversaId: string, n: number): Promise<ModelMessage[]> {
      const { rows: linhas } = await banco.query<Linha>(
        'select autor, texto, passos from mensagens where conversa_id = $1 order by id desc limit $2',
        [conversaId, n],
      );
      // A janela começa sempre numa fala do cliente (alguns provedores recusam histórico começando pelo modelo).
      const inicio = linhas.reverse().findIndex((l) => l.autor === 'cliente');
      return inicio === -1 ? [] : paraMensagens(linhas.slice(inicio));
    },

    async mudarEstado(conversaId: string, estado: Estado) {
      await banco.query('update conversas set estado = $2 where id = $1', [conversaId, estado]);
    },

    /** Pedido gravado na loja; o mesmo pedido de novo é ignorado. */
    async registrarPedido(conversaId: string, pedido: { id: number; totalCentavos: number }) {
      await banco.query(
        `insert into pedidos_confirmados (pedido_id, conversa_id, total_centavos, contato_final)
         select $2, id, $3, contato_final from conversas where id = $1
         on conflict do nothing`,
        [conversaId, pedido.id, pedido.totalCentavos],
      );
    },

    /** Conversas que passaram a esperar humano há 10 a 15 min: consultada a cada 5 min, cada uma gera um alerta só. */
    async esperandoHumano() {
      const { rows } = await banco.query<{ id: string; canal: string; contato_final: string; atualizada_em: Date }>(
        `select id, canal, contato_final, atualizada_em from conversas
         where estado = 'aguardando_humano'
           and atualizada_em < now() - interval '10 minutes' and atualizada_em >= now() - interval '15 minutes'
         order by atualizada_em`,
      );
      return rows;
    },
  };
}

export type Memoria = ReturnType<typeof criarMemoria>;
