/**
 * Checagem e pesquisa de fontes de um pedido.
 *
 *  - checarReferencias: cada referência do trabalho é procurada nas bases (DOI, ISBN, Crossref, OpenAlex,
 *    Open Library, Google Livros) e recebe "encontrada", "divergente" ou "nao_encontrada", mais os avisos de forma da
 *    NBR 6023 e o cruzamento das citações do texto com a lista.
 *  - pesquisarFontes: busca por tema, só com resultados que existem nas bases, ordenados por confiabilidade.
 *  - sugerirFonte: guarda uma fonte para a lista de leitura do cliente. Só aceita DOI, id do OpenAlex ou
 *    ISBN, e os dados são buscados de novo na base, para nunca entrar referência inventada.
 */
import fs from "node:fs";
import path from "node:path";

import { agora, inserir, registrarHistorico, rodar, todos, um } from "../db.js";
import { ErroValidacao } from "../negocio.js";
import { caminhoArquivo, listarArquivos, pastaDoPedido } from "../trabalho.js";
import * as A from "./abnt.js";
import * as B from "./bases.js";
import { gerarDocx, paragrafosDocx, separarCorpoEReferencias, type Paragrafo } from "./docx.js";

export { ErroBase } from "./bases.js";

const LIMITE_REFERENCIAS = 150;

