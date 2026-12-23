import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { papel } from '@/lib/acesso';
import { sair } from './acoes';
import './globals.css';

export const metadata: Metadata = { title: 'Painel · Ateliê Vela', description: 'Atendimento do Ateliê Vela (projeto de demonstração)' };

export default async function Layout({ children }: { children: ReactNode }) {
  const meuPapel = await papel();
  return (
    <html lang="pt-BR">
      <body>
        <header>
          <strong>Ateliê Vela · atendimento</strong>
          {meuPapel && (
            <nav>
              {meuPapel === 'demo' && <span className="selo">Visitante · só leitura</span>}
              <Link href="/conversas">Conversas</Link>
              {meuPapel === 'atendente' && <Link href="/simulador">Simulador</Link>}
              <Link href="/evals">Evals</Link>
              <form action={sair}>
                <button className="secundario">Sair</button>
              </form>
            </nav>
          )}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
