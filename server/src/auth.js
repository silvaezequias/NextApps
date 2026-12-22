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

export function createSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  db.run('INSERT INTO sessions VALUES (?,?,?)', hashToken(token), userId, Date.now() + SESSION_MS);
  return token;
}

// Bloqueia por 1 minuto depois de 5 senhas erradas para o mesmo usuário e IP.
export function loginLimiter({ max = 5, windowMs = 60_000 } = {}) {
  const hits = new Map();
  return {
    blocked(key) {
      const h = hits.get(key);
      if (h && h.until < Date.now()) hits.delete(key);
      return (hits.get(key)?.n ?? 0) >= max;
    },
    fail(key) {
      if (hits.size > 10_000) hits.clear();
      hits.set(key, { n: (hits.get(key)?.n ?? 0) + 1, until: Date.now() + windowMs });
    },
    reset: (key) => hits.delete(key),
  };
}
