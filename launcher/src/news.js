// O que mostrar das notas de versão durante a atualização do próprio NextApps.
import { markdown } from './ui/markdown.js';

// Quem já está atualizando não precisa da parte que ensina a instalar.
export function newsOf(notes) {
  const lines = String(notes ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^#+\s+instalar\s*$/i.test(l));
  if (start < 0) return lines.join('\n').trim();
  const end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l));
  lines.splice(start, (end < 0 ? lines.length : end) - start);
  return lines.join('\n').trim();
}

// Lista simples de blocos com trechos em negrito, para a janela que fica no lugar do launcher.
export function newsBlocks(notes) {
  const out = [];
  const runs = (children, bold = false) => children.flatMap((n) => {
    if (typeof n === 'string') return [{ text: n, bold }];
    if (n.tag === 'br') return [{ text: ' ', bold }];
    return ['ul', 'ol', 'p'].includes(n.tag) ? [] : runs(n.children, bold || n.tag === 'strong');
  });
  const walk = (tree, level) => {
    for (const n of tree) {
      if (typeof n === 'string') continue;
      if (n.tag === 'ul' || n.tag === 'ol') { walk(n.children, level + 1); continue; }
      const kind = { h3: 'title', li: 'item' }[n.tag] ?? 'text';
      const text = runs(n.children);
      if (text.length) out.push({ kind, level, runs: text });
      if (n.tag === 'li') walk(n.children.filter((c) => ['ul', 'ol', 'p'].includes(c.tag)), level);
    }
  };
  walk(markdown(newsOf(notes)), 0);
  return out;
}
