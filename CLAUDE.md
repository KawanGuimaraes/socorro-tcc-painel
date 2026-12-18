# Socorro TCC: painel local

Este arquivo orienta o Claude Code neste repositório. Leia inteiro antes de mexer em qualquer coisa.

## O que é

O painel é o ambiente de trabalho do Socorro TCC e roda **só no computador do Kawan**
(http://localhost:4500). O site público (landing page) fica em outro repositório,
`KawanGuimaraes/socorro-tcc`, e serve só para o cliente encontrar a gente e chamar no WhatsApp.

Aqui ficam:

- `painel/`: servidor Node 22 + SQLite (`node:sqlite`) + interface em HTML/CSS/JS puro, sem build.
  Pedidos, clientes, pagamentos, entregas, revisões, reclamações, agenda de posts, redes, Conexões e a
  área de trabalho de cada pedido (arquivos, modelos da instituição, checklist ABNT, parecer banca) e o
  auxiliar de escrita (`#/escrita`: checagem rápida sem IA, forma, clareza e reescrita, sempre com aceite do Kawan).
  Na área de trabalho, a tela Fontes (`#/fontes/<id>`) checa as referências no Crossref, OpenAlex e Open Library
  e pesquisa fontes para sugerir. Referência que a base não tem nunca é inventada; o Google Acadêmico entra só como link.
  A tela IA e edital (`#/ia/<id>`) guarda as regras do edital sobre IA e roda a medição do detector
  (com registro e declaração de uso opcionais, só à mão; o auxiliar de escrita não registra nada) (`detector-ia/`, Binoculars local). Detector é só alerta, nunca prova
  nem porcentagem, e nunca se reescreve texto para "passar" no detector.
- `bot-whatsapp/`: bot de triagem (Baileys). O painel liga o bot e mostra o QR; não rode os dois juntos.
- `materiais/`: só os índices (`indice.csv`/`indice.md`) vão para o git. Os PDFs ficam em
  `materiais/biblioteca-modelos/arquivos/` (fora do git): `npm run baixar-modelos` baixa os que têm link.
- `.mcp.json` + `painel/src/mcp.ts`: conector MCP que dá ao Claude Code as ferramentas do painel.
- `.claude/skills/`: `operar-painel`, `auditoria-banca`, `revisao-abnt`, `checagem-fontes`.

## Regras da marca (obrigatórias)

1. Nome: "Socorro TCC".
2. **Nunca dar a entender que escrevemos o trabalho pelo cliente.** O serviço é auditoria no formato de
   banca, apoio na escrita (retorno capítulo a capítulo), revisão ABNT e formatação, folha de rosto e
   ficha catalográfica, slides e ensaio para a defesa. Frase-guia: "você escreve, a gente orienta".
3. Português do Brasil em todo texto visível, nos commits e na documentação.
4. Sem depoimentos, números ou casos inventados.
5. Não prometer nota, aprovação nem prazo fixo. Preço e prazo quem combina é o Kawan.
6. A palavra final é sempre do orientador e da instituição.

## Claude Code e o painel

- Uso **acompanhado**: o Kawan pede, você faz, ele confere. Não crie laço, agendamento, serviço ou script
  que use a assinatura do Claude para responder clientes sozinho (os termos da Anthropic não permitem).
  Atendimento automático é o bot, com a IA configurada em Conexões (chave de API própria).
- Para responder cliente, prefira rascunho (`criar_rascunho`); o Kawan aprova na ficha.
- Arquivos do cliente em `painel/dados/pedidos/<id>-<nome>/cliente/` nunca são alterados; trabalhe em
  `trabalho/` e entregue em `entregas/`.
- Se as ferramentas MCP não aparecerem: o painel precisa estar aberto (`npm run painel`) e a chave criada
  em Conexões → Claude Code (fica em `painel/dados/chave-claude-code.txt`).

## Segurança

- O servidor só escuta em 127.0.0.1, confere o Host e exige `x-painel: 1` nas mudanças. `/api/v1` exige
  `Authorization: Bearer stcc_…` (guardada só como hash). Não afrouxe isso.
- Todo texto vindo de cliente passa por `esc()` na interface.
- Chaves de IA e tokens das redes ficam cifrados no banco (AES-256-GCM); nada de segredo em arquivo
  versionado.
- **Não comite** `.env`, `painel/dados/`, `bot-whatsapp/dados/`, `bot-whatsapp/.sessao/` nem os PDFs de
  `materiais/`. São dados de clientes ou arquivos pesados.

## Como trabalhar

- Node 22.13+ e npm. `npm run instalar` na primeira vez; `npm run testar` antes de cada commit
  (testes + typecheck do painel e do bot).
- Mostre o plano antes de etapas grandes e espere o "ok" do Kawan.
- Não publique nada nas redes, não mande WhatsApp e não crie contas sem o Kawan pedir.

## Pendências (perguntar ao Kawan, nunca inventar)

- Número do WhatsApp do Socorro TCC e o `DONO_WHATSAPP` (pessoal) no `bot-whatsapp/.env`.
- Qual IA usar na triagem (Gemini grátis para testar; Claude/Anthropic depois) ou ficar no roteiro.
- Apps de desenvolvedor do Instagram, TikTok e Google (YouTube), se ele quiser publicar pelo painel.
