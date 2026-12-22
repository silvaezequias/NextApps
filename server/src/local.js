// Servidor HTTP para rodar fora da Vercel (desenvolvimento e testes).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2' };
const { headers: rules } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'vercel.json'), 'utf8'));
const pageHeaders = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));

export function localServer(app) {
  return http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      const name = pathname === '/' ? 'index.html' : pathname.slice(1);
      if (req.method === 'GET' && fs.readdirSync(PUBLIC_DIR).includes(name)) {
        res.writeHead(200, { ...pageHeaders, 'content-type': TYPES[path.extname(name)] ?? 'text/plain; charset=utf-8' });
        return res.end(fs.readFileSync(path.join(PUBLIC_DIR, name)));
      }
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        if ((size += c.length) > 2 * 1024 * 1024) return res.writeHead(413, { connection: 'close' }).end();
        chunks.push(c);
      }
      const out = await app(new Request(`http://localhost${req.url}`, {
        method: req.method, headers: { authorization: req.headers.authorization ?? '' }, ...(size && { body: Buffer.concat(chunks) }),
      }), req.socket.remoteAddress);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(await out.text());
    } catch (e) {
      console.error(e);
      return res.headersSent ? res.destroy() : res.writeHead(500).end();
    }
  });
}
