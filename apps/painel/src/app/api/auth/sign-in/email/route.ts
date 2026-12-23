import { auth } from '@/lib/auth';

// Entrar com e-mail e senha: passa pelo limite de tentativas por IP e pela conferência de origem da biblioteca.
export const POST = (req: Request) => auth.handler(req);
