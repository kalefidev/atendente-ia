import { describe, expect, it } from 'vitest';
import { cifrarContato } from '../../agente/src/memoria.ts';
import { decifrarContato } from '../src/lib/contato.ts';

describe('número do cliente cifrado', () => {
  it('o painel decifra o que a API do agente cifrou, e só com o mesmo segredo', () => {
    const cifrado = cifrarContato('5519998765432', 'segredo');
    expect(cifrado).not.toContain('98765');
    expect(decifrarContato(cifrado, 'segredo')).toBe('5519998765432');
    expect(() => decifrarContato(cifrado, 'outro-segredo')).toThrow();
    // IV aleatório: o mesmo número cifrado duas vezes não fica igual
    expect(cifrarContato('5519998765432', 'segredo')).not.toBe(cifrado);
  });
});
