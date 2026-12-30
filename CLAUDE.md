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
  auxiliar de escrita (`#/escrita`: checagem rápida no painel; forma, clareza e reescrita feitas por você, sempre com aceite do Kawan).
  Na área de trabalho, a tela Fontes (`#/fontes/<id>`) checa as referências no Crossref, OpenAlex e Open Library
  e pesquisa fontes para sugerir. Referência que a base não tem nunca é inventada; o Google Acadêmico entra só como link.
  O Medidor de IA (`#/medidor`) é uma ferramenta avulsa, fora dos pedidos e do fluxo de trabalho: só roda quando o
  Kawan quiser e não guarda nada (`detector-ia/`, Binoculars local). É só alerta, nunca prova nem porcentagem, e
  nunca se reescreve texto para "passar" no detector.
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

## Método de revisão (o do Kawan)

As skills `auditoria-banca`, `revisao-abnt` e `checagem-fontes` trazem o método que o Kawan já usava nos trabalhos
anteriores. Vale para todo pedido:

- **Nada inventado:** nenhum dado, autor, citação, página ou número sem conferir na fonte. O que falta vira pendência ou
  pergunta ao cliente.
- **Um pedido por conversa**, e a auditoria em conversa separada da que revisou o trabalho.
- **Trabalho novo começa pelo plano:** só leitura até o Kawan aprovar.
- **Nunca sobrescrever:** cada versão é um arquivo novo com sufixo, e tudo que mudou sai marcado em verde na versão de
  conferência.
- **Conferir o arquivo final** antes de mostrar: palavras, formatação, páginas do sumário e citações × referências.
- Nas skills e na documentação entram só regras: nome, texto ou dado de cliente nunca vai para o git.

## Claude Code e o painel

- Uso **acompanhado**: o Kawan pede, você faz, ele confere. Não crie laço, agendamento, serviço ou script
  que use a assinatura do Claude para responder clientes sozinho (os termos da Anthropic não permitem).
  O painel não usa nenhuma outra IA (decisão do Kawan em 30/12/2026): não adicione provedor nem chave de IA.
  O único atendimento automático é o roteiro de perguntas do bot, sem IA.
- Para responder cliente, prefira rascunho (`criar_rascunho`); o Kawan aprova na aba WhatsApp ou na ficha.
- As travas (`painel/src/travas.ts`: horário, pausa geral, limites, 20 a 45 min entre primeiras mensagens)
  valem para o bot e para `enviar_whatsapp`. Se vier "Não enviei", não contorne: deixe rascunho e avise.
- Arquivos do cliente em `painel/dados/pedidos/<id>-<nome>/cliente/` nunca são alterados; trabalhe em
  `trabalho/` e entregue em `entregas/`.
- Se as ferramentas MCP não aparecerem: o painel precisa estar aberto (`npm run painel`) e a chave criada
  em Conexões → Claude Code (fica em `painel/dados/chave-claude-code.txt`).

## Segurança

- O servidor só escuta em 127.0.0.1, confere o Host e exige `x-painel: 1` nas mudanças. `/api/v1` exige
  `Authorization: Bearer stcc_…` (guardada só como hash). Não afrouxe isso.
- Todo texto vindo de cliente passa por `esc()` na interface.
- Tokens das redes e chaves das bases de fontes ficam cifrados no banco (AES-256-GCM); nada de segredo em arquivo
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
- Apps de desenvolvedor do Instagram, TikTok e Google (YouTube), se ele quiser publicar pelo painel.
