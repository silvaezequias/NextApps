# NextApps

Launcher que instala e atualiza os aplicativos da empresa.

## Instalação

### 1. Colocar no ar (uma vez só)

1. Crie um banco no [Neon](https://neon.tech), de preferência em São Paulo, e copie o endereço com *connection pooling*.
2. No GitHub, crie uma chave *fine-grained* só com **Contents: Read-only** e só nos repositórios dos apps.
3. Na Vercel, importe este repositório com **Root Directory** = `server`, preencha as variáveis e publique:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | Endereço do banco no Neon |
| `GITHUB_TOKEN` | Chave criada no GitHub |
| `SETUP_CODE` | Código inventado por você, pedido só no primeiro acesso |

4. Abra o endereço que a Vercel criou, informe o código e crie a sua conta.
5. Em **Pessoas → Adicionar pessoa**, crie o acesso de quem vai usar.

### 2. Gerar o instalador

Precisa do [Node.js](https://nodejs.org) 24 ou mais novo.

```powershell
cd launcher
npm install
npm run dist
```

O arquivo `NextApps-Setup-0.1.0.exe` sai em `launcher/dist`. Se der erro em `StdUtils.nsh`, mova o projeto para um caminho mais curto, como `C:\projetos\NextApps`.

### 3. Instalar em cada computador

1. Abra o `NextApps-Setup-0.1.0.exe`.
2. Em **Servidor**, informe o endereço da Vercel e entre com o usuário e a senha criados no painel.