function pedidoBase(id: number) {
  const p = um<{ id: number; cliente_id: number; titulo: string | null; tipo_trabalho: string | null; cliente_nome: string | null }>(
    "SELECT p.id, p.cliente_id, p.titulo, p.tipo_trabalho, c.nome AS cliente_nome FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE p.id = ?", id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  return p;
}

// ------------------------------------------------------------------ leitura do trabalho

const LEGIVEIS = /\.(docx|txt|md)$/i;

export function lerTrabalho(id: number, pasta: string, nome: string) {
  if (!LEGIVEIS.test(nome)) throw new ErroValidacao("por enquanto leio .docx, .txt e .md (salve o PDF ou .doc como .docx)");
  const abs = caminhoArquivo(id, pasta, nome);
  if (/\.docx$/i.test(nome)) {
    try { return separarCorpoEReferencias(paragrafosDocx(fs.readFileSync(abs))); }
    catch (e) { throw new ErroValidacao(e instanceof Error ? e.message : String(e)); }
  }
  return separarCorpoEReferencias(fs.readFileSync(abs, "utf8").replace(/\r/g, "").split("\n"));
}

// ------------------------------------------------------------------ checagem

export type ResultadoReferencia = {
  ordem: number;
  texto: string;
  /** nao_consultada: as bases não responderam (internet); não dá para dizer se existe. */
  status: A.Status | "nao_consultada";
  diferencas: string[];
  avisos: A.Aviso[];
  obra?: A.Obra;
  abnt?: A.Trecho[];
  confiabilidade?: B.Confiabilidade;
  linkScholar: string;
  observacao?: string;
};

const ORDEM_STATUS: Record<A.Status, number> = { encontrada: 0, divergente: 1, nao_encontrada: 2 };

async function tentar<T>(f: () => Promise<T>, erros: string[]): Promise<T | null> {
  try { return await f(); } catch (e) { erros.push(e instanceof Error ? e.message : String(e)); return null; }
}

export async function checarUma(ref: string, ordem: number, anterior?: string): Promise<ResultadoReferencia> {
  const partes = A.extrairPartes(ref);
  const avisos = A.checarForma(ref, anterior);
  const erros: string[] = [];
  const notas: string[] = [];
  const candidatos: A.Obra[] = [];
  const melhor = () => candidatos.map((o) => ({ o, c: A.comparar(ref, o) })).sort((a, b) => ORDEM_STATUS[a.c.status] - ORDEM_STATUS[b.c.status] || b.c.cobertura - a.c.cobertura)[0];

  if (partes.doi) {
    const o = await tentar(() => B.crossrefPorDoi(partes.doi!), erros);
    if (o) candidatos.push(o);
    else if (!erros.length) notas.push(`O DOI ${partes.doi} não existe no Crossref.`);
  }
  if (partes.isbn) {
    const o = (await tentar(() => B.livroPorIsbn(partes.isbn!), erros)) ?? (await tentar(() => B.googleLivroPorIsbn(partes.isbn!), erros));
    if (o) candidatos.push(o);
  }
  if (melhor()?.c.status !== "encontrada") candidatos.push(...((await tentar(() => B.crossrefPorReferencia(ref), erros)) ?? []));
  if (melhor()?.c.status !== "encontrada") candidatos.push(...((await tentar(() => B.openalexPorReferencia(ref), erros)) ?? []));
  const pareceLivro = !/\bv\.\s*\d|\bn\.\s*\d/.test(ref) && !partes.doi;
  if (pareceLivro && melhor()?.c.status !== "encontrada") candidatos.push(...((await tentar(() => B.livrosPorReferencia(ref, partes.titulo, partes.sobrenome), erros)) ?? []));
  if (pareceLivro && partes.titulo && melhor()?.c.status !== "encontrada") candidatos.push(...((await tentar(() => B.googleLivros(partes.titulo!, partes.sobrenome), erros)) ?? []));

  const m = melhor();
  const linkScholar = A.linkScholar(ref.replace(/https?:\/\/\S+/g, "").replace(/Dispon[ií]vel em:.*$/i, "").slice(0, 250));
  if (!m || m.c.status === "nao_encontrada") {
    const semConsulta = erros.length > 0 && !candidatos.length && !notas.length;
    const obs = [...notas, ...(semConsulta ? [`Não deu para consultar as bases: ${[...new Set(erros)].join(" ")}`] : erros.length ? [`Algumas bases não responderam (${[...new Set(erros)].join(" ")}); vale checar de novo mais tarde.`] : [])];
    return { ordem, texto: ref, status: semConsulta ? "nao_consultada" : "nao_encontrada", diferencas: [], avisos, linkScholar, observacao: obs.join(" ") || undefined };
  }
  let obra = m.o;
  // Retratação: o OpenAlex marca melhor; confere quando a obra veio do Crossref.
  if (obra.doi && obra.base === "crossref" && !obra.retratado) {
    const oa = await tentar(() => B.openalexPorDoi(obra.doi!), []);
    if (oa) obra = { ...obra, retratado: oa.retratado, doaj: oa.doaj, acessoAberto: oa.acessoAberto, citacoes: Math.max(obra.citacoes ?? 0, oa.citacoes ?? 0), openalexId: oa.openalexId };
  }
  if (obra.retratado) notas.push("ATENÇÃO: este trabalho foi RETRATADO (retirado pela revista). Recomende ao cliente trocar a fonte.");
  return {
    ordem, texto: ref, status: m.c.status, diferencas: m.c.diferencas, avisos, obra,
    abnt: A.referenciaAbnt(obra), confiabilidade: B.confiabilidade(obra), linkScholar, observacao: notas.join(" ") || undefined,
  };
}

async function emParalelo<T, R>(itens: T[], n: number, f: (x: T, i: number) => Promise<R>) {
  const out: R[] = new Array(itens.length);
  let prox = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (prox < itens.length) { const i = prox++; out[i] = await f(itens[i]!, i); }
  }));
  return out;
}

export type EntradaChecagem = { texto?: unknown; corpo?: unknown; arquivo?: { pasta?: unknown; nome?: unknown } | null };

