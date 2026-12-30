# Socorro TCC · atendimento inicial no WhatsApp

Quando alguém clica em "Falar no WhatsApp" na página do Socorro TCC, o bot faz a triagem com um roteiro
de perguntas, sem IA: cumprimenta, pergunta o que falta para a auditoria, guarda os arquivos que a pessoa manda e, no fim,
manda para o seu WhatsApp pessoal um resumo organizado. Daí em diante a conversa é sua.

## O que ele coleta

Nome · tipo de trabalho e tema · curso e instituição · etapa atual · data de entrega e da defesa ·
normas (ABNT, APA, manual da faculdade) · o que o orientador pediu · serviços desejados · principal
preocupação · arquivo do trabalho (PDF/Word) · e-mail (opcional).

## Como funciona

```
Cliente no WhatsApp ──► número do bot (QR code) ──► este serviço ──► roteiro de perguntas
                                                         │
                                                         ├─► responde o cliente
                                                         ├─► guarda ficha e arquivos em dados/
                                                         └─► manda o resumo para o seu WhatsApp
```

- **Junta mensagens seguidas**: espera alguns segundos (ESPERA_SEGUNDOS) depois da última mensagem antes de responder.
- **Perguntas fixas**, uma por vez (`src/roteiro.ts`); cada resposta vai para um campo da ficha.
- **Passa para você** quando a pessoa pede uma pessoa ou pede para não receber mais mensagens.
- **Ignora respostas automáticas** ("agradecemos sua mensagem…"), para dois robôs não ficarem conversando.
- **Guarda os áudios** em `.ogg` para você ouvir no painel e pede que a pessoa escreva.
- **Encerra a triagem** quando tem o essencial. Depois disso o bot não responde mais aquele contato; só guarda arquivos novos e te avisa.
- **Respeita as travas do painel**: fora do horário, em pausa ou no limite, guarda a mensagem e responde quando liberar (até 24 h; depois disso a conversa vai para você).

### Comandos (do seu WhatsApp pessoal para o número do bot)

- `#assumir 5541999998888` → o bot para de responder esse contato.
- `#bot 5541999998888` → o bot volta a atender esse contato.

## Conexão com o WhatsApp

O padrão é o **mesmo método do Garimpo: Baileys, conectado por QR code** (`CANAL=baileys`). O bot vira um
"aparelho conectado" do número do Socorro TCC, como o WhatsApp Web.

- **Risco:** é uma conexão não oficial. O WhatsApp pode banir o número, principalmente se muita gente
  denunciar ou se o número mandar mensagens para quem não chamou. O bot só **responde** quem chamou,
  espera a pessoa terminar de digitar e mostra "digitando…", o que reduz o risco, mas não zera.
  Use um número só para o Socorro TCC, nunca o seu pessoal.
- **Precisa de uma máquina ligada** (seu computador ou uma VPS). Se ela desligar, o bot para; a sessão
  fica salva em `.sessao/` e reconecta sozinha quando voltar.
- **Você pode responder pelo celular** do número do bot a qualquer momento: assim que você manda uma
  mensagem para um cliente, o bot sai daquela conversa.

Se um dia quiser migrar para a API oficial da Meta (sem risco de banimento), o código já está pronto:
`CANAL=meta` e o passo a passo está no fim deste arquivo. Desde 15/01/2026 a Meta proíbe na API chatbots
de IA de uso geral, mas permite bots de atendimento de um negócio, que é o caso daqui.

### Comandos

Digite no celular do bot, dentro da conversa do cliente, ou mande do seu WhatsApp pessoal (`DONO_WHATSAPP`)
para o número do bot:

- `#assumir` (ou `#assumir 5541999998888`) → o bot para de responder esse contato.
- `#bot` (ou `#bot 5541999998888`) → o bot volta a atender esse contato.

## Rodando

**Jeito recomendado: pelo painel.** Na pasta principal, `npm run painel` liga este bot junto com o painel
local (http://localhost:4500): o QR code aparece na tela, e cada triagem vira cliente e pedido. Veja
`../painel/README.md`. Os comandos abaixo rodam o bot sozinho, sem painel (por exemplo, numa VPS).
Não rode os dois ao mesmo tempo com a mesma sessão.

Precisa de Node 22+.

```bash
npm install
cp .env.example .env   # preencha
npm run simular        # conversa de teste no terminal, sem WhatsApp
npm start              # conecta: na primeira vez, mostra um QR code no terminal
```

Na primeira vez, abra o WhatsApp do número do Socorro TCC → **Aparelhos conectados** → **Conectar um aparelho**
e leia o QR que aparece no terminal. Depois disso ele reconecta sozinho.

Para deixar sempre ligado numa VPS: `npx pm2 start "npm start" --name socorro-tcc`.

As travas de envio (horário, limites, pausa) ficam no painel; rodando o bot sozinho elas não existem.

### Se for migrar para a API oficial da Meta

1. Crie um app em developers.facebook.com → tipo **Empresa** → adicione o produto **WhatsApp**.
2. Em WhatsApp → Configuração da API, adicione o número do Socorro TCC (não pode estar em uso no app comum, salvo com coexistência) e copie o **ID do número** para `META_PHONE_NUMBER_ID`.
3. No Business Manager, crie um **usuário do sistema**, gere um **token permanente** com `whatsapp_business_messaging` e `whatsapp_business_management` e ponha em `META_TOKEN`.
4. Em Configurações do app → Básico, copie a **Chave secreta do app** para `META_APP_SECRET`.
5. Em WhatsApp → Configuração → Webhook: URL `https://SEU-DOMINIO/webhook`, token de verificação = o que você pôs em `META_VERIFY_TOKEN`. Assine o campo **messages**.
6. Na landing page, o botão "Falar no WhatsApp" aponta para `https://wa.me/55DDDNUMERO?text=Oi!%20Quero%20uma%20avalia%C3%A7%C3%A3o`.

**Aviso para o seu número pessoal:** a Meta só deixa o bot mandar texto livre para quem falou com ele
nas últimas 24 h. Para receber os resumos sem falha, mande um "oi" do seu WhatsApp pessoal para o
número do bot uma vez por dia, ou cadastre um modelo de mensagem (utilidade) para o resumo. De qualquer
forma, todo resumo também fica salvo em `dados/resumos/`.

(Esse aviso das 24 h vale só para a Meta. No QR code o resumo chega sempre.)

## Arquivos

```
src/index.ts         ponto de partida (conecta o canal; webhook se for Meta)
src/atendimento.ts   fila por contato, arquivos, resumo para você, comandos
src/roteiro.ts       perguntas da triagem (edite aqui o tom e o que perguntar)
src/regras.ts        resposta automática, pedido para parar e nono dígito
src/canal/meta.ts    WhatsApp Cloud API (opcional)
src/canal/baileys.ts WhatsApp por QR code (padrão, adaptado do Garimpo)
src/simular.ts       simulação no terminal
src/eventos.ts       avisos para o painel (QR, conexão, fichas, mensagens); sozinho, ninguém escuta
```

Dados pessoais e trabalhos de clientes ficam em `dados/`, fora do git. Pela LGPD, apague o que não
precisar mais e diga ao cliente, se perguntar, que o arquivo é usado só para a avaliação.

A conexão com o WhatsApp foi adaptada do [Garimpo](https://github.com/matheusmongarde/garimpo) (MIT). Ver `NOTICE.md`.
