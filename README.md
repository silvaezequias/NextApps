# NextApps

**NextApps** é um launcher de aplicativos organizado por **organizações** e **grupos**. Cada organização tem o seu catálogo de apps, e o NextApps cuida do ciclo de vida completo de cada app instalado: download, instalação, versão, atualizações e remoção.

> Status: primeira versão funcional (0.1.0), com servidor, painel de administração e launcher para Windows.

## Como rodar

Precisa do [Node.js](https://nodejs.org) 24 ou mais novo.

### 1. Servidor e painel

```powershell
cd server
npm start
```

Abra http://localhost:4600. No primeiro acesso, o painel pede o código que aparece na janela do servidor e cria a conta do dono, a organização **Magistral Prime Fórmulas** e os apps listados abaixo, ainda sem versão publicada.

| Variável | Padrão | Para que serve |
|---|---|---|
| `HOST` | `127.0.0.1` | Use `0.0.0.0` para as outras máquinas da rede acessarem. |
| `PORT` | `4600` | Porta do servidor. |
| `DATA_DIR` | `server/data` | Banco de dados e arquivos dos apps. **Faça backup desta pasta.** |

O servidor fala HTTP. Dentro da rede local isso funciona, mas as senhas e os programas trafegam sem criptografia. Para acesso pela internet, coloque-o atrás de HTTPS: o launcher recusa HTTP fora da rede local.

### 2. Launcher

```powershell
cd launcher
npm install
npm start
```

`npm run dist` gera o instalador em `launcher/dist`. Se der erro de arquivo não encontrado em `StdUtils.nsh`, mova o projeto para um caminho mais curto, como `C:\projetos\NextApps`.

### Publicar um app

No painel, abra **Apps → Versões** e envie:

- um `.exe` que abre sem instalar (portátil); ou
- um `.zip` com a pasta do app, informando qual arquivo abre o programa.

Sistemas web não têm versão: preencha o **Link** em **Editar**. Lá também dá para trocar o logo do app.

Cada versão fica em uma pasta própria, e uma atualização troca de pasta. Por isso o app deve gravar seus dados em `%APPDATA%`, e não ao lado do `.exe`.

### Testes

`npm test` dentro de `server` e de `launcher`.

### Estrutura

- `server/`: API, banco SQLite e painel de administração, sem dependências externas.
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
| **Gerenciamento centralizado (Acessos)** | Painel central dos dispositivos da empresa e das contas conectadas em cada um. |
| **Gerenciador de impressoras em rede** | Instalação e gestão das impressoras da rede. |
| **Gerenciador de senhas com admin** | Cofre de senhas com painel de administração e extensão de navegador. |
| **Acesso Remoto FCerta** | Acesso remoto ao sistema FCerta. |
| **Copiar AnyDesk** | Extensão para copiar IDs do AnyDesk recebidos em mensagens e fotos. |
| **Integração VoIP / MicroSIP** | Ferramentas de telefonia VoIP com o MicroSIP. |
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
| **Visualizador de câmeras Intelbras** | Aplicação leve para ver as câmeras. |
| **Conversor DAV para MP4** | Converte gravações `.dav` das câmeras para `.mp4` pelo menu de contexto do Windows. |

#### Administrativo e operação

| App | Descrição |
|---|---|
| **Gerador de recibos** | Geração automática de recibos com empresa, CNPJ e valor por extenso. |
| **Servidor de comprovantes** | Painel de gerenciamento dos comprovantes. |
| **Prime Cadastro** | Sistema de cadastro da empresa. |
| **Prime Visita** | Sistema de visitas. |
| **PDF para Excel** | Converte relatórios em PDF para planilhas com filtros. |
| **Organizador de planilhas** | Organiza planilhas por categoria. |
| **Categorização de chats do WhatsApp** | Extensão que organiza as conversas do WhatsApp Web por categoria. |
| **Ferramentas legadas** | Ferramentas antigas da empresa em análise para migração. |

---

## Próximos passos

- [x] Definir a stack do launcher e do servidor de catálogo.
- [x] Modelar organizações, grupos, apps e versões.
- [x] Implementar download direto, instalação, atualização, rollback e desinstalação.
- [x] Inventário de máquinas e canal beta.
- [x] Identidade visual e logo de cada app.
- [ ] Aplicar a identidade visual nos apps da empresa.
- [ ] Escolher a máquina do servidor e publicar os primeiros apps.
- [ ] Atualização automática do próprio launcher.
- [ ] Iniciar o launcher junto com o Windows.
- [ ] Suporte a apps com instalador tradicional (`.msi` e setup) e a extensões de navegador.
- [ ] Assinatura digital do instalador, para o Windows não exibir alerta.
