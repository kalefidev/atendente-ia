import { apiDoAgente } from '@/lib/api';

// Webhook do atendimento (POST /api/mensagens): até 6 passos do modelo, cada um com tools.
export const maxDuration = 120;
export const POST = apiDoAgente;
