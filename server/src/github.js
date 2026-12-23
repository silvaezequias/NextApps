// Lê as versões publicadas em GitHub Releases. A chave fica só no servidor.
import { VERSION_RE } from './version.js';

export function githubClient({ token = '', base = 'https://api.github.com' } = {}) {
  const key = token.trim();
  const send = (path, headers, auth) => fetch(base + path, {
    headers: { 'user-agent': 'NextApps', 'x-github-api-version': '2022-11-28', ...(auth && { authorization: `Bearer ${auth}` }), ...headers },
    redirect: 'manual', signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Error('O GitHub não respondeu.'); });
  const request = async (path, headers) => {
    let res = await send(path, headers, key);
    if (res.status === 401) {
      // Chave inválida ou vencida: os repositórios públicos continuam funcionando sem ela.
      if (key) res = await send(path, headers);
      if (!key || res.status >= 400) throw new Error('A chave do GitHub é inválida ou venceu.');
    }
    if (res.status === 403 || res.status === 429) throw new Error('O GitHub recusou a consulta: limite atingido ou chave sem permissão.');
    if (res.status === 404) throw new Error('Não encontrado no GitHub, ou a chave não tem acesso a este repositório.');
    if (res.status >= 400) throw new Error(`O GitHub respondeu com erro ${res.status}.`);
    return res;
  };
  return {
    // Com o etag da última leitura, o GitHub responde só "nada mudou" e isso não gasta o limite da conta.
    async releases(repo, etag) {
      const res = await request(`/repos/${repo}/releases?per_page=30`, { accept: 'application/vnd.github+json', ...(etag && { 'if-none-match': etag }) });
      if (res.status === 304) return { changed: false };
      if (res.status !== 200) throw new Error('O repositório mudou de endereço no GitHub.');
      return { changed: true, etag: res.headers.get('etag') ?? '', list: await res.json() };
    },
    // Endereço temporário: quem baixa fala direto com o GitHub, sem ver a chave.
    async assetUrl(repo, id) {
      const res = await request(`/repos/${repo}/releases/assets/${id}`, { accept: 'application/octet-stream' });
      const url = res.headers.get('location');
      if (!url) throw new Error('O GitHub não informou o endereço do arquivo.');
      return url;
    },
  };
}

// Transforma as releases do GitHub nas versões do catálogo e explica as que ficaram de fora.
export function toVersions(list, app) {
  const versions = new Map();
  const problems = [];
  const installer = app.kind === 'installer';
  for (const r of list) {
    if (r.draft) continue;
    const version = r.tag_name.replace(/^v/i, '');
    const skip = (why) => problems.push(`${r.tag_name}: ${why}`);
    if (!VERSION_RE.test(version)) { skip('a tag precisa ser como v1.0.0'); continue; }
    if (versions.has(version)) continue;
    const files = r.assets.filter((a) => a.state === 'uploaded' && a.name.toLowerCase().includes(app.asset.toLowerCase()));
    const file = files.find((a) => /\.exe$/i.test(a.name)) ?? (installer ? null : files.find((a) => /\.zip$/i.test(a.name)));
    if (!file) { skip(installer ? 'sem o instalador .exe' : 'sem .exe ou .zip'); continue; }
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(file.digest ?? '')?.[1];
    if (!sha256) { skip('arquivo sem hash no GitHub, envie-o de novo'); continue; }
    const zip = /\.zip$/i.test(file.name);
    if (zip && !app.entry) { skip('informe qual arquivo abre o app dentro do .zip'); continue; }
    versions.set(version, {
      version, channel: r.prerelease ? 'beta' : 'stable', notes: (r.body ?? '').slice(0, 2000), fileName: file.name,
      entry: zip || installer ? app.entry : file.name, sha256, size: file.size, assetId: file.id, createdAt: Date.parse(r.published_at),
    });
  }
  return { versions: [...versions.values()], problems };
}
