# NextApps

**NextApps** é um launcher de aplicativos organizado por **organizações** e **grupos**. Cada organização tem o seu catálogo de apps, e o NextApps cuida do ciclo de vida completo de cada app instalado: download, instalação, versão, atualizações e remoção.

> Status: ideia e planejamento. Este repositório ainda contém apenas a documentação.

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

- [ ] Definir a stack do launcher (desktop) e do servidor de catálogo.
- [ ] Modelar organizações, grupos, apps e versões.
- [ ] Definir o formato de pacote de cada app e o processo de publicação de versões.
- [ ] Implementar download direto, instalação e atualização.
- [ ] Cadastrar a organização **Magistral Prime Fórmulas** e publicar os primeiros apps.
