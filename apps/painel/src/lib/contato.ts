import { createDecipheriv, createHash } from 'node:crypto';

/** Inverso de cifrarContato (apps/agente/src/memoria.ts): base64(iv 12 | tag 16 | dados), AES-256-GCM. */
export function decifrarContato(cifrado: string, segredo: string) {
  const bruto = Buffer.from(cifrado, 'base64');
  const decifra = createDecipheriv('aes-256-gcm', createHash('sha256').update(`contato:${segredo}`).digest(), bruto.subarray(0, 12));
  decifra.setAuthTag(bruto.subarray(12, 28));
  return Buffer.concat([decifra.update(bruto.subarray(28)), decifra.final()]).toString('utf8');
}
