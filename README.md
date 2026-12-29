# StudioViral

Agenda, gera e publica carrosséis no Instagram, com um painel que roda no seu computador.

**Este sistema é grátis. Em troca, siga quem fez:**

- X (Twitter): [@playerdev420](https://x.com/playerdev420)
- Instagram: [@correainfo](https://www.instagram.com/correainfo/)

Na primeira vez que você abrir o painel, ele pede os dois e libera a entrada depois que você abrir os perfis.
O sistema não confere se você seguiu: vale a sua palavra.

## O que faz

- **Gera carrosséis** de 4 a 10 slides a partir de um tema, com as cores, as fontes e as imagens da sua conta. O texto é escrito pelo Claude.
- **Cronograma** mensal: grade fixa por dia da semana, postagens avulsas e arrastar para mudar o dia.
- **Chat** para pedir uma postagem conversando.
- **Publica sozinho** no Instagram no horário, ou só gera para você conferir (modo ensaio).
- **Números** da conta e dos posts.
- **Importa vídeo pronto** (MP4) para publicar como Reel.

**O que não faz:** esta versão não cria Reel nem vídeo. Vídeo só entra pronto, por "Importar vídeo".

## O que você precisa

| Item | Para quê | Custo |
|---|---|---|
| Windows 10 ou 11 | o gerador de carrosséis só foi feito para Windows | |
| [Node.js 24](https://nodejs.org) ou mais novo | rodar o sistema | grátis |
| [Git](https://git-scm.com/download/win) | baixar o código | grátis |
| [PostgreSQL](https://www.postgresql.org/download/windows/) | guardar os dados | grátis |
| [Google Chrome](https://www.google.com/chrome/) | transformar os slides em imagem | grátis |
| [Claude Code](https://code.claude.com/docs) com a conta conectada | escrever os carrosséis | **assinatura paga do Claude** |

Para publicar no Instagram é preciso mais: veja [Ligar o Instagram](#ligar-o-instagram). Sem isso o sistema funciona em modo ensaio: gera tudo e não publica.

## Instalar

Abra o PowerShell e siga na ordem.

**1. Baixe o código e instale as peças**

```powershell
npm install -g pnpm@10
git clone https://github.com/angelolmcorrea/studioviral-free.git
cd studioviral-free
pnpm install
```

**2. Crie os bancos.** Vai pedir a senha que você escolheu ao instalar o PostgreSQL. Troque o `18` pela sua versão.

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -f scripts\criar-bancos-locais.sql
```

**3. Crie a configuração e prepare o sistema**

```powershell
Copy-Item apps\api\.env.example apps\api\.env
pnpm preparar
```

**4. Crie o seu login.** A senha precisa de pelo menos 16 caracteres.

```powershell
pnpm usuario
```

**5. Ligue**

```powershell
pnpm iniciar
```

Abra <http://127.0.0.1:3024> e deixe essa janela aberta: fechar desliga o sistema.

O painel já vem com a conta de exemplo "Minha Conta", em modo ensaio, com três horários por semana.

## Ligar o gerador (worker)

É o programa que escreve e desenha os carrosséis. Sem ele o painel abre, mas nada é gerado.

**1. Gere o token**, em outra janela do PowerShell, na pasta do projeto:

```powershell
pnpm token-worker
```

Aparecem dois valores. O `WORKER_TOKEN_SHA256` vai em `apps\api\.env`. O token vai no arquivo do próximo passo. Não mostre nenhum dos dois a ninguém.

**2. Crie a configuração do worker**

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.studioviral"
Copy-Item apps\worker\.env.example "$env:USERPROFILE\.studioviral\worker.env"
notepad "$env:USERPROFILE\.studioviral\worker.env"
```

Preencha `WORKER_TOKEN` e troque `<usuario>` em `CLAUDE_EXE` pelo seu usuário do Windows. Para achar o caminho certo: `(Get-Command claude).Source`.

**3. Reinicie o painel** (Ctrl+C na janela dele e `pnpm iniciar` de novo) e ligue o worker:

```powershell
pnpm worker
```

No Início, "Worker do PC" deve mudar para **Online**.

**4. Teste:** em Cronograma, clique no `+` de um dia, escreva um tema e agende. Em modo ensaio, a geração começa 2 horas antes do horário.

Para o worker ligar sozinho com o Windows: `powershell -ExecutionPolicy Bypass -File apps\worker\scripts\registrar-tarefa.ps1`. Para um ícone perto do relógio: `registrar-tray.ps1`, na mesma pasta.

## Deixar com a sua cara

Em **Contas**, abra **Perfil** e preencha cores, fontes, público, tom de voz e assuntos proibidos. Você pode enviar logo e fotos de fundo. Sem fotos suas, o sistema busca imagens livres no Wikimedia Commons e põe o crédito na legenda.

Em **Designs** você cria variações com instruções próprias de texto.

## Ligar o Instagram

É a parte mais trabalhosa, e depende da Meta:

1. A conta do Instagram precisa ser **profissional** (criador ou empresa).
2. Crie um app em [developers.facebook.com](https://developers.facebook.com/) com o produto **Instagram** (API com login do Instagram) e gere o token da sua conta, com permissão de publicar conteúdo e ver métricas.
3. A Meta baixa as imagens pela internet, então o sistema precisa de um **endereço público com https**: um servidor ou um túnel (por exemplo, o Cloudflare Tunnel) apontando para a porta 3024. Coloque o endereço em `PUBLIC_BASE_URL`, no `apps\api\.env`, e reinicie.
4. No painel, em **Contas**, use **Adicionar conta do Instagram** e cole o token. A conta de exemplo não recebe token: passe-a para **Desligado**.
5. Preencha o perfil, monte a grade e só então mude o modo.

| Modo | O que acontece |
|---|---|
| Ensaio | gera e mostra, não publica |
| Veto | publica no horário, a não ser que você vete antes |
| Direto | publica no horário |
| Desligado | não gera nem publica |

Comece pelo ensaio. O texto é escrito por IA e pode errar: confira antes de publicar.

TikTok e YouTube são opcionais, servem só para vídeo importado e pedem um app seu em cada um (variáveis no `apps\api\.env`). Sem a auditoria deles, os vídeos saem privados.

## Atualizar

```powershell
git pull
pnpm atualizar
```

Depois reinicie o painel e o worker.

## Problemas comuns

| O que aparece | O que fazer |
|---|---|
| `DATABASE_URL não definido` | falta o `apps\api\.env` (passo 3) |
| `ECONNREFUSED ... 5432` | o PostgreSQL está parado: ligue o serviço dele no Windows |
| Worker "Offline" no painel | o worker não está rodando, ou o token e o sha256 não são do mesmo par |
| `CLAUDE_EXE não existe` | corrija o caminho no `worker.env` |
| Peça falha ao gerar | veja `C:\StudioViral-saida\worker.log`; confira também se o Claude está conectado e dentro do limite da assinatura |

## Segurança

- Senhas e tokens ficam só no seu computador, em arquivos que o Git ignora. Nunca publique o `.env`, o `worker.env` nem a pasta `secrets`.
- O Claude roda sem terminal e só pode ler e escrever na pasta de saída do worker. Ele acessa a internet para pesquisar o tema.
- Por padrão o painel só abre no próprio computador. Se expuser na internet, use https e senha forte.

## Para quem programa

Monorepo pnpm: `apps/api` (Fastify, Postgres e o relógio que agenda e publica), `apps/worker` (gerador) e `apps/web` (React). `deploy/` e `scripts/deploy.sh` são um exemplo de servidor Linux com systemd e Caddy.

```powershell
pnpm --filter @studioviral/api migrate:test
pnpm typecheck
pnpm test
pnpm --filter @studioviral/web e2e
```

Rode o `e2e` com os outros testes parados: usam o mesmo banco. Os testes apagam os dados do banco `studioviral_test`, nunca os do `studioviral_dev`.

## Licença

Código disponível para **uso não comercial**, sob a [PolyForm Noncommercial 1.0.0](LICENSE.md). Você pode usar, estudar e modificar para fins pessoais, de estudo e sem fins lucrativos. **Não pode** vender, oferecer como serviço nem usar para trabalho ou negócio, o que inclui o perfil de uma empresa. Para uso comercial, fale com [@correainfo](https://www.instagram.com/correainfo/).

Não vem com garantia nem suporte.

O visual do painel é baseado no [ZapFlow OS](https://github.com/matheusmongarde/zapflow), de Matheus Mongarde (MIT). Fontes, ícones e demais créditos em [AVISOS-DE-TERCEIROS.md](AVISOS-DE-TERCEIROS.md).
