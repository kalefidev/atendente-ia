'use client';

import { useActionState } from 'react';
import { entrarComoVisitante } from '../acoes';

async function entrar(_anterior: string | null, form: FormData) {
  const r = await fetch('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: form.get('email'), password: form.get('senha') }),
  });
  if (r.status === 429) return 'Muitas tentativas. Espere um minuto.';
  if (!r.ok) return 'E-mail ou senha inválidos.';
  window.location.assign('/conversas');
  return null;
}

export default function Login() {
  const [erro, acao, enviando] = useActionState(entrar, null);
  const [erroVisitante, visitante, entrandoVisitante] = useActionState(entrarComoVisitante, null);
  return (
    <>
    <form action={acao} className="login">
      <h1>Entrar</h1>
      <label htmlFor="email">E-mail</label>
      <input id="email" name="email" type="email" autoComplete="email" required />
      <label htmlFor="senha">Senha</label>
      <input id="senha" name="senha" type="password" autoComplete="current-password" required />
      <button disabled={enviando}>Entrar</button>
      {erro && <p role="alert">{erro}</p>}
    </form>
    <form action={visitante} className="login">
      <p className="meta">Projeto de demonstração com dados fictícios. Visitante vê conversas e evals, sem alterar nada.</p>
      <button className="secundario" disabled={entrandoVisitante}>Entrar como visitante (só leitura)</button>
      {erroVisitante && <p role="alert">{erroVisitante}</p>}
    </form>
    </>
  );
}
