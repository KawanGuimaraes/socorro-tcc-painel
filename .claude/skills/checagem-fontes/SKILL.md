---
name: checagem-fontes
description: Usar quando o Kawan pedir para checar as referências de um trabalho (se existem, se estão em ABNT, se batem com as citações) ou para pesquisar fontes confiáveis para sugerir ao cliente do Socorro TCC.
---

# Checagem e pesquisa de fontes

As ferramentas do painel consultam bases abertas: Crossref, OpenAlex (inclui SciELO e DOAJ),
Open Library e Google Livros (catálogo de livros). O Google Acadêmico não tem API e não pode ser lido por programa: ele aparece só como link
(`linkScholar`) para o Kawan abrir no navegador. Não tente buscar nele por web fetch.

## Regra de ouro

**Nunca invente uma referência, um DOI, um ano, uma página ou um autor.** Se a base não tem, a
referência fica "não encontrada" e vira pedido de comprovante ao cliente (foto da capa, link, PDF).
Fonte para sugerir só entra pelo DOI, id do OpenAlex ou ISBN que veio de `pesquisar_fontes`; o painel
busca os dados de novo e recusa o que não existe ou foi retratado.

Também valem as regras do método do Kawan:

- **Citação direta** só passa com texto e página conferidos na fonte (o PDF, foto da página ou exemplar que o cliente
  mandou). A página do PDF nem sempre é a impressa; e-book sem paginação só serve para citação indireta.
- **Obra sem acesso ao texto** só sustenta citação indireta de conceito que dê para verificar. Se não der, recomende ao
  cliente trocar por uma fonte de acesso aberto que ele consiga ler, ou usar *apud* do autor que ele de fato leu.
- **Afirmação ou número** precisa estar no texto ou no resumo da fonte, sem ir além do que ela diz. Conta própria (somar
  percentuais, por exemplo) é permitida, desde que o texto diga que é própria.
- **Livro:** confirme edição, editora, ano e tradução em catálogo. Lei: planalto.gov.br. Site que bloqueia acesso
  automático não se contorna: peça ao Kawan para abrir.

## Checar as referências

1. `fontes_do_pedido` mostra os arquivos legíveis (.docx, .txt, .md). PDF ou .doc: peça ao Kawan uma
   versão .docx.
2. `checar_referencias` com `arquivo: {pasta, nome}` (lê a seção REFERÊNCIAS e cruza com as citações do
   texto) ou com `texto` (lista colada).
3. Leia o resultado assim:
   - **encontrada**: existe e os dados batem. Ainda confira os avisos de forma (NBR 6023).
   - **divergente**: existe, mas ano, autor, título ou DOI estão diferentes. Mostre ao Kawan o que a base
     registra (`diferencas` e `abnt`) e deixe ele decidir; a edição/tradução que o cliente usou pode ser outra.
   - **nao_encontrada**: não quer dizer que é falsa (livros antigos, leis, sites e documentos
     institucionais muitas vezes não estão nas bases). Sugira o link do Google Acadêmico e o pedido de
     comprovante ao cliente.
   - **nao_consultada**: as bases não responderam (internet ou limite de consultas). Rode de novo depois;
     não trate como referência inexistente.
   - Retratada: alerta vermelho. Recomende trocar a fonte.
   - Citações × referências: citadas sem referência, referências nunca citadas e citação direta sem página.
     É um cruzamento por sobrenome e ano: confira no texto antes de apontar.
4. Resuma ao Kawan em uma tabela curta (problema → o que pedir ao cliente). Problemas viram itens do
   checklist (`marcar_checklist`) ou correções do parecer, não alterações no arquivo do cliente.

## Pesquisar fontes para sugerir

1. `pesquisar_fontes` com o tema do trabalho. Prefira `idioma: "pt"` quando o curso pede autores
   brasileiros, um recorte de anos (`anoMin`, em geral os últimos 10) e `aberto: true` quando o cliente
   precisa ler de graça.
2. Os resultados já vêm ordenados por confiabilidade (revisão por pares, DOI, DOAJ, SciELO, citações,
   atualidade). Escolha poucas (3 a 7) e explique em uma frase por que cada uma ajuda.
3. Mostre ao Kawan **antes** de separar. Com o ok dele, `sugerir_fonte` (com a `nota` de por que ler) e
   `gerar_lista_de_leituras`, que grava `entregas/fontes-sugeridas.docx`. Nada é enviado ao cliente.

## Limites

- Sugerimos leitura; quem lê, decide se cita e escreve sobre a fonte é o cliente ("você escreve, a gente
  orienta"). Não escreva parágrafos com as fontes nem resuma artigos como se fossem texto do trabalho.
- A palavra final sobre as fontes é do orientador e da instituição.
