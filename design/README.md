# Identidade visual

Preto, branco e cinzas neutros. Nenhuma outra cor: o destaque vem de peso, tamanho e preenchimento.

- **Fonte:** Hanken Grotesk (licença livre OFL, incluída aqui). Títulos em 700 com letras levemente juntas, botões em 600, texto em 500.
- **Marca:** barra preta com o nome em branco, nos temas claro e escuro. Ícone preto com um "N" branco.
- **Botões:** a ação principal é preta e cheia, as outras são cinza. Ações que apagam algo têm contorno preto.
- **Campos:** fundo cinza sem borda, com borda preta ao focar.
- **Estados:** sempre escritos ("Retirada", "Atualizar"), porque não há cor para indicá-los.
- **Logos:** estilo flat, com formas sólidas em branco e cinza sobre quadrado preto, sem contorno, em grade de 64. Os 13 iniciais estão em `icons/` e são gerados por `make-icons.mjs`.
- **Cantos:** 8px em botões e campos, 12px em janelas.

## Usar em outro app

Copie `base.css` e `hanken-grotesk.woff2` para o projeto, inclua o CSS antes do seu e use as variáveis (`--ink`, `--fill`, `--line`, `--muted`...) em vez de cores fixas.

Os apps deste repositório recebem a cópia com `node design/sync.mjs`.