export async function checarReferencias(id: number, d: EntradaChecagem, autor: string) {
  const p = pedidoBase(id);
  let texto = String(d.texto ?? "").trim();
  let corpo = String(d.corpo ?? "").trim();
  let origem = "lista colada";
  if (!texto && d.arquivo?.nome) {
    const lido = lerTrabalho(id, String(d.arquivo.pasta ?? "trabalho"), String(d.arquivo.nome));
    texto = lido.referencias;
    corpo = corpo || lido.corpo;
    origem = `${d.arquivo.pasta ?? "trabalho"}/${d.arquivo.nome}`;
    if (!texto) throw new ErroValidacao("não achei o título \"REFERÊNCIAS\" no arquivo; cole a lista à mão");
  }
  if (!texto) throw new ErroValidacao("cole a lista de referências ou escolha um arquivo do pedido");
  const refs = A.separarReferencias(texto);
  if (!refs.length) throw new ErroValidacao("não reconheci nenhuma referência no texto");
  if (refs.length > LIMITE_REFERENCIAS) throw new ErroValidacao(`são ${refs.length} referências; confira em partes de até ${LIMITE_REFERENCIAS}`);

  const referencias = await emParalelo(refs, 3, (r, i) => checarUma(r, i + 1, refs[i - 1]));
  const citacoes = corpo ? A.cruzarCitacoes(corpo, refs) : null;
  const totais = {
    referencias: referencias.length,
    encontradas: referencias.filter((r) => r.status === "encontrada").length,
    divergentes: referencias.filter((r) => r.status === "divergente").length,
    naoEncontradas: referencias.filter((r) => r.status === "nao_encontrada").length,
    naoConsultadas: referencias.filter((r) => r.status === "nao_consultada").length,
    comAvisos: referencias.filter((r) => r.avisos.length).length,
    retratadas: referencias.filter((r) => r.obra?.retratado).length,
  };
  const resultado = { origem, totais, referencias, citacoes, checadoEm: agora() };
  const cid = inserir("checagens_fontes", { pedido_id: id, origem, resultado_json: JSON.stringify(resultado), autor, criado_em: agora() });
  // Guarda só as 5 últimas checagens do pedido.
  rodar("DELETE FROM checagens_fontes WHERE pedido_id = ? AND id NOT IN (SELECT id FROM checagens_fontes WHERE pedido_id = ? ORDER BY id DESC LIMIT 5)", id, id);
  registrarHistorico(p.cliente_id, id, "fontes",
    `Pedido #${id}: ${autor} checou ${totais.referencias} referências (${origem}): ${totais.encontradas} encontradas, ${totais.divergentes} divergentes, ${totais.naoEncontradas} não encontradas${totais.naoConsultadas ? `, ${totais.naoConsultadas} sem consulta (bases fora do ar)` : ""}.`);
  return { id: cid, ...resultado };
}

export function ultimaChecagem(id: number) {
  const c = um<{ id: number; resultado_json: string; autor: string; criado_em: string }>("SELECT * FROM checagens_fontes WHERE pedido_id = ? ORDER BY id DESC LIMIT 1", id);
  return c ? { id: c.id, autor: c.autor, ...JSON.parse(c.resultado_json) } : null;
}

// ------------------------------------------------------------------ pesquisa

export type ResultadoPesquisa = { obra: A.Obra; abnt: A.Trecho[]; confiabilidade: B.Confiabilidade; linkScholar: string; chave: string };

const chaveDe = (o: A.Obra) => (o.doi ? `doi:${o.doi.toLowerCase()}` : o.openalexId ? `oa:${o.openalexId}` : o.isbn ? `isbn:${o.isbn}` : "");

export function lerFiltros(q: URLSearchParams | Record<string, unknown>): B.Filtros {
  const g = (k: string) => (q instanceof URLSearchParams ? q.get(k) : q[k] == null ? null : String(q[k]));
  const ano = (k: string) => { const n = Number(g(k)); return n >= 1500 && n <= 2100 ? n : undefined; };
  const tipo = g("tipo");
  const idioma = g("idioma");
  return {
    anoMin: ano("anoMin"), anoMax: ano("anoMax"),
    idioma: idioma && /^[a-z]{2}$/.test(idioma) ? idioma : undefined,
    tipo: tipo === "artigo" || tipo === "livro" || tipo === "tese" ? tipo : "",
    aberto: ["1", "true", "sim"].includes(String(g("aberto") ?? "")),
  };
}

