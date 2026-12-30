# Socorro TCC · painel local

Um painel que roda no seu computador (http://localhost:4500) para tocar o Socorro TCC num lugar só:

- **Conversas**: todas as conversas do WhatsApp em duas colunas (lista e mensagens), atualizando sozinha. Dá para
  responder, aprovar rascunhos e parar ou devolver o bot em cada contato. Só aparecem as mensagens recebidas depois de conectar.
- **WhatsApp**: liga o bot de triagem (QR code na tela), mostra as conversas, deixa você responder pelo
  painel e assumir ou devolver um contato para o bot. Cada triagem concluída vira cliente + pedido, com
  a ficha, o resumo, a urgência, a origem (`ref` da landing page) e os arquivos que a pessoa mandou.
- **Pedidos**: quadro com as etapas Lead → Orçamento enviado → Pagamento registrado → Em andamento →
  Entregue → Em revisão → Concluído (ou Perdido). Em cada pedido: pagamentos (sinal, parcela, integral,
  reembolso), entregas, revisões, reclamações e anotações. Tudo entra no histórico do cliente.
- **Financeiro**: recebido por mês, quem ainda deve, últimos meses.
- **Agenda de posts**: Instagram (Reels), TikTok e YouTube Shorts. Publica na hora marcada nas redes
  conectadas; nas outras, vira lembrete (no painel e no seu WhatsApp) com legenda para copiar.
- **Área de trabalho do pedido**: pasta no seu computador (`cliente`, `modelos`, `trabalho`, `entregas`),
  modelos e manuais da instituição (da biblioteca em `materiais/`), revistas para artigo, checklist ABNT
  (NBR 14724, 10520, 6023) e parecer no formato banca com nota por critério, que vira página para PDF.
- **Fontes** (dentro da área de trabalho): confere se cada referência do trabalho existe (Crossref,
  OpenAlex, Open Library, Google Livros, DOI e ISBN), aponta o que diverge e os erros de forma da NBR 6023, cruza as
  citações do texto com a lista e pesquisa fontes confiáveis (revisão por pares, DOI, SciELO, DOAJ,
  citações; retratadas nunca). As escolhidas viram `entregas/fontes-sugeridas.docx`. O Google Acadêmico
  não tem API: cada item tem um link que abre a busca no navegador.
- **Medidor de IA** (avulso, fora dos pedidos): cola um texto ou escolhe um .docx e o detector Binoculars,
  que roda no seu computador (`detector-ia/`, Python), marca os trechos parecidos com texto de IA. Não guarda
  nada e não entra no fluxo dos pedidos. É só alerta: no teste em português, o limiar de alerta errou em 1% dos
  textos humanos e pegou cerca de metade dos textos de IA.
- **Travas do WhatsApp**: horário de envio, pausa geral, limites por dia e por contato e 20 a 45 minutos entre
  as primeiras mensagens para quem nunca escreveu. Valem para o bot e para o Claude Code; o que você escreve
  sai na hora. Rascunhos do Claude Code esperam sua aprovação na mesma aba.
- **Conexões**: quem faz a triagem no WhatsApp (roteiro sem IA ou desligado) e a chave do Claude Code. O painel
  não usa outras IAs: revisão de texto e sugestão de resposta são feitas pelo Claude Code, com você junto.
- **Redes e métricas**: seguidores e números dos últimos posts de cada rede, e um campo para anotar o
  resultado de cada post à mão (útil para o teste A/B dos Reels).

Nada fica na nuvem: o banco é um arquivo SQLite em `painel/dados/painel.db` (fora do git).

## Rodar

Precisa do Node 22 (22.13 ou mais novo; o SQLite já vem dentro dele, não instala banco nenhum).

```powershell
cd C:\dev\socorro-tcc-painel
npm run instalar      # só na primeira vez (instala o bot e o painel)
npm run painel        # abre o painel em http://localhost:4500
```

Ou, dentro desta pasta: `npm start` (com WhatsApp) e `npm run sem-whatsapp` (sem conectar).
Para parar: `Ctrl+C` no terminal. A agenda de posts e o bot só funcionam com o painel aberto.

Configuração:

- `bot-whatsapp/.env`: `DONO_WHATSAPP` (seu WhatsApp pessoal, que recebe resumos e lembretes). O painel
  lê esse arquivo. Não precisa de chave de IA.
- `painel/.env` (copie de `.env.example`): porta e as chaves do TikTok e do YouTube, se for usar.

Primeira conexão do WhatsApp: abra a aba **WhatsApp** no painel e leia o QR com o celular do número do
Socorro TCC (Aparelhos conectados → Conectar um aparelho). A sessão fica em `bot-whatsapp/.sessao` e
reconecta sozinha. **Não rode o bot sozinho (`npm start` em bot-whatsapp) e o painel ao mesmo tempo**:
seriam dois aparelhos com a mesma sessão. Se o bot ficar numa VPS, abra o painel com
`npm run sem-whatsapp`; ele continua importando as fichas de `bot-whatsapp/dados` quando essa pasta
estiver sincronizada.

Backup: botão "Baixar backup do banco" no menu, ou copie `painel/dados/painel.db` com o painel fechado.

## Redes sociais: o que cada uma exige (sem enrolação)

As três só liberam publicação e métricas pela API oficial para **contas profissionais** e por meio de
**um app de desenvolvedor seu** em cada plataforma. Sem nada disso, o painel funciona do mesmo jeito: a
agenda vira lembrete e você anota os números à mão.

### Instagram (API com login do Instagram)

1. No app do Instagram: Configurações → Tipo de conta → mudar para **profissional** (Criador ou Empresa).
2. Em [developers.facebook.com](https://developers.facebook.com), crie um app do tipo **Empresa** e
   adicione o produto **Instagram** → *API setup with Instagram login*.
3. Em *Funções do app* → *Testadores do Instagram*, adicione a conta do Socorro TCC e aceite o convite
   no Instagram (Configurações → Apps e sites → Convites de testador).
4. Em *Generate access tokens*, gere o token da conta e cole na tela **Redes e métricas**.

Com o app em modo de desenvolvimento e você como testador, não precisa de análise do app (App Review),
porque só a sua conta usa. O token vale 60 dias e o painel renova sozinho enquanto estiver aberto.

Limites da Meta: **Reels** sobem direto do computador (upload retomável). **Imagem** só a partir de uma
URL pública em JPEG; sem `PAINEL_URL_PUBLICA_MIDIA`, post de imagem vira lembrete. Até 100 posts por 24 h.

### TikTok (Login Kit + Content Posting API)

1. Em [developers.tiktok.com](https://developers.tiktok.com), crie um app e adicione **Login Kit**
   (plataforma *Desktop*) e **Content Posting API**.
2. URL de retorno: `http://localhost:4500/oauth/tiktok/callback/` (o TikTok aceita localhost no Desktop).
3. Escopos: `user.info.basic`, `user.info.stats`, `video.list`, `video.upload`.
4. Copie Client key e Client secret para `painel/.env`, reinicie e clique em **Conectar TikTok**.

Enquanto o app **não passar pela auditoria do TikTok**, o que for publicado direto pela API fica
**privado**. Por isso o padrão é `TIKTOK_MODO=rascunho`: o vídeo vai para a caixa de entrada do app do
TikTok, você abre, ajusta som e capa e publica normalmente. Para publicação direta, peça a auditoria,
adicione o escopo `video.publish` e mude para `TIKTOK_MODO=direto`. O token dura 24 h e renova sozinho.

### YouTube Shorts (YouTube Data API v3)

1. Em [console.cloud.google.com](https://console.cloud.google.com), crie um projeto e ative a
   **YouTube Data API v3**.
2. *Tela de consentimento OAuth*: tipo Externo, deixe **em teste** e adicione o seu e-mail como usuário de teste.
3. *Credenciais* → *Criar ID do cliente OAuth* → tipo **App para computador**.
4. Copie o ID e a chave secreta para `painel/.env`, reinicie e clique em **Conectar YouTube**. O Google
   avisa "app não verificado": clique em *Avançado* → *continuar* (o app é seu).

Pela política do YouTube, vídeos enviados por projetos de API **não auditados** ficam **privados**. O
painel envia e você troca para *Público* no YouTube Studio. Para sair disso, peça a auditoria de
conformidade da API. Short = vídeo vertical de até 3 minutos; o painel põe `#Shorts` no título se faltar.
Cota padrão: 100 envios por dia por projeto.

Em modo de teste, o Google pode pedir para conectar de novo a cada 7 dias (o token de renovação expira).
Se a conexão cair, é só clicar em **Conectar YouTube** de novo.

### E as outras (Facebook, Kwai, LinkedIn…)?

Ficaram de fora para manter simples. Se um dia quiser muitas redes sem criar um app em cada uma, a
alternativa é um agendador pronto como o Postiz (código aberto, roda em Docker), e o painel continua
cuidando de WhatsApp e pedidos.

## Claude Code no painel

O Claude Code conversa com o painel por um conector MCP (`.mcp.json` na raiz) e pela API local
`/api/v1`. Em **Conexões → Claude Code**, clique em "Criar chave": ela é salva em
`painel/dados/chave-claude-code.txt` e o conector lê sozinho. Com o painel aberto, abra o Claude Code na
pasta do repositório e peça, por exemplo: "veja as conversas sem resposta e me sugira respostas" ou
"faça a auditoria do pedido 12". As skills em `.claude/skills/` explicam como ele deve trabalhar.

Uso **acompanhado**: você pede, ele faz, você confere. Respostas sugeridas viram rascunho que você
aprova na ficha do cliente. Deixar a assinatura do Claude respondendo clientes sozinha 24 h não é
permitido pelos termos da Anthropic; com ele fechado, quem responde é o roteiro de
perguntas do bot.

## Segurança e LGPD

- O painel só escuta em `127.0.0.1`: outro computador da rede não abre. Mudanças exigem um cabeçalho
  próprio (bloqueia sites maliciosos tentando mexer no painel pelo seu navegador) e só os endereços
  `localhost`/`127.0.0.1` são aceitos.
- Segredos só em `.env` (fora do git) e no banco local; tokens das redes ficam cifrados
  (AES-256-GCM) e a chave do Claude Code fica só como hash.
- O que o Claude Code lê pelo conector (conversas, textos) vai para a Anthropic, conforme a sua conta do Claude.
- "Apagar dados (LGPD)" na ficha do cliente remove cliente, pedidos, pagamentos, histórico e mensagens
  do painel. A ficha e os arquivos do bot ficam em `bot-whatsapp/dados` e precisam ser apagados à mão.

## Arquivos

```
src/servidor.ts       servidor HTTP, rotas da API e proteções
src/db.ts             banco SQLite (node:sqlite) e migrações
src/negocio.ts        regras: clientes, pedidos, pagamentos, entregas, revisões, reclamações
src/whatsapp.ts       liga o bot de ../bot-whatsapp e transforma conversas em clientes e pedidos
src/travas.ts         travas de envio do WhatsApp e modo da triagem
src/api-v1.ts         API do Claude Code (/api/v1) e rascunhos de resposta
src/mcp.ts            conector MCP que o Claude Code usa (npm run mcp)
src/trabalho.ts       área de trabalho: pastas, modelos, checklist e parecer
src/medidor-ia.ts     medidor de IA avulso: trechos, limiares e o processo do detector (Python)
src/fontes/           checagem e pesquisa de fontes: bases.ts (Crossref, OpenAlex, Open Library),
                      abnt.ts (NBR 6023, citações), docx.ts (lê e grava .docx), index.ts
src/baixar-modelos.ts baixa os PDFs da biblioteca de modelos (npm run baixar-modelos)
src/redes/            instagram.ts, tiktok.ts, youtube.ts e agenda.ts (posts, publicação, métricas)
public/               a interface (HTML, CSS e JavaScript puro, sem build)
test/fluxo.test.ts    testes (npm run testar): pedidos, WhatsApp, chaves, área de trabalho, /api/v1
test/whatsapp.test.ts conversas simuladas com canal falso: roteiro, travas, áudio, envio
test/fontes.test.ts   checagem e pesquisa de fontes com as bases simuladas (sem internet)
test/medidor-ia.test.ts medidor de IA com um detector simulado (sem internet e sem Python)
../detector-ia/       detector.py (Binoculars com Qwen2.5-1.5B) e requirements.txt; o painel abre sozinho
```

O que **não** foi testado de verdade (precisa das suas contas): a leitura do QR com o WhatsApp, a
publicação e as métricas em cada rede e as consultas reais ao Crossref, OpenAlex e Open Library (os testes usam respostas simuladas). O resto (fluxo de pedidos,
importação das fichas do bot, agenda virando lembrete, área de trabalho, conector MCP, telas) foi testado.
