/**
 * Testes da checagem e pesquisa de fontes, sem internet: as bases respondem com dados prontos.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-fontes-"));
process.env.PAINEL_PASTA_DADOS = tmp;
process.env.PASTA_DADOS = path.join(tmp, "bot");
process.env.PAINEL_PORTA = "45992";
process.env.PAINEL_WHATSAPP = "desligado";

const A = await import("../src/fontes/abnt.js");
const B = await import("../src/fontes/bases.js");
const D = await import("../src/fontes/docx.js");
const F = await import("../src/fontes/index.js");
const N = await import("../src/negocio.js");
const T = await import("../src/trabalho.js");
const { um } = await import("../src/db.js");

// ------------------------------------------------------------------ bases falsas

const ARTIGO_CR = {
  DOI: "10.1590/s1517-97022013000100001", type: "journal-article",
  title: ["Evasão escolar no ensino médio"], subtitle: ["um estudo de caso"],
  author: [{ given: "Maria", family: "Souza" }, { given: "João", family: "Lima" }],
  issued: { "date-parts": [[2013, 3]] }, "container-title": ["Educação e Pesquisa"], volume: "39", issue: "1", page: "11-26",
  publisher: "FapUNIFESP (SciELO)", "is-referenced-by-count": 42, URL: "https://doi.org/10.1590/s1517-97022013000100001",
};
const RETRATADO_OA = {
  id: "https://openalex.org/W999", doi: "https://doi.org/10.1000/retratado", title: "Estudo retirado", publication_year: 2020, type: "article",
  authorships: [{ author: { display_name: "Fulano de Tal" } }], primary_location: { source: { display_name: "Revista X", type: "journal" } },
  biblio: {}, open_access: { is_oa: true }, cited_by_count: 5, is_retracted: true,
};
const BOM_OA = {
  id: "https://openalex.org/W123", doi: "https://doi.org/10.1590/s1517-97022013000100001", title: "Evasão escolar no ensino médio", publication_year: 2013, type: "article",
  language: "pt", authorships: [{ author: { display_name: "Maria Souza" } }, { author: { display_name: "João Lima" } }],
  primary_location: { source: { display_name: "Educação e Pesquisa", type: "journal", is_in_doaj: true, host_organization_name: "SciELO" } },
  biblio: { volume: "39", issue: "1", first_page: "11", last_page: "26" }, open_access: { is_oa: true, oa_url: "https://www.scielo.br/x" }, cited_by_count: 42, is_retracted: false,
};
const LIVRO_OL = { title: "Fundamentos de metodologia científica", authors: [{ name: "Marina de Andrade Marconi" }, { name: "Eva Maria Lakatos" }], publishers: [{ name: "Atlas" }], publish_places: [{ name: "São Paulo" }], publish_date: "2017" };

const chamadas: string[] = [];
const buscadorFalso = async (url: string) => {
  chamadas.push(url);
  const u = new URL(url);
  const resp = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
  if (u.host === "api.crossref.org" && u.pathname.startsWith("/works/")) {
    return decodeURIComponent(u.pathname).includes("10.1590/s1517-97022013000100001") ? resp({ message: ARTIGO_CR }) : resp({}, 404);
  }
  if (u.host === "api.crossref.org") {
    const q = u.searchParams.get("query.bibliographic") ?? u.searchParams.get("query") ?? "";
    return resp({ message: { items: /evas/i.test(q) ? [ARTIGO_CR] : [] } });
  }
  if (u.host === "api.openalex.org" && u.pathname.startsWith("/works/doi:")) {
    return decodeURIComponent(u.pathname).includes("retratado") ? resp(RETRATADO_OA) : decodeURIComponent(u.pathname).includes("10.1590") ? resp(BOM_OA) : resp({}, 404);
  }
  if (u.host === "api.openalex.org" && u.pathname === "/works/W123") return resp(BOM_OA);
  if (u.host === "api.openalex.org") {
    const q = u.searchParams.get("search") ?? "";
    return resp({ results: /evas/i.test(q) ? [BOM_OA, RETRATADO_OA] : [] });
  }
  if (u.host === "openlibrary.org" && u.pathname === "/api/books") {
    return resp(u.searchParams.get("bibkeys") === "ISBN:9788597010121" ? { "ISBN:9788597010121": LIVRO_OL } : {});
  }
  if (u.host === "www.googleapis.com") {
    return resp({ items: /Como elaborar projetos/i.test(u.searchParams.get("q") ?? "") ? [{ volumeInfo: { title: "Como elaborar projetos de pesquisa", authors: ["Antonio Carlos Gil"], publisher: "Atlas", publishedDate: "2017", industryIdentifiers: [{ type: "ISBN_13", identifier: "9788597012613" }] } }] : [] });
  }
  if (u.host === "openlibrary.org") return resp({ docs: /metodologia/i.test(u.searchParams.get("q") ?? u.searchParams.get("title") ?? "") ? [{ ...LIVRO_OL, authors: undefined, author_name: ["Marina de Andrade Marconi"], first_publish_year: 2017, publisher: ["Atlas"], publish_place: ["São Paulo"] }] : [] });
  return resp({}, 404);
};
B.definirBuscador(buscadorFalso);

// ------------------------------------------------------------------ ABNT

describe("referência ABNT", () => {
  it("monta artigo com revista em negrito, volume, páginas e DOI", () => {
    const o = B.deCrossref(ARTIGO_CR);
    const t = A.referenciaAbnt(o, "18 dez. 2026");
    assert.equal(A.textoDe(t), "SOUZA, Maria; LIMA, João. Evasão escolar no ensino médio: um estudo de caso. Educação e Pesquisa, v. 39, n. 1, p. 11-26, 2013. DOI: 10.1590/s1517-97022013000100001. Disponível em: https://doi.org/10.1590/s1517-97022013000100001. Acesso em: 18 dez. 2026.");
    assert.deepEqual(t.filter((x) => x.negrito).map((x) => x.t), ["Educação e Pesquisa"]);
  });

  it("monta livro com título em negrito e marca o que falta, sem inventar", () => {
    const o: Parameters<typeof A.referenciaAbnt>[0] = { titulo: "Metodologia", autores: [{ sobrenome: "Gil", nome: "Antonio Carlos" }], tipo: "livro", base: "openlibrary" };
    assert.equal(A.textoDe(A.referenciaAbnt(o)), "GIL, Antonio Carlos. Metodologia. [S. l.]: [s. n.], [ano não informado].");
  });

  it("usa et al. a partir de quatro autores", () => {
    assert.equal(A.autoresAbnt([{ sobrenome: "A" }, { sobrenome: "B" }, { sobrenome: "C" }, { sobrenome: "D" }]), "A et al.");
    const o = { titulo: "Título", autores: [{ sobrenome: "A" }, { sobrenome: "B" }, { sobrenome: "C" }, { sobrenome: "D" }], tipo: "livro" as const, base: "openlibrary" as const, editora: "Atlas", local: "São Paulo", ano: 2000 };
    assert.equal(A.textoDe(A.referenciaAbnt(o)), "A et al. Título. São Paulo: Atlas, 2000.");
    assert.equal(A.autoresAbnt([{ sobrenome: "Silva", nome: "Ana" }, { sobrenome: "Souza" }]), "SILVA, Ana; SOUZA");
  });

  it("separa nome e sobrenome com Filho/Júnior", () => {
    assert.deepEqual(B.separarNome("José Carlos Santos Filho"), { sobrenome: "Santos Filho", nome: "José Carlos" });
    assert.deepEqual(B.separarNome("Paulo Freire"), { sobrenome: "Freire", nome: "Paulo" });
  });

  it("data de acesso no padrão (maio sem abreviar)", () => {
    assert.equal(A.dataAcesso(new Date("2026-05-03T15:00:00Z")), "3 maio 2026");
    assert.equal(A.dataAcesso(new Date("2026-12-18T15:00:00Z")), "18 dez. 2026");
  });
});

// ------------------------------------------------------------------ lista do cliente

const LISTA = `REFERÊNCIAS

MARCONI, Marina de Andrade; LAKATOS, Eva Maria. Fundamentos de metodologia científica. 8. ed. São Paulo: Atlas, 2017. ISBN 978-85-970-1012-1.

SOUZA, Maria; LIMA, João. Evasão escolar no ensino médio: um estudo de caso. Educação e Pesquisa, v. 39, n. 1, p. 11-26, 2013. DOI: 10.1590/s1517-97022013000100001.

Pereira, Ana. Um livro que não existe em base nenhuma. Curitiba: Editora Imaginária, 2021.

SOUZA, Maria. Evasão escolar no ensino médio. Educação e Pesquisa, v. 39, n. 1, 2015. Disponível em: https://www.scielo.br/x.`;

describe("lista de referências", () => {
  it("separa por parágrafo e também por linhas quebradas", () => {
    assert.equal(A.separarReferencias(LISTA).length, 4);
    const quebrada = "SILVA, Ana. Um título bem comprido que\nquebra a linha. São Paulo: Atlas, 2010.\nSOUZA, Beto. Outro título. Rio de Janeiro: Vozes, 2012.";
    assert.deepEqual(A.separarReferencias(quebrada), ["SILVA, Ana. Um título bem comprido que quebra a linha. São Paulo: Atlas, 2010.", "SOUZA, Beto. Outro título. Rio de Janeiro: Vozes, 2012."]);
  });

  it("extrai DOI, ISBN, ano e sobrenomes", () => {
    const [livro, artigo] = A.separarReferencias(LISTA);
    const pl = A.extrairPartes(livro!);
    assert.equal(pl.isbn, "9788597010121");
    assert.equal(pl.titulo, "Fundamentos de metodologia científica");
    assert.equal(pl.ano, 2017);
    assert.deepEqual(pl.sobrenomes, ["MARCONI", "LAKATOS"]);
    assert.equal(A.extrairPartes(artigo!).doi, "10.1590/s1517-97022013000100001");
  });

  it("aponta problemas de forma da NBR 6023", () => {
    const refs = A.separarReferencias(LISTA);
    const avisos = A.checarForma(refs[2]!, refs[1]).map((a) => a.texto).join(" | ");
    assert.match(avisos, /MAIÚSCULAS/);
    const online = A.checarForma(refs[3]!).map((a) => a.texto).join(" | ");
    assert.match(online, /Acesso em/);
    assert.equal(A.checarForma(refs[0]!).length, 0);
  });

  it("cruza citações do texto com a lista", () => {
    const corpo = `Segundo Marconi e Lakatos (2017), a pesquisa é... A evasão cresce (SOUZA; LIMA, 2013). "Texto literal da fonte" (FREIRE, 1996). Para Gil (2008, p. 10) ...`;
    const r = A.cruzarCitacoes(corpo, A.separarReferencias(LISTA));
    assert.deepEqual(r.semReferencia.map((c) => `${c.autor} ${c.ano}`).sort(), ["FREIRE 1996", "Gil 2008"]);
    assert.equal(r.naoCitadas.length, 2); // Pereira 2021 e Souza 2015
    assert.deepEqual(r.diretasSemPagina, ['" (FREIRE, 1996)']);
  });
});

// ------------------------------------------------------------------ checagem com as bases

describe("checagem nas bases", () => {
  it("encontra, aponta divergência e não inventa o que não existe", async () => {
    const id = N.criarPedido({ cliente: { nome: "Carla" }, titulo: "TCC Pedagogia" });
    const r = await F.checarReferencias(id, { texto: LISTA }, "teste");
    const st = r.referencias.map((x) => x.status);
    assert.deepEqual(st, ["encontrada", "encontrada", "nao_encontrada", "divergente"]);
    assert.equal(r.referencias[0]!.obra?.base, "openlibrary");
    assert.ok(r.referencias[1]!.obra?.doaj, "completa com o OpenAlex (DOAJ)");
    assert.match(r.referencias[3]!.diferencas.join(" "), /ano: na lista 2015, na base 2013/);
    assert.equal(r.referencias[2]!.obra, undefined);
    assert.match(r.referencias[2]!.linkScholar, /^https:\/\/scholar\.google\.com\/scholar\?/);
    assert.equal(F.ultimaChecagem(id)?.totais.naoEncontradas, 1);
  });

  it("livro brasileiro sem ISBN é achado no Google Livros pelo título e autor", async () => {
    const r = await F.checarUma("GIL, Antonio Carlos. Como elaborar projetos de pesquisa. 6. ed. São Paulo: Atlas, 2017.", 1);
    assert.equal(r.status, "encontrada");
    assert.equal(r.obra?.base, "googlebooks");
    assert.equal(F.textoDe(r.abnt!), "GIL, Antonio Carlos. Como elaborar projetos de pesquisa. [S. l.]: Atlas, 2017.");
  });

  it("DOI inexistente vira observação", async () => {
    const r = await F.checarUma("SILVA, Ana. Algo. Revista Y, v. 1, n. 2, p. 3-4, 2020. DOI: 10.9999/nao-existe.", 1);
    assert.equal(r.status, "nao_encontrada");
    assert.match(r.observacao ?? "", /não existe no Crossref/);
  });

  it("base fora do ar vira \"não consultada\", nunca \"não encontrada\"", async () => {
    const id = N.criarPedido({ cliente: { nome: "Fábio" } });
    B.definirBuscador(async () => { throw new Error("sem rede"); });
    try {
      const r = await F.checarReferencias(id, { texto: "LAKATOS, Eva Maria. Um livro fora da internet. São Paulo: Atlas, 1991." }, "teste");
      assert.equal(r.referencias[0]!.status, "nao_consultada");
      assert.equal(r.totais.naoConsultadas, 1);
      await assert.rejects(() => F.pesquisarFontes("assunto novo", {}), /Sem resposta/);
    } finally { B.definirBuscador(buscadorFalso); }
  });

  it("lê a seção REFERÊNCIAS de um .docx do pedido e cruza as citações", async () => {
    const id = N.criarPedido({ cliente: { nome: "Davi" } });
    const paragrafos = ["SUMÁRIO", "REFERÊNCIAS ........ 30", "1 INTRODUÇÃO", "A evasão cresce (SOUZA; LIMA, 2013) e preocupa (GIL, 2008).", "REFERÊNCIAS", ...A.separarReferencias(LISTA).slice(0, 2), "ANEXO A – Questionário"];
    const docx = D.gerarDocx(paragrafos.map((t) => ({ trechos: [{ t }] })));
    fs.writeFileSync(path.join(T.pastaDoPedido(id), "trabalho", "tcc-v1.docx"), docx);
    assert.deepEqual(D.paragrafosDocx(docx), paragrafos);
    const r = await F.checarReferencias(id, { arquivo: { pasta: "trabalho", nome: "tcc-v1.docx" } }, "teste");
    assert.equal(r.totais.referencias, 2);
    assert.equal(r.origem, "trabalho/tcc-v1.docx");
    assert.deepEqual(r.citacoes?.semReferencia.map((c) => c.autor), ["GIL"]);
    assert.deepEqual(r.citacoes?.naoCitadas.map((x) => x.slice(0, 7)), ["MARCONI"]);
  });
});

// ------------------------------------------------------------------ pesquisa e sugestões

describe("pesquisa e lista de leituras", () => {
  it("pesquisa junta as bases, tira retratados e ordena por confiabilidade", async () => {
    const r = await F.pesquisarFontes("evasão escolar", F.lerFiltros(new URLSearchParams("anoMin=2010&idioma=pt")));
    assert.equal(r.resultados.length, 1);
    assert.equal(r.resultados[0]!.obra.titulo, "Evasão escolar no ensino médio");
    assert.equal(r.resultados[0]!.confiabilidade.nivel, "alta");
    assert.match(r.linkScholar, /as_ylo=2010/);
    assert.ok(chamadas.some((u) => u.includes("is_retracted%3Afalse") || u.includes("is_retracted:false")));
  });

  it("retratado sempre tem confiabilidade zero", () => {
    assert.equal(B.confiabilidade(B.deOpenalex(RETRATADO_OA)).pontos, 0);
  });

  it("só sugere fonte que existe na base e gera o .docx em entregas", async () => {
    const id = N.criarPedido({ cliente: { nome: "Elisa" }, titulo: "TCC" });
    await assert.rejects(() => F.sugerirFonte(id, { doi: "10.9999/inventado" }, "teste"), /só dá para sugerir fonte que existe/);
    await assert.rejects(() => F.sugerirFonte(id, { titulo: "Livro inventado" } as never, "teste"), /DOI, o id do OpenAlex ou o ISBN/);
    await assert.rejects(() => F.sugerirFonte(id, { doi: "10.1000/retratado" }, "teste"), /retratada/);
    const s = await F.sugerirFonte(id, { openalex: "W123", nota: "Mostra dados de evasão no Brasil." }, "teste");
    assert.match(s.abnt, /^SOUZA, Maria; LIMA, João\. Evasão escolar/);
    await F.sugerirFonte(id, { isbn: "978-85-970-1012-1" }, "teste");
    await F.sugerirFonte(id, { openalex: "W123" }, "teste"); // repetida não duplica e mantém a nota
    const lista = F.fontesSugeridas(id);
    assert.equal(lista.length, 2);
    assert.equal(lista.find((x) => x.chave.startsWith("doi:"))?.nota, "Mostra dados de evasão no Brasil.");
    const g1 = F.gerarDocumentoSugeridas(id);
    const g2 = F.gerarDocumentoSugeridas(id);
    assert.equal(g1.nome, "fontes-sugeridas.docx");
    assert.equal(g2.nome, "fontes-sugeridas (2).docx");
    const texto = D.paragrafosDocx(fs.readFileSync(g1.caminho)).join("\n");
    assert.match(texto, /MARCONI, Marina de Andrade; LAKATOS, Eva Maria\. Fundamentos de metodologia científica\. São Paulo: Atlas, 2017\./);
    assert.match(texto, /Por que ler: Mostra dados de evasão no Brasil\./);
    assert.match(texto, /você escreve, a gente orienta/);
    assert.ok(um("SELECT id FROM historico WHERE pedido_id = ? AND texto LIKE '%fontes-sugeridas%'", id));
  });

  it("e-mail de contato vai no user-agent e a chave do OpenAlex fica cifrada", async () => {
    F.salvarConfigFontes({ email: "contato@exemplo.com", chaveOpenalex: "segredo123" });
    assert.deepEqual(F.resumoConfigFontes(), { email: "contato@exemplo.com", chaveOpenalex: "…o123" });
    const bruto = um<{ valor: string }>("SELECT valor FROM config WHERE chave = 'fontes'")!.valor;
    assert.ok(!bruto.includes("segredo123"));
    assert.throws(() => F.salvarConfigFontes({ email: "nao-e-email" }), /e-mail inválido/);
    F.salvarConfigFontes({ email: "contato@exemplo.com" });
    assert.equal(B.lerConfigFontes().chaveOpenalex, "segredo123", "vazio mantém a chave");
  });
});