export async function pesquisarFontes(busca: string, f: B.Filtros) {
  const q = busca.trim();
  if (q.length < 3) throw new ErroValidacao("escreva o tema ou as palavras-chave da pesquisa");
  const [oa, cr] = await Promise.allSettled([B.openalexBusca(q, f), B.crossrefBusca(q, f)]);
  if (oa.status === "rejected" && cr.status === "rejected") throw oa.reason;
  const porChave = new Map<string, A.Obra>();
  for (const o of oa.status === "fulfilled" ? oa.value : []) { const k = chaveDe(o); if (k) porChave.set(k, o); }
  for (const o of cr.status === "fulfilled" ? cr.value : []) {
    const k = chaveDe(o);
    if (!k) continue;
    const ja = porChave.get(k);
    if (ja) porChave.set(k, { ...ja, citacoes: Math.max(ja.citacoes ?? 0, o.citacoes ?? 0), editora: ja.editora ?? o.editora, local: ja.local ?? o.local, retratado: ja.retratado || o.retratado, paginas: ja.paginas ?? o.paginas });
    else {
      if (f.idioma && o.idioma && o.idioma.slice(0, 2) !== f.idioma) continue;
      if (f.aberto) continue; // o Crossref não diz se é acesso aberto
      porChave.set(k, o);
    }
  }
  const resultados: ResultadoPesquisa[] = [...porChave.entries()]
    .filter(([, o]) => !o.retratado && o.titulo !== "(sem título)" && o.autores.length)
    .map(([chave, obra]) => ({ chave, obra, abnt: A.referenciaAbnt(obra), confiabilidade: B.confiabilidade(obra), linkScholar: A.linkScholar(obra.titulo) }))
    .sort((a, b) => b.confiabilidade.pontos - a.confiabilidade.pontos)
    .slice(0, 30);
  return {
    busca: q, filtros: f, resultados,
    linkScholar: A.linkScholar(q, f),
    avisos: [oa.status === "rejected" ? `OpenAlex: ${oa.reason?.message ?? oa.reason}` : "", cr.status === "rejected" ? `Crossref: ${cr.reason?.message ?? cr.reason}` : ""].filter(Boolean),
  };
}

// ------------------------------------------------------------------ sugestões ao cliente

export type PedidoSugestao = { doi?: unknown; openalex?: unknown; isbn?: unknown; nota?: unknown };

