'use client';

import { useActionState } from 'react';
import { entrar } from '../acoes';

export default function Login() {
  const [erro, acao, enviando] = useActionState(entrar, null);
  return (
    <form action={acao} className="login">
      <h1>Entrar</h1>
      <label htmlFor="email">E-mail</label>
      <input id="email" name="email" type="email" autoComplete="email" required />
      <label htmlFor="senha">Senha</label>
      <input id="senha" name="senha" type="password" autoComplete="current-password" required />
      <button disabled={enviando}>Entrar</button>
      {erro && <p role="alert">{erro}</p>}
    </form>
  );
}
