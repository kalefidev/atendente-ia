import { createInterface } from 'node:readline/promises';
import type { ModelMessage } from 'ai';
import { conectarMcp, criarAgente } from './agente.ts';
import { criarModelo } from './provedor.ts';

const mcp = await conectarMcp();
const responder = criarAgente({ model: criarModelo(), tools: await mcp.tools() });
const rl = createInterface({ input: process.stdin, output: process.stdout });
let historico: ModelMessage[] = [];

console.log('Ateliê Vela: olá! Como posso ajudar? (Ctrl+C para sair)');
rl.on('close', () => void mcp.close());
for await (const linha of rl) {
  if (!linha.trim()) continue;
  try {
    const r = await responder([...historico, { role: 'user', content: linha }]);
    historico = r.mensagens;
    console.log(`Ateliê Vela: ${r.texto}\n`);
  } catch (erro) {
    console.error(`[erro] ${(erro as Error).message}\n`);
  }
}
