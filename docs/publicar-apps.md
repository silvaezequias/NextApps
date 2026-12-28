# Publicar apps no NextApps

## Publicar um app

1. No painel, abra **Apps → Editar** e informe o **repositório** (`dono/nome`). Só o dono do NextApps pode fazer isso.
2. No GitHub, crie uma **release** com tag no formato `v1.0.0` e anexe:
   - um `.exe` que abre sem instalar (portátil); ou
   - um `.zip` com a pasta do app, informando no painel qual arquivo abre o programa; ou
   - um **instalador** `.exe` (veja abaixo).
3. Marque como **pre-release** para enviar só a quem recebe beta.

Commit sozinho não vira versão: o que conta é a release. Sistemas web não têm versão: preencha o **Link**.

## Apps que rodam uma vez só

Em **Editar → Botão principal no launcher**, escolha o que aparece para quem ainda não tem o app:

| Opção | O que acontece |
|---|---|
| **Instalar** (padrão) | O app fica no computador e recebe atualizações. |
| **Rodar uma vez** | O launcher baixa a versão mais nova, abre o app e apaga os arquivos dele quando ele é fechado. |

- Vale só para apps portáteis (`.exe` ou `.zip`).
- O que o próprio app gravar em outras pastas não é apagado.
- Computadores com o NextApps anterior ao 0.3.0 continuam mostrando **Instalar** até se atualizarem.

## Apps com instalador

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

## Consultas e cache

- O launcher consulta o servidor **no máximo 3 vezes por dia** (a cada 8 horas). Abrir o app de novo usa o catálogo guardado no computador.
- O servidor lê o GitHub **no máximo 3 vezes por dia por app** e guarda as versões no banco.
- **Verificar atualizações agora**, no launcher, ou **Verificar no GitHub**, no painel, consulta na hora. O GitHub é lido no máximo uma vez por minuto.
- Sem apertar o botão, uma versão nova pode levar até 16 horas para aparecer: 8 do servidor mais 8 do launcher.
- O instalador vai do GitHub direto para a máquina, com o hash conferido, sem passar pela Vercel.

Cada versão fica em uma pasta própria, e uma atualização troca de pasta. Por isso o app deve gravar seus dados em `%APPDATA%`, e não ao lado do `.exe`.

## Atualização automática

Os apps instalados se atualizam sozinhos quando o launcher encontra uma versão nova, e mostram **Atualizado** quando estão na mais recente. Para só avisar, escolha **Avisar e a pessoa atualiza** em **Editar → Atualizações**.

- Quem voltou de propósito para uma versão anterior fica nela até sair outra mais nova.
- Instaladores sem as opções para instalar sem perguntas não são atualizados sozinhos, porque abririam o assistente na tela. Preencha esse campo para incluí-los.

## Chave do GitHub vencida

A chave vence na data escolhida ao criá-la. Quando isso acontecer, o painel mostra o aviso em cada app, e as versões já lidas continuam no catálogo, mas os downloads param até trocar a chave.

## Lançar uma versão do NextApps

O NextApps se atualiza pelas releases deste repositório. Precisa do [Node.js](https://nodejs.org) 24 ou mais novo.

1. Aumente `version` em `launcher/package.json` (ex.: `0.2.0`).
2. Gere o instalador, que sai em `launcher/dist`:

   ```powershell
   cd launcher
   npm install
   npm run dist
   ```

3. Crie a release com a mesma versão na tag (`v0.2.0`) e anexe o `NextApps-Setup-0.2.0.exe`, sem mudar o nome.

- Cada computador baixa a versão nova em segundo plano e confere o hash. A troca acontece quando a janela do NextApps está fechada, ou na hora pelo botão **Atualizar agora**.
- Marque como **pre-release** para testar antes só com quem recebe beta.
- O NextApps nunca volta sozinho para uma versão anterior. Para corrigir uma versão com defeito, lance outra com número maior.
- Se a troca falhar, a nova tentativa automática é no dia seguinte.
- O painel mostra a versão do NextApps de cada computador em **Máquinas**.
- Se der erro em `StdUtils.nsh` ao gerar, mova o projeto para um caminho mais curto, como `C:\projetos\NextApps`.
