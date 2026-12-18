---
name: revisao-abnt
description: Usar quando o Kawan pedir revisão de normas ABNT, formatação, citações e referências, folha de rosto ou ficha catalográfica de um pedido do Socorro TCC.
---

# Revisão ABNT e formatação

Base: NBR 14724 (trabalhos acadêmicos), NBR 10520 (citações), NBR 6023 (referências) e NBR 6024/6027
(numeração e sumário). Se houver manual da instituição em `modelos/`, ele vale mais que a regra geral.

## Passos

1. `area_de_trabalho` do pedido; trabalhe numa **cópia** em `trabalho/` (ex.: `v2-revisado.docx`).
   O original em `cliente/` não se mexe.
2. Confira e ajuste a forma: margens (3 cm sup./esq., 2 cm inf./dir.), fonte 12 (10 em citações longas,
   notas e legendas), espaçamento 1,5, recuo de 4 cm nas citações longas, numeração das páginas,
   títulos numerados, sumário e listas batendo com o corpo, elementos pré-textuais.
3. Citações × referências: toda citação aparece nas referências e vice-versa; ordem alfabética; padrão
   da NBR 6023. Aponte o que falta (ex.: página da citação direta) em vez de inventar dados.
   Use `checar_referencias` (skill `checagem-fontes`) para conferir se cada referência existe e cruzar
   com as citações do texto.
4. Folha de rosto e ficha catalográfica: preencha só com os dados que o cliente deu; a ficha oficial,
   quando a instituição exige, é da biblioteca dela.
5. Gere duas versões em `entregas/` quando o Kawan aprovar: uma limpa e uma com as alterações marcadas.
6. Marque os itens do checklist conferidos e mostre ao Kawan um resumo do que mudou.

## Limites

Ajuste de **forma**, não de conteúdo: não reescreva argumentos, não crie parágrafos nem resultados.
Problemas de conteúdo viram observação para o cliente (ou para a `auditoria-banca`).
