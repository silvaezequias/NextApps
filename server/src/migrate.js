// Roda a cada publicação na Vercel e cria as tabelas que faltam.
import { openDb } from './db.js';

if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL com o endereço do banco no Neon.');
  process.exit(1);
}
const db = await openDb({ url: process.env.DATABASE_URL });
await db.migrate();
await db.close();
console.log('Banco pronto.');
