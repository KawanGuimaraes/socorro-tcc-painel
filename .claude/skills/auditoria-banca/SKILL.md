---
name: auditoria-banca
description: Usar quando o Kawan pedir a auditoria, avaliação ou parecer no formato banca de um pedido do Socorro TCC (TCC, monografia, artigo, dissertação, tese, projeto).
---

# Auditoria no formato banca

Objetivo: ler o trabalho do cliente como uma banca leria e devolver um parecer com nota por critério e
correções priorizadas. **Você orienta; quem escreve é o cliente.** Não reescreva capítulos nem produza
texto novo para ele entregar como seu.

## Passos

1. `area_de_trabalho` do pedido: pegue o caminho da pasta, a ficha da triagem (curso, instituição,
   etapa, normas, preocupações) e o checklist.
2. Leia o arquivo mais recente em `cliente/` (nunca altere essa pasta). Se a instituição tiver manual
   em `modelos/` (ou via `buscar_modelos` + `usar_modelo`), siga o manual antes da ABNT genérica.
3. Avalie de 0 a 10, com comentário curto e concreto, os critérios:
   Problema e objetivos · Fundamentação teórica · Metodologia · Resultados e discussão · Conclusão ·
   Escrita e clareza · Normas (ABNT) e formatação. Peso maior (2) para metodologia e para o que a
   ficha disser que preocupa o cliente; peso 1 para o resto. Para projeto de pesquisa, troque
   "Resultados" por "Cronograma e viabilidade".
4. Liste as correções com prioridade (alta, média, baixa), o local (capítulo/página) e uma sugestão
   do **que** ajustar, não o texto pronto.
5. Mostre o parecer ao Kawan **antes** de registrar. Com o ok, chame `registrar_parecer` e marque os
   itens do checklist que você conferiu com `marcar_checklist`.
6. Não marque entrega nem envie nada ao cliente sem o Kawan pedir.

## Regras

- Não prometa nota nem aprovação: a nota do parecer é uma leitura nossa; a palavra final é do
  orientador e da instituição (o PDF do parecer já diz isso).
- Nada de exemplos, números ou casos inventados como se fossem reais.
- Português do Brasil, tom respeitoso e direto.
