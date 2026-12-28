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

const icons = {
  'prime-help': [rect(G, 28, 26, 26, 22, 8), rect(K, 7, 9, 40, 32, 11), rect(W, 10, 12, 34, 26, 8), shape(W, 'M16 34v14l14-12z'), rect(K, 24.5, 18, 5, 14, 1), rect(K, 20, 22.5, 14, 5, 1)],
  connectprime: [shape(W, 'M32 9L12 16v15c0 12 9 19 20 24z'), shape(G, 'M32 9l20 7v15c0 12-9 19-20 24z'), rect(K, 21, 27, 22, 7, 3.5)],
  'gerenciador-de-impressoras': [rect(G, 19, 9, 26, 18, 4), rect(W, 9, 21, 46, 24, 7), rect(K, 16, 34, 32, 14, 3), rect(G, 19, 37, 26, 18, 4), circle(K, 47, 28, 2.5)],
  'acesso-remoto-fcerta': [rect(W, 9, 11, 46, 32, 7), rect(G, 20, 47, 24, 6, 3), shape(K, 'M25 18l17 8.5-7.5 2.5-3 7.5z')],
  primefone: [`<path fill="#fff" transform="translate(26.5 37.5) rotate(-135)" d="M-24 8V5C-24-9-12-14 0-14S24-9 24 5v3a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5V3.5C3 2-3 2-7 3.5V8a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5z"/><path fill="none" stroke="#8c8c8c" stroke-width="6" stroke-linecap="round" d="M37 13a19 19 0 0 1 14 14"/>`],
  'configuracao-do-windows-server': [rect(W, 10, 11, 44, 12, 4), rect(G, 10, 26, 44, 12, 4), rect(W, 10, 41, 44, 12, 4), circle(K, 18, 17, 2.5), circle(K, 18, 32, 2.5), circle(K, 18, 47, 2.5)],
  'gestao-de-equipamentos': [shape(W, 'M11 16a5 5 0 0 1 5-5h14a5 5 0 0 1 3.5 1.5l20 20a5 5 0 0 1 0 7L39.5 53.5a5 5 0 0 1-7 0l-20-20A5 5 0 0 1 11 30z'), circle(K, 23, 23, 4.5), shape(G, 'M43.5 22.5l10 10a5 5 0 0 1 0 7L39.5 53.5a5 5 0 0 1-7 0l-10-10z')],
  'perifericos-por-localizacao': [`<ellipse cx="32" cy="50" rx="18" ry="5" fill="${G}"/>`, shape(W, 'M32 51C21 40 14 33 14 26a18 18 0 0 1 36 0c0 7-7 14-18 25z'), circle(K, 32, 26, 7.5)],
  'gestor-de-celulares': [rect(G, 30, 16, 22, 38, 6), rect(K, 9, 7, 31, 50, 9), rect(W, 12, 10, 25, 44, 6), rect(K, 20, 46, 9, 3, 1.5)],
  'conversor-dav-para-mp4': [rect(G, 16, 9, 32, 14, 5), rect(K, 6, 14, 52, 44, 12), rect(W, 9, 17, 46, 37, 9), shape(K, 'M27 26.5a1.5 1.5 0 0 1 2.3-1.3l13 9a1.5 1.5 0 0 1 0 2.6l-13 9a1.5 1.5 0 0 1-2.3-1.3z')],
  'gerador-de-recibos': [shape(W, 'M15 14a4 4 0 0 1 4-4h26a4 4 0 0 1 4 4v40l-8.5-6-8.5 6-8.5-6-8.5 6z'), rect(K, 23, 19, 18, 5, 2.5), rect(G, 23, 29, 11, 5, 2.5)],
  'pacote-office': [shape(W, 'M28 10h8v18h9L32 42 19 28h9z'), rect(G, 12, 46, 40, 8, 4)],
  'prime-cadastro': [circle(W, 32, 21, 11), shape(G, 'M11 54a21 18 0 0 1 42 0z')],
  'prime-visita': [rect(W, 10, 12, 44, 42, 8), shape(G, 'M18 12h28a8 8 0 0 1 8 8v6H10v-6a8 8 0 0 1 8-8z'), rect(K, 34, 35, 11, 11, 3)],
};

for (const [name, parts] of Object.entries(icons)) {
  fs.writeFileSync(path.join(import.meta.dirname, 'icons', `${name}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64"><rect width="64" height="64" rx="15"/>${parts.join('')}</svg>\n`);
}
