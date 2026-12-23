import test from 'node:test';
import assert from 'node:assert/strict';
import { inline, markdown } from '../src/ui/markdown.js';

const html = (tree) => tree.map((n) => (typeof n === 'string' ? n : `<${n.tag}>${html(n.children)}</${n.tag}>`)).join('');
const md = (s) => html(markdown(s));

test('formata títulos, listas, negrito e código', () => {
  assert.equal(md('**Instalar:** abra o `a_b*c*.exe`\n\n### Corrigido\n- Um **+55**\n- Dois'),
    '<p><strong>Instalar:</strong> abra o <code>a_b*c*.exe</code></p><h3>Corrigido</h3><ul><li>Um <strong>+55</strong></li><li>Dois</li></ul>');
  assert.equal(md('1. a\n2. b\n   - c\n3. d'), '<ol><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ol>');
  assert.equal(md('- a\n  continua\n\nfim\nlinha'), '<ul><li>a<br></br>continua</li></ul><p>fim<br></br>linha</p>');
  assert.equal(md('```\n# x **y**\n```\n---\n> cita'), '<pre># x **y**</pre><hr></hr><p>cita</p>');
});

test('texto comum e nomes de arquivo ficam como estão', () => {
  for (const s of ['2 * 3 * 4', 'meu_arquivo_novo.zip', 'Todas / Perdidas', '**sem fim', '#hashtag']) assert.equal(md(s), `<p>${s}</p>`);
  assert.equal(html(inline('*ênfase* e _outra_')), '<em>ênfase</em> e <em>outra</em>');
});

test('links viram texto e HTML nunca é interpretado', () => {
  assert.equal(md('[site](javascript:alert) ![logo](x.png)'), '<p>site logo</p>');
  assert.deepEqual(markdown('<img src=x onerror=alert(1)>'), [{ tag: 'p', children: ['<img src=x onerror=alert(1)>'] }]);
  assert.equal(md('<!-- oculto -->oi'), '<p>oi</p>');
  const tags = new Set();
  const walk = (t) => t.forEach((n) => { if (n.tag) { tags.add(n.tag); walk(n.children); } });
  walk(markdown('<script>a</script>\n- <b>x</b>\n# <iframe>'));
  assert.deepEqual([...tags].sort(), ['h3', 'li', 'p', 'ul']);
});
