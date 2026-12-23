// Markdown das notas de versão. Devolve uma árvore { tag, children } só com texto: quem mostra cria os elementos.
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])|(?<![\w_])_([^\s_](?:[^_]*[^\s_])?)_(?![\w_])|!?\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)/;
const el = (tag, children) => ({ tag, children });

export function inline(text) {
  const out = [];
  for (let m; (m = INLINE.exec(text)); text = text.slice(m.index + m[0].length)) {
    if (m.index) out.push(text.slice(0, m.index));
    const [, code, bold, bold2, strike, em, em2, link] = m;
    if (code !== undefined) out.push(el('code', [code]));
    else if (bold ?? bold2) out.push(el('strong', inline(bold ?? bold2)));
    else if (strike) out.push(el('s', inline(strike)));
    else if (em ?? em2) out.push(el('em', inline(em ?? em2)));
    else out.push(...inline(link)); // links aparecem só como texto
  }
  if (text) out.push(text);
  return out;
}

const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;

export function markdown(source) {
  const out = [];
  let paragraph = null;
  let lists = []; // listas abertas, da mais externa para a mais interna
  const close = () => { paragraph = null; lists = []; };
  // Uma quebra de linha simples continua sendo quebra, como nas releases do GitHub.
  const append = (children, text) => children.push(el('br', []), ...inline(text));

  const lines = source.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      close();
      out.push(el('pre', [code.join('\n')]));
      continue;
    }
    if (!line.trim()) { paragraph = null; continue; }
    if (RULE.test(line)) { close(); out.push(el('hr', [])); continue; }
    const heading = HEADING.exec(line);
    if (heading) { close(); out.push(el('h3', inline(heading[1]))); continue; }
    const item = ITEM.exec(line);
    if (item) {
      const indent = item[1].replaceAll('\t', '    ').length;
      const tag = item[2] ? 'ol' : 'ul';
      while (lists.length && indent < lists.at(-1).indent) lists.pop();
      if (!lists.length || indent > lists.at(-1).indent + 1) {
        const list = el(tag, []);
        (lists.at(-1)?.list.children.at(-1).children ?? out).push(list);
        lists.push({ indent, list });
      } else if (lists.at(-1).list.tag !== tag && lists.length === 1) {
        const list = el(tag, []);
        out.push(list);
        lists = [{ indent, list }];
      }
      paragraph = inline(item[3]);
      const li = el('li', paragraph);
      lists.at(-1).list.children.push(li);
      continue;
    }
    const text = line.trim().replace(/^>\s?/, '');
    if (!text) continue;
    if (paragraph) { append(paragraph, text); continue; }
    if (!/^\s/.test(line)) lists = [];
    paragraph = inline(text);
    (lists.at(-1)?.list.children.at(-1).children ?? out).push(el('p', paragraph));
  }
  return out;
}
