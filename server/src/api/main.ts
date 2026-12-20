import { buildApp } from './app.ts';
import { config } from '../lib/config.ts';

const app = await buildApp();
await app.listen({ port: config.port(), host: '0.0.0.0' });
