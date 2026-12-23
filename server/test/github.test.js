import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { githubClient } from '../src/github.js';

// GitHub com um repositório público e outro privado, que só aceita a chave "boa".
async function github(t) {
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization;
    if (auth && auth !== 'Bearer boa') return res.writeHead(401).end();
    if (req.url.startsWith('/repos/acme/privado/') && !auth) return res.writeHead(404).end();
    if (req.url.includes('/assets/')) return res.writeHead(302, { location: 'https://arquivo.test/1' }).end();
    return res.writeHead(200, { etag: '"1"' }).end('[]');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return (token) => githubClient({ token, base: `http://127.0.0.1:${server.address().port}` });
}

test('chave recusada não derruba os repositórios públicos', async (t) => {
  const client = (await github(t))('vencida');
  assert.equal((await client.releases('acme/publico')).changed, true);
  assert.equal(await client.assetUrl('acme/publico', 1), 'https://arquivo.test/1');
  await assert.rejects(client.releases('acme/privado'), /inválida ou venceu/);
  await assert.rejects(client.assetUrl('acme/privado', 1), /inválida ou venceu/);
});

test('aceita a chave colada com espaço ou quebra de linha', async (t) => {
  const client = (await github(t))(' boa\n');
  assert.equal((await client.releases('acme/privado')).changed, true);
});
