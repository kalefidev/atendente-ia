import { Hono } from 'hono';
import { appDoAmbiente } from '@atendente/agente/http';

// Webhook do atendimento (POST /api/mensagens): até 6 passos do modelo, cada um com tools.
export const maxDuration = 120;

let api: Hono | undefined;
export const POST = (req: Request) => (api ??= new Hono().route('/api', appDoAmbiente())).fetch(req);
