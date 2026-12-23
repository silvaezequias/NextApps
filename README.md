<div align="center">

<img src="launcher/src/ui/icon.png" width="72" alt="NextApps">

# NextApps

Launcher que instala e atualiza os aplicativos da **Magistral Prime Fórmulas**, para Windows 10/11.

[![Baixar NextApps](https://img.shields.io/badge/Baixar-NextApps-000000?style=for-the-badge)](https://github.com/silvaezequias/NextApps/releases/latest)

<img src="docs/apps.png" width="720" alt="Lista de apps">

<img src="docs/versoes.png" width="356" alt="Versões de um app">&nbsp;&nbsp;<img src="docs/atualizar.png" width="356" alt="Atualização do NextApps">

</div>

## Instalar

1. Clique em **Baixar NextApps** acima e baixe o arquivo `.exe`.
2. Abra o arquivo. Se aparecer "O Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo**.
3. Em **Servidor**, informe o endereço do NextApps na Vercel e entre com o **usuário** e a **senha** criados no painel.

Para **atualizar**, não precisa fazer nada: o NextApps se atualiza sozinho. Para **remover**, use **Configurações › Aplicativos**.

> Este repositório é privado: só baixa daqui quem tem acesso a ele. Para os outros computadores, copie o instalador. Antes da primeira instalação, coloque o [servidor no ar](#colocar-o-servidor-no-ar).

## Recursos

- Instalar, atualizar, abrir e remover os apps da empresa em um só lugar.
- **Atualiza a si mesmo** em segundo plano, quando a janela está fechada.
- **Grupos** que definem quem vê cada app.
- Escolha da versão de cada app, com volta para a anterior.
- Atualização automática ou com aviso, configurada por app.
- Apps portáteis (`.exe` ou `.zip`), com instalador próprio ou web (link).
- Versões lidas das **releases do GitHub**, com o arquivo conferido antes de instalar.
- Poucas consultas: até 3 por dia, ou na hora pelo botão de verificar.
- **Painel** com pessoas, grupos, apps e a versão instalada em cada computador.
- Versões **beta** só para quem o administrador escolher.

## Colocar o servidor no ar

Só precisa ser feito uma vez. Nenhum computador da empresa fica ligado para isso.

1. Crie um banco no [Neon](https://neon.tech), de preferência em São Paulo, e copie o endereço com *connection pooling*.
2. No GitHub, crie uma chave *fine-grained* só com **Contents: Read-only**, para os repositórios dos apps e para este (`NextApps`).
3. Na Vercel, importe este repositório com **Root Directory** = `server`, preencha as variáveis e publique:

   | Variável | Valor |
   |---|---|
   | `DATABASE_URL` | Endereço do banco no Neon |
   | `GITHUB_TOKEN` | Chave criada no GitHub |
   | `SETUP_CODE` | Código inventado por você, pedido só no primeiro acesso |

4. Abra o endereço que a Vercel criou, informe o código e crie a sua conta.
5. Em **Pessoas › Adicionar pessoa**, crie o acesso de quem vai usar.

## Desenvolvimento

Requisitos: Windows, [Node.js](https://nodejs.org) 24 ou mais novo e git.

```
launcher/   programa para Windows (Electron)
server/     API e painel (Vercel, Postgres)
design/     identidade visual, fonte e logos
docs/       guia de publicação e imagens
```

Para rodar no próprio computador, use `npm install` e `npm start` em `server` (abre em http://localhost:4600) e em `launcher`. Os testes rodam com `npm test` em cada pasta.

### Publicar uma versão

1. Aumente `version` em `launcher/package.json`.
2. Gere o instalador, que sai em `launcher/dist`:
   ```powershell
   cd launcher
   npm install
   npm run dist
   ```
3. Crie a release com a mesma versão na tag (`vX.Y.Z`) e anexe o `NextApps-Setup-X.Y.Z.exe`, sem mudar o nome.

Os computadores recebem a versão nova sozinhos. O passo a passo para publicar os outros apps está em [docs/publicar-apps.md](docs/publicar-apps.md).
