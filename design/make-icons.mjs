// Desenha os logos dos apps em estilo flat: formas sólidas em branco e cinza sobre
// preto, sem contorno, em uma grade de 64.
// "node design/make-icons.mjs" grava design/icons/*.svg; depois rode sync.mjs.
import fs from 'node:fs';
import path from 'node:path';

const W = '#fff';
const G = '#8c8c8c';
const K = '#000'; // recorte: mostra o fundo
const rect = (c, x, y, w, h, r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
const circle = (c, x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const shape = (c, d) => `<path d="${d}" fill="${c}"/>`;
const cut = (d) => `<path d="${d}" fill="none" stroke="${K}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;

const icons = {
  'prime-help': [rect(G, 28, 26, 26, 22, 8), rect(K, 7, 9, 40, 32, 11), rect(W, 10, 12, 34, 26, 8), shape(W, 'M16 34v14l14-12z'), rect(K, 24.5, 18, 5, 14, 1), rect(K, 20, 22.5, 14, 5, 1)],
  connectprime: [shape(W, 'M32 9L12 16v15c0 12 9 19 20 24z'), shape(G, 'M32 9l20 7v15c0 12-9 19-20 24z'), rect(K, 21, 27, 22, 7, 3.5)],
  acessos: [rect(W, 11, 11, 19, 19, 5), rect(G, 34, 11, 19, 19, 5), rect(G, 11, 34, 19, 19, 5), circle(W, 43.5, 43.5, 9.5)],
  'gerenciador-de-impressoras': [rect(G, 19, 9, 26, 18, 4), rect(W, 9, 21, 46, 24, 7), rect(K, 16, 34, 32, 14, 3), rect(G, 19, 37, 26, 18, 4), circle(K, 47, 28, 2.5)],
  'gerenciador-de-senhas': [rect(G, 18, 9, 28, 32, 14), rect(K, 25, 16, 14, 25, 7), rect(W, 11, 27, 42, 28, 8), circle(K, 32, 38, 4.5), rect(K, 30, 39, 4, 9, 2)],
  'acesso-remoto-fcerta': [rect(W, 9, 11, 46, 32, 7), rect(G, 20, 47, 24, 6, 3), shape(K, 'M25 18l17 8.5-7.5 2.5-3 7.5z')],
  'copiar-anydesk': [rect(G, 11, 11, 29, 29, 8), rect(K, 21, 21, 35, 35, 11), rect(W, 24, 24, 29, 29, 8)],
  'integracao-voip-microsip': [rect(G, 9, 25, 6, 14, 3), rect(W, 19, 18, 6, 28, 3), rect(W, 29, 11, 6, 42, 3), rect(W, 39, 20, 6, 24, 3), rect(G, 49, 26, 6, 12, 3)],
  'configuracao-do-windows-server': [rect(W, 10, 11, 44, 12, 4), rect(G, 10, 26, 44, 12, 4), rect(W, 10, 41, 44, 12, 4), circle(K, 18, 17, 2.5), circle(K, 18, 32, 2.5), circle(K, 18, 47, 2.5)],
  'gestao-de-equipamentos': [shape(W, 'M11 16a5 5 0 0 1 5-5h14a5 5 0 0 1 3.5 1.5l20 20a5 5 0 0 1 0 7L39.5 53.5a5 5 0 0 1-7 0l-20-20A5 5 0 0 1 11 30z'), circle(K, 23, 23, 4.5), shape(G, 'M43.5 22.5l10 10a5 5 0 0 1 0 7L39.5 53.5a5 5 0 0 1-7 0l-10-10z')],
  'perifericos-por-localizacao': [`<ellipse cx="32" cy="50" rx="18" ry="5" fill="${G}"/>`, shape(W, 'M32 51C21 40 14 33 14 26a18 18 0 0 1 36 0c0 7-7 14-18 25z'), circle(K, 32, 26, 7.5)],
  'gestor-de-celulares': [rect(G, 30, 16, 22, 38, 6), rect(K, 9, 7, 31, 50, 9), rect(W, 12, 10, 25, 44, 6), rect(K, 20, 46, 9, 3, 1.5)],
  'cameras-intelbras': [circle(W, 32, 32, 23), circle(K, 32, 32, 14.5), circle(G, 32, 32, 9), circle(W, 36, 28, 3)],
  'conversor-dav-para-mp4': [rect(G, 16, 9, 32, 14, 5), rect(K, 6, 14, 52, 44, 12), rect(W, 9, 17, 46, 37, 9), shape(K, 'M27 26.5a1.5 1.5 0 0 1 2.3-1.3l13 9a1.5 1.5 0 0 1 0 2.6l-13 9a1.5 1.5 0 0 1-2.3-1.3z')],
  'gerador-de-recibos': [shape(W, 'M15 14a4 4 0 0 1 4-4h26a4 4 0 0 1 4 4v40l-8.5-6-8.5 6-8.5-6-8.5 6z'), rect(K, 23, 19, 18, 5, 2.5), rect(G, 23, 29, 11, 5, 2.5)],
  'servidor-de-comprovantes': [shape(W, 'M13 15a5 5 0 0 1 5-5h18l15 15v24a5 5 0 0 1-5 5H18a5 5 0 0 1-5-5z'), shape(G, 'M36 10l15 15H40a4 4 0 0 1-4-4z'), cut('M23 38l6.5 6.5L41 33')],
  'prime-cadastro': [circle(W, 32, 21, 11), shape(G, 'M11 54a21 18 0 0 1 42 0z')],
  'prime-visita': [rect(W, 10, 12, 44, 42, 8), shape(G, 'M18 12h28a8 8 0 0 1 8 8v6H10v-6a8 8 0 0 1 8-8z'), rect(K, 34, 35, 11, 11, 3)],
  'pdf-para-excel': [rect(G, 10, 9, 28, 36, 6), rect(K, 22, 22, 36, 36, 7), rect(W, 25, 25, 13, 13, 3), rect(W, 41, 25, 13, 13, 3), rect(W, 25, 41, 13, 13, 3), rect(W, 41, 41, 13, 13, 3)],
  'organizador-de-planilhas': [rect(W, 10, 11, 12, 42, 4), rect(G, 26, 11, 12, 30, 4), rect(W, 42, 11, 12, 19, 4)],
  'categorizacao-do-whatsapp': [circle(W, 33, 31, 22), shape(W, 'M12 38l-3 17 17-5z'), rect(K, 22, 23, 22, 5.5, 2.75), rect(G, 22, 34, 13, 5.5, 2.75)],
  'ferramentas-legadas': [rect(W, 9, 12, 46, 41, 7), shape(G, 'M16 12h32a7 7 0 0 1 7 7v4H9v-4a7 7 0 0 1 7-7z'), cut('M19 31l6.5 5.5L19 42'), rect(K, 32, 40, 13, 5, 2.5)],
};

for (const [name, parts] of Object.entries(icons)) {
  fs.writeFileSync(path.join(import.meta.dirname, 'icons', `${name}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64"><rect width="64" height="64" rx="15"/>${parts.join('')}</svg>\n`);
}
