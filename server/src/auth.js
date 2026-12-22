import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
export const SESSION_MS = 90 * 24 * 3600_000;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

// Usado quando o usuário não existe, para o tempo de resposta não revelar isso.
const DUMMY = await hashPassword(randomBytes(16).toString('hex'));

export async function verifyPassword(password, stored) {
  const [salt, key] = (stored ?? DUMMY).split(':').map((h) => Buffer.from(h, 'hex'));
  const got = await scryptAsync(password, salt, 32);
  return timingSafeEqual(got, key) && Boolean(stored);
}

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export async function createSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await db.run('DELETE FROM sessions WHERE expires_at < ?', now);
  await db.run('DELETE FROM login_attempts WHERE until < ?', now);
  await db.run('INSERT INTO sessions VALUES (?,?,?)', hashToken(token), userId, now + SESSION_MS);
  return token;
}

// Bloqueia por 1 minuto depois de 5 senhas erradas para o mesmo usuário e IP.
// Fica no banco porque na Vercel cada requisição pode cair em um processo diferente.
export function loginLimiter(db, { max = 5, windowMs = 60_000 } = {}) {
  return {
    blocked: async (key) => Boolean(await db.get('SELECT 1 AS x FROM login_attempts WHERE key=? AND until>=? AND n>=?', key, Date.now(), max)),
    fail: (key) => db.run(`INSERT INTO login_attempts AS l VALUES (?,1,?) ON CONFLICT (key) DO UPDATE SET
      n=CASE WHEN l.until < ? THEN 1 ELSE l.n + 1 END, until=excluded.until`, key, Date.now() + windowMs, Date.now()),
    reset: (key) => db.run('DELETE FROM login_attempts WHERE key=?', key),
  };
}