export async function sugerirFonte(id: number, d: PedidoSugestao, autor: string) {
  const p = pedidoBase(id);
  const doi = String(d.doi ?? "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
  const oaId = String(d.openalex ?? "").replace("https://openalex.org/", "").trim();
  const isbn = String(d.isbn ?? "").replace(/[^\dXx]/g, "");
  let obra: A.Obra | null = null;
  if (oaId) obra = await B.openalexPorId(oaId);
  if (!obra && doi) obra = (await B.openalexPorDoi(doi)) ?? (await B.crossrefPorDoi(doi));
  if (!obra && isbn) obra = await B.livroPorIsbn(isbn);
  if (!doi && !oaId && !isbn) throw new ErroValidacao("informe o DOI, o id do OpenAlex ou o ISBN da fonte (vêm de pesquisar_fontes)");
  if (!obra) throw new ErroValidacao("não achei essa fonte nas bases; só dá para sugerir fonte que existe");
  if (obra.retratado) throw new ErroValidacao("essa fonte foi retratada (retirada pela revista); não dá para sugerir");
  if (doi && !obra.doi) obra.doi = doi;
  const chave = chaveDe(obra) || `isbn:${isbn}`;
  const nota = d.nota ? String(d.nota).slice(0, 600) : null;
  rodar(`INSERT INTO fontes_sugeridas (pedido_id, chave, obra_json, nota, autor, criado_em) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(pedido_id, chave) DO UPDATE SET obra_json = excluded.obra_json, nota = COALESCE(excluded.nota, fontes_sugeridas.nota)`,
    id, chave, JSON.stringify(obra), nota, autor, agora());
  registrarHistorico(p.cliente_id, id, "fontes", `Pedido #${id}: ${autor} separou a fonte "${obra.titulo.slice(0, 80)}" para sugerir.`);
  return { chave, abnt: A.textoDe(A.referenciaAbnt(obra)), confiabilidade: B.confiabilidade(obra) };
}

export function fontesSugeridas(id: number) {
  return todos<{ id: number; chave: string; obra_json: string; nota: string | null; autor: string; criado_em: string }>(
    "SELECT * FROM fontes_sugeridas WHERE pedido_id = ? ORDER BY criado_em", id)
    .map((s) => { const obra = JSON.parse(s.obra_json) as A.Obra; return { id: s.id, chave: s.chave, nota: s.nota, autor: s.autor, criado_em: s.criado_em, obra, abnt: A.referenciaAbnt(obra), confiabilidade: B.confiabilidade(obra) }; });
}

export function anotarSugerida(sid: number, nota: unknown) {
  rodar("UPDATE fontes_sugeridas SET nota = ? WHERE id = ?", nota ? String(nota).slice(0, 600) : null, sid);
}
export const removerSugerida = (sid: number) => rodar("DELETE FROM fontes_sugeridas WHERE id = ?", sid);

/** Lista de leitura em .docx na pasta entregas\ (nunca sobrescreve: nome repetido vira "(2)"). */
export function gerarDocumentoSugeridas(id: number) {
  const p = pedidoBase(id);
  const lista = fontesSugeridas(id);
  if (!lista.length) throw new ErroValidacao("separe ao menos uma fonte antes de gerar a lista");
  // Ordem alfabética, como numa lista de referências.
  lista.sort((a, b) => A.normal(A.textoDe(a.abnt)).localeCompare(A.normal(A.textoDe(b.abnt)), "pt-BR"));
  const paragrafos: Paragrafo[] = [
    { trechos: [{ t: "Leituras sugeridas" }], estilo: "titulo" },
    { trechos: [{ t: `${p.titulo || p.tipo_trabalho || "Trabalho acadêmico"}${p.cliente_nome ? ` · ${p.cliente_nome}` : ""}` }] },
    { trechos: [{ t: "Estas são fontes que encontramos em bases acadêmicas (Crossref, OpenAlex, SciELO e outras) e que podem ajudar no seu trabalho. Leia, veja se conversam com a sua pesquisa e decida o que citar. A referência já está no padrão ABNT (NBR 6023), montada a partir dos dados da base: confira com o documento original antes de usar." }] },
    { trechos: [{ t: "Referências" }], estilo: "subtitulo" },
  ];
  for (const s of lista) {
    paragrafos.push({ trechos: s.abnt, estilo: "referencia" });
    const detalhes = [s.nota ? `Por que ler: ${s.nota}` : "", s.obra.acessoAberto ? "Acesso aberto." : "", s.confiabilidade.motivos.length ? `Sobre a fonte: ${s.confiabilidade.motivos.join(", ")}.` : ""].filter(Boolean).join(" ");
    if (detalhes) paragrafos.push({ trechos: [{ t: detalhes }], estilo: "nota" });
  }
  paragrafos.push({ trechos: [{ t: "Socorro TCC: você escreve, a gente orienta. A palavra final sobre as fontes do trabalho é sempre do seu orientador e da sua instituição." }], estilo: "nota" });
  const dir = path.join(pastaDoPedido(id), "entregas");
  let nome = "fontes-sugeridas.docx";
  for (let i = 2; fs.existsSync(path.join(dir, nome)); i++) nome = `fontes-sugeridas (${i}).docx`;
  const abs = path.join(dir, nome);
  fs.writeFileSync(abs, gerarDocx(paragrafos, "Leituras sugeridas"));
  registrarHistorico(p.cliente_id, id, "arquivo", `Pedido #${id}: lista de leituras "${nome}" gerada em entregas com ${lista.length} fontes.`);
  return { nome, pasta: "entregas", caminho: abs, fontes: lista.length };
}

// ------------------------------------------------------------------ resumo para a tela e para o Claude Code

export function areaFontes(id: number) {
  pedidoBase(id);
  return {
    ultimaChecagem: ultimaChecagem(id),
    sugeridas: fontesSugeridas(id),
    arquivosLegiveis: listarArquivos(id).filter((a) => LEGIVEIS.test(a.nome) && a.pasta !== "entregas").map((a) => ({ pasta: a.pasta, nome: a.nome, modificado: a.modificado })),
    config: B.resumoConfigFontes(),
  };
}

export { linkScholar, textoDe } from "./abnt.js";
export { confiabilidade, definirBuscador, resumoConfigFontes, salvarConfigFontes } from "./bases.js";
