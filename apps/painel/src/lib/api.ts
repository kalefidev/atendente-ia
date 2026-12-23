import { appDoAmbiente } from '@atendente/agente/http';
import { Hono } from 'hono';

let api: Hono | undefined;
/** App do agente (webhook e alerta) em /api. */
export const apiDoAgente = (req: Request) => (api ??= new Hono().route('/api', appDoAmbiente())).fetch(req);
