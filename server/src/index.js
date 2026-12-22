import path from 'node:path';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 4600);
// Por segurança só responde nesta máquina. Use HOST=0.0.0.0 para abrir na rede.
const host = process.env.HOST ?? '127.0.0.1';
const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, '..', 'data'));

const app = createApp({ dataDir });
app.server.listen(port, host, () => {
  console.log(`NextApps no ar: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(`Dados em: ${dataDir}`);
  if (app.setupCode) console.log(`\nPrimeiro acesso: abra o painel e use o código ${app.setupCode}\n`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
