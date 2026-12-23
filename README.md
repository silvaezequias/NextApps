# NextApps

Launcher que instala e atualiza os aplicativos da empresa.

## Instalação

### 1. Colocar no ar (uma vez só)

1. Crie um banco no [Neon](https://neon.tech), de preferência em São Paulo, e copie o endereço com *connection pooling*.
2. No GitHub, crie uma chave *fine-grained* só com **Contents: Read-only** e só nos repositórios dos apps e neste (`NextApps`).
3. Na Vercel, importe este repositório com **Root Directory** = `server`, preencha as variáveis e publique:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | Endereço do banco no Neon |
| `GITHUB_TOKEN` | Chave criada no GitHub |
| `SETUP_CODE` | Código inventado por você, pedido só no primeiro acesso |

4. Abra o endereço que a Vercel criou, informe o código e crie a sua conta.
5. Em **Pessoas → Adicionar pessoa**, crie o acesso de quem vai usar.

### 2. Instalar em cada computador

1. Baixe o `.exe` da [versão mais recente](https://github.com/silvaezequias/NextApps/releases/latest). O repositório é privado: baixe com a sua conta do GitHub e copie o arquivo para os outros computadores.
2. Abra o arquivo. Se aparecer "O Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo**.
3. Em **Servidor**, informe o endereço da Vercel e entre com o usuário e a senha criados no painel.

Depois disso, o NextApps se atualiza sozinho.
