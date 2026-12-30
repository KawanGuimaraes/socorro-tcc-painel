---
name: revisao-abnt
description: Usar quando o Kawan pedir revisão de normas ABNT, formatação, citações e referências, folha de rosto ou ficha catalográfica, ou para passar um pedido do Socorro TCC para o modelo da instituição ou da revista.
---

# Revisão ABNT e formatação

Base: NBR 14724 (trabalhos acadêmicos), NBR 10520:2023 (citações), NBR 6023 (referências), NBR 6024/6027 (numeração e
sumário) e NBR 6022 (artigos). Manual da instituição em `modelos/` vale mais que a regra geral; as regras já levantadas
estão em `.claude/skills/auditoria-banca/modelos.md`.

## Passos

1. `area_de_trabalho` do pedido. **Nunca sobrescreva**: o original em `cliente/` não se mexe; cada versão é um arquivo novo
   em `trabalho/`, com sufixo (`- REVISADO`, `- REVISADO 2`, `- FORMATO <instituição>`).
2. Edite uma **cópia do .docx do cliente**, sem gerar o documento de novo a partir do texto: assim não se perde o que ele
   ou o orientador ajustou no Word. Se chegar uma versão mais nova do cliente ou do orientador, ela vira a base.
3. Forma: A4; margens 3 cm (sup./esq.) e 2 cm (inf./dir.); fonte 12 (10 em citação longa, notas e legendas, salvo o
   modelo); entrelinha 1,5; recuo de 1,25 cm; justificado; citação com mais de 3 linhas com recuo de 4 cm e espaço simples;
   referências em espaço simples; títulos numerados e no mesmo padrão; pré-textuais completos.
4. Citações × referências: tudo que é citado está nas referências e vice-versa; ordem alfabética; um só padrão de destaque
   do título; citação direta com página. Entre parênteses, só a inicial maiúscula (NBR 10520:2023): (Silva; Souza, 2020);
   siglas continuam em maiúsculas. *Apud* só com o intermediário nas referências. Use `checar_referencias` (skill
   `checagem-fontes`). O que falta vira pergunta ao cliente, nunca dado inventado.
5. Folha de rosto, aprovação e ficha: só com dados que o cliente deu. O que faltar fica marcado como pendência. A ficha
   oficial, quando exigida, é da biblioteca. Mudou o número de páginas, confira o da ficha.
6. **Conferência final** (sempre no arquivo gerado):
   - rode `python ".claude/skills/auditoria-banca/verificar_trabalho.py" "<arquivo>" "<pasta do pedido>/trabalho/conferencia" --paginas`;
   - compare o `texto.txt` com o do original: em mudança de layout, **nenhuma palavra pode sumir ou mudar**;
   - atualize sumário e listas e confira as páginas no PDF. Lista digitada à mão não se atualiza sozinha;
   - olhe se sobrou página quase vazia ou legenda separada do quadro.
7. Com o ok do Kawan, grave duas versões em `entregas/`: uma **limpa** e uma **com tudo o que mudou marcado em verde**
   (marca-texto), para o cliente e o orientador conferirem só esses pontos. O texto das duas é idêntico.
8. Marque o checklist e mostre ao Kawan um resumo do que mudou e do que ficou pendente.

**Entrega parcial** (cliente que ainda não pagou tudo, quando o Kawan pedir): é um recorte da versão revisada, sem mudar o
conteúdo, por exemplo a Introdução, os capítulos iniciais e as Referências.

## Limites

Ajuste de **forma**, não de conteúdo: não reescreva argumentos, não crie parágrafos nem resultados. Problema de conteúdo
vira observação para o cliente (ou para a `auditoria-banca`). Pedido do orientador que exige texto novo volta para o
cliente escrever, com a orientação do que é preciso.
