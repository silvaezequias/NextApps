# NextApps

**NextApps** é um launcher de aplicativos organizado por **organizações** e **grupos**. Cada organização tem o seu catálogo de apps, e o NextApps cuida do ciclo de vida completo de cada app instalado: download, instalação, versão, atualizações e remoção.

> Status: primeira versão funcional (0.1.0), com servidor, painel de administração e launcher para Windows.

## Como rodar

Precisa do [Node.js](https://nodejs.org) 24 ou mais novo.

### 1. Servidor e painel no seu computador

```powershell
cd server
npm install
npm start
```

Abra http://localhost:4600. Sem `DATABASE_URL`, o servidor usa um banco embutido em `server/data`. No primeiro acesso, o painel pede o código que aparece na janela do servidor e cria a conta do dono, a organização **Magistral Prime Fórmulas** e os apps listados abaixo, ainda sem versão.

### Publicar na Vercel

1. Crie um banco no [Neon](https://neon.tech), de preferência em São Paulo, e copie o endereço com *connection pooling*.
2. No GitHub, crie uma chave *fine-grained* só com **Contents: Read-only** e só nos repositórios dos apps.
3. Na Vercel, importe este repositório com **Root Directory** = `server` e preencha as variáveis:

| Variável | Para que serve |
|---|---|
| `DATABASE_URL` | Endereço do banco no Neon. As tabelas são criadas a cada publicação. |
| `GITHUB_TOKEN` | Chave que lê as releases. Fica só no servidor, nunca no launcher. |
| `SETUP_CODE` | Código inventado por você, pedido uma única vez para criar a conta do dono. |

A chave do GitHub vence na data escolhida ao criá-la. Quando isso acontecer, o painel mostra o aviso em cada app, e as versões já lidas continuam no catálogo, mas os downloads param até trocar a chave.

### 2. Launcher

```powershell
cd launcher
npm install
npm start
```

`npm run dist` gera o instalador em `launcher/dist`. Se der erro de arquivo não encontrado em `StdUtils.nsh`, mova o projeto para um caminho mais curto, como `C:\projetos\NextApps`.

### Publicar um app

1. No painel, abra **Apps → Editar** e informe o **repositório** (`dono/nome`). Só o dono do NextApps pode fazer isso.
2. No GitHub, crie uma **release** com tag no formato `v1.0.0` e anexe:
   - um `.exe` que abre sem instalar (portátil); ou
   - um `.zip` com a pasta do app, informando no painel qual arquivo abre o programa; ou
   - um **instalador** `.exe` (veja abaixo).
3. Marque como **pre-release** para enviar só a quem recebe beta.

Commit sozinho não vira versão: o que conta é a release. Sistemas web não têm versão: preencha o **Link**.

### Apps com instalador

Em **Editar**, escolha o tipo **Instalador** e preencha:

| Campo | Exemplo (Conversor DAV) | Para que serve |
|---|---|---|
| Nome no Windows | `Conversor DAV para MP4` | Igual ao de Configurações → Aplicativos instalados. É por ele que o launcher acha o programa. |
| Opções para instalar sem perguntas | `/S` | `/S` em geral para NSIS, `/VERYSILENT` para Inno Setup. Vazio abre o assistente. |

- O launcher executa o instalador, confere no Windows se o programa apareceu e usa o desinstalador dele para remover.
- Programas que já estavam instalados são reconhecidos, e mudanças feitas fora do launcher são percebidas.
- Para voltar de versão, instale a versão antiga pela lista em **Mais opções**. Isso depende de o instalador aceitar.
- Se o instalador exigir administrador, o Windows pede a confirmação. Nesses casos, prefira **Avisar e a pessoa atualiza**.
- `.msi` ainda não é aceito.

### Consultas e cache

- O launcher consulta o servidor **no máximo 3 vezes por dia** (a cada 8 horas). Abrir o app de novo usa o catálogo guardado no computador.
- O servidor lê o GitHub **no máximo 3 vezes por dia por app** e guarda as versões no banco.
- **Verificar atualizações agora**, no launcher, ou **Verificar no GitHub**, no painel, consulta na hora. O GitHub é lido no máximo uma vez por minuto.
- Sem apertar o botão, uma versão nova pode levar até 16 horas para aparecer: 8 do servidor mais 8 do launcher.
- O instalador vai do GitHub direto para a máquina, com o hash conferido, sem passar pela Vercel.

Cada versão fica em uma pasta própria, e uma atualização troca de pasta. Por isso o app deve gravar seus dados em `%APPDATA%`, e não ao lado do `.exe`.

### Testes

`npm test` dentro de `server` e de `launcher`.

### Estrutura

- `server/`: API em uma única função da Vercel, banco Postgres e painel de administração.
- `launcher/`: app Electron. As regras de instalação ficam em `src/core.js`, separadas da interface.
- `design/`: identidade visual em preto e branco, com fonte, estilos e os logos dos apps. Veja [design/README.md](design/README.md).

---

## A ideia

Hoje os apps internos ficam espalhados: um `.exe` enviado pelo WhatsApp, outro numa pasta da rede, outro num link da Vercel. Ninguém sabe qual versão cada máquina está rodando, e atualizar significa ir de computador em computador.

O NextApps resolve isso com um único launcher instalado em cada máquina:

1. O usuário abre o NextApps e entra na sua **organização**.
2. Vê a lista de **apps disponíveis** para aquela organização (ou para o seu grupo dentro dela).
3. Clica em **Instalar**. O download é **direto**, sem passar por loja, site ou link externo.
4. A partir daí o launcher **controla tudo**: sabe a versão instalada, avisa e aplica atualizações, permite voltar de versão e desinstalar.

### Conceitos

| Conceito | O que é |
|---|---|
| **Organização** | Uma empresa ou time. Tem seu próprio catálogo de apps e seus próprios membros. |
| **Grupo** | Um subconjunto dentro da organização (ex.: TI, RH, Atendimento, Expedição). Controla quem vê quais apps. |
| **App** | Um programa publicado no catálogo, com nome, ícone, descrição e histórico de versões. |
| **Versão / Release** | Um pacote publicado de um app (`1.0.0`, `1.1.0`...), com notas de versão e arquivo para download. |
| **Canal** | `estável` ou `beta`, para testar uma versão com poucas máquinas antes de liberar para todos. |

### O que o launcher controla

- **Download direto** do pacote do app, com barra de progresso e verificação de integridade (hash).
- **Instalação e desinstalação** sem o usuário precisar procurar o instalador.
- **Versão instalada** de cada app em cada máquina.
- **Atualizações**: verifica novas versões, notifica e atualiza (automático ou com confirmação, conforme a regra da organização).
- **Rollback**: voltar para a versão anterior se algo der errado.
- **Atalhos e abertura**: abrir o app pelo próprio launcher.
- **Inventário**: o administrador vê quais máquinas têm qual app e em qual versão.

### Papéis

- **Administrador da organização**: publica apps e versões, cria grupos, define quem acessa o quê.
- **Membro**: instala e usa os apps liberados para ele.

---

## Primeira organização: Magistral Prime Fórmulas

A primeira organização cadastrada no NextApps será a **Magistral Prime Fórmulas**. Ao entrar nela, o usuário verá o catálogo de apps feitos para a empresa.

### Possíveis apps para o catálogo

Levantamento dos projetos já desenvolvidos ou em andamento para a empresa. Alguns são apps de desktop e entram direto no launcher. Outros são sistemas web e podem aparecer no catálogo como atalho ou ganhar uma versão desktop.

#### Suporte e TI

| App | Descrição |
|---|---|
| **Prime Help** | Aplicativo de suporte da empresa. |
| **ConnectPrime** | Rastreamento e bloqueio de sites na rede da empresa. |
| **Gerenciador de impressoras em rede** | Instalação e gestão das impressoras da rede. |
| **Acesso Remoto FCerta** | Acesso remoto ao sistema FCerta. |
| **PrimePhone** | Telefonia da empresa. Substitui a integração VoIP com o MicroSIP. |
| **Configuração do Windows Server** | Scripts e ferramentas do servidor com usuários centralizados. |

#### Inventário e equipamentos

| App | Descrição |
|---|---|
| **Gestão de equipamentos com etiquetas** | Cadastro de equipamentos com etiquetas e histórico de mudanças. |
| **Tabela de periféricos por localização** | Inventário de periféricos por setor ou local. |
| **Gestor de celulares** | Controle dos aparelhos celulares da empresa. |

#### Câmeras e segurança

| App | Descrição |
|---|---|
| **Conversor DAV para MP4** | Converte gravações `.dav` das câmeras para `.mp4` pelo menu de contexto do Windows. |

#### Administrativo e operação

| App | Descrição |
|---|---|
| **Gerador de recibos** | Geração automática de recibos com empresa, CNPJ e valor por extenso. |
| **Prime Cadastro** | Sistema de cadastro da empresa. |
| **Prime Visita** | Sistema de visitas. |

---

## Próximos passos

- [x] Definir a stack do launcher e do servidor de catálogo.
- [x] Modelar organizações, grupos, apps e versões.
- [x] Implementar download direto, instalação, atualização, rollback e desinstalação.
- [x] Inventário de máquinas e canal beta.
- [x] Identidade visual e logo de cada app.
- [ ] Aplicar a identidade visual nos apps da empresa.
- [x] Ler as versões do GitHub Releases, com cache e poucas consultas.
- [ ] Publicar na Vercel e ligar os primeiros apps às releases.
- [ ] Atualização automática do próprio launcher.
- [ ] Iniciar o launcher junto com o Windows.
- [x] Suporte a apps com instalador `.exe`.
- [ ] Suporte a `.msi` e a extensões de navegador.
- [ ] Assinatura digital do instalador, para o Windows não exibir alerta.
