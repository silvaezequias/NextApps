import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApp } from './app.js';
import { openDb } from './db.js';
import { githubClient } from './github.js';
import { localServer } from './local.js';

const port = Number(process.env.PORT ?? 4600);
const { DATABASE_URL: url, GITHUB_TOKEN: token } = process.env;
const dir = path.join(import.meta.dirname, '..', 'data');
if (!url) fs.mkdirSync(dir, { recursive: true });

const db = await openDb({ url, dir });
await db.migrate();
const setupCode = process.env.SETUP_CODE ?? randomBytes(5).toString('hex').toUpperCase();
const server = localServer(createApp({ db, github: githubClient({ token }), setupCode }));
// Só responde nesta máquina: para as outras pessoas, publique na Vercel.
server.listen(port, '127.0.0.1', async () => {
  console.log(`NextApps no ar: http://localhost:${port}`);
  console.log(`Banco: ${url ? 'DATABASE_URL' : dir}`);
  if (!(await db.get('SELECT 1 AS x FROM users LIMIT 1'))) console.log(`\nPrimeiro acesso: abra o painel e use o código ${setupCode}\n`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(async () => { await db.close(); process.exit(0); }));
