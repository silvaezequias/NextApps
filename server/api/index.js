// Entrada na Vercel: uma única função atende toda a API. O painel (public/) é servido como arquivo estático.
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { githubClient } from '../src/github.js';

const { DATABASE_URL, GITHUB_TOKEN, SETUP_CODE } = process.env;
if (!DATABASE_URL) throw new Error('Defina DATABASE_URL com o endereço do banco no Neon.');
const app = createApp({ db: await openDb({ url: DATABASE_URL }), github: githubClient({ token: GITHUB_TOKEN }), setupCode: SETUP_CODE });

export default { fetch: (request) => app(request, request.headers.get('x-real-ip') ?? '') };
