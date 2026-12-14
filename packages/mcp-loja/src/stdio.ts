import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { configDoAmbiente, criarServidor } from './servidor.ts';

await criarServidor(configDoAmbiente()).connect(new StdioServerTransport());
