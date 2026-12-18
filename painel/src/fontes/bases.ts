/**
 * Consulta às bases acadêmicas abertas e grátis (sem cadastro):
 *   Crossref   api.crossref.org     artigos, livros e capítulos com DOI (inclui SciELO e revistas brasileiras)
 *   OpenAlex   api.openalex.org     250 mi de trabalhos, com citações, acesso aberto, DOAJ e retratações
 *   Open Library openlibrary.org    livros por ISBN ou título
 *   Google Livros www.googleapis.com/books  catálogo de livros (bom para editoras brasileiras)
 *
 * O Google Acadêmico não tem API e não pode ser lido por programa (termos de uso); ele entra só como
 * link de busca que abre no navegador (ver linkScholar em abnt.ts).
 *
 * As respostas ficam em cache no banco por 7 dias para não repetir consultas.
 */
import { cifrar, decifrar } from "../cripto.js";
import { agora, lerConfig, rodar, salvarConfig, um } from "../db.js";
import { ErroValidacao } from "../negocio.js";
import type { Autor, Obra, TipoObra } from "./abnt.js";

export type ConfigFontes = { email: string; chaveOpenalex: string };
/** A chave do OpenAlex (opcional) fica cifrada no banco, como as chaves de IA. */
export function lerConfigFontes(): ConfigFontes {
  const c = lerConfig<{ email: string; chaveOpenalex: string }>("fontes", { email: "", chaveOpenalex: "" });
  return { email: c.email, chaveOpenalex: c.chaveOpenalex ? decifrar(c.chaveOpenalex) ?? "" : "" };
}
export function resumoConfigFontes() {
  const c = lerConfigFontes();
  return { email: c.email, chaveOpenalex: c.chaveOpenalex ? `…${c.chaveOpenalex.slice(-4)}` : "" };
}
export function salvarConfigFontes(d: Record<string, unknown>) {
  const email = String(d.email ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroValidacao("e-mail inválido");
  const atual = lerConfig<{ chaveOpenalex: string }>("fontes", { chaveOpenalex: "" }).chaveOpenalex;
  const chave = String(d.chaveOpenalex ?? "").trim();
  salvarConfig("fontes", { email, chaveOpenalex: d.limparChave ? "" : chave ? cifrar(chave) : atual });
}

type Buscador = (url: string, init?: RequestInit) => Promise<Response>;
let buscador: Buscador = (url, init) => fetch(url, init);
/** Só para os testes: troca o fetch por respostas prontas. */
export const definirBuscador = (f: Buscador) => { buscador = f; };

const VALIDADE_CACHE_MS = 7 * 24 * 3600_000;

export class ErroBase extends Error {}

async function pegarJson(url: string): Promise<any | null> {
  const c = um<{ corpo: string; em: string }>("SELECT corpo, em FROM fontes_cache WHERE url = ?", url);
  if (c && Date.now() - Date.parse(c.em) < VALIDADE_CACHE_MS) return JSON.parse(c.corpo);
  const { email } = lerConfigFontes();
  let r: Response;
  try {
    r = await buscador(url, {
      headers: { accept: "application/json", "user-agent": `SocorroTCC-Painel/0.3 (painel local${email ? `; mailto:${email}` : ""})` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ErroBase(`Sem resposta de ${new URL(url).host}. Confira a internet.`);
  }
  if (r.status === 404) return null;
  if (r.status === 429) throw new ErroBase(`${new URL(url).host} pediu para esperar (muitas consultas). Tente de novo em um minuto.`);
  if (!r.ok) throw new ErroBase(`${new URL(url).host} respondeu ${r.status}.`);
  const d = await r.json();
  rodar("INSERT INTO fontes_cache (url, corpo, em) VALUES (?, ?, ?) ON CONFLICT(url) DO UPDATE SET corpo = excluded.corpo, em = excluded.em", url, JSON.stringify(d), agora());
  return d;
}

export function limparCacheAntigo() {
  rodar("DELETE FROM fontes_cache WHERE em < ?", new Date(Date.now() - VALIDADE_CACHE_MS).toISOString());
}

// ------------------------------------------------------------------ nomes

const SUFIXOS = new Set(["junior", "júnior", "jr", "jr.", "filho", "neto", "sobrinho", "segundo"]);
/** "Maria da Silva Santos Filho" → { sobrenome: "Santos Filho", nome: "Maria da Silva" }. */
export function separarNome(completo: string): Autor {
  const partes = completo.replace(/\s+/g, " ").trim().split(" ");
  if (partes.length === 1) return { sobrenome: partes[0]! };
  let n = 1;
  if (partes.length > 2 && SUFIXOS.has(partes.at(-1)!.toLowerCase())) n = 2;
  return { sobrenome: partes.slice(-n).join(" "), nome: partes.slice(0, -n).join(" ") };
}

const doiLimpo = (d?: string | null) => (d ? d.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim() : undefined);
const primeiro = <T,>(v: T[] | T | undefined | null) => (Array.isArray(v) ? v[0] : v ?? undefined);
const limpo = (s?: string | null) => (s ? s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : undefined);

// ------------------------------------------------------------------ Crossref

const TIPO_CROSSREF: Record<string, TipoObra> = {
  "journal-article": "artigo", book: "livro", monograph: "livro", "edited-book": "livro", "reference-book": "livro",
  "book-chapter": "capitulo", "book-part": "capitulo", "book-section": "capitulo", "proceedings-article": "anais", dissertation: "tese",
};

export function deCrossref(x: any): Obra {
  const ano = primeiro(x?.issued?.["date-parts"])?.[0] ?? primeiro(x?.published?.["date-parts"])?.[0] ?? primeiro(x?.["published-print"]?.["date-parts"])?.[0];
  const tipo = TIPO_CROSSREF[x?.type] ?? "outro";
  const doi = doiLimpo(x?.DOI);
  const retratado = (x?.["updated-by"] ?? []).some((u: any) => /retraction|withdrawal/i.test(u?.type ?? "")) || /^retract(ed|ion)/i.test(limpo(primeiro(x?.title)) ?? "");
  return {
    titulo: limpo(primeiro(x?.title)) ?? "(sem título)",
    subtitulo: limpo(primeiro(x?.subtitle)),
    autores: (x?.author ?? []).map((a: any) => (a.family ? { sobrenome: a.family, nome: a.given } : separarNome(a.name ?? ""))).filter((a: Autor) => a.sobrenome),
    ano: typeof ano === "number" ? ano : undefined,
    tipo,
    revista: tipo === "artigo" || tipo === "anais" ? limpo(primeiro(x?.["container-title"])) : undefined,
    volume: x?.volume, numero: x?.issue, paginas: x?.page,
    editora: limpo(x?.publisher), local: limpo(x?.["publisher-location"]),
    doi, isbn: primeiro(x?.ISBN)?.replace(/[^\dXx]/g, ""),
    url: x?.URL, idioma: x?.language,
    citacoes: x?.["is-referenced-by-count"],
    revisadoPorPares: tipo === "artigo",
    retratado,
    scielo: !!doi?.startsWith("10.1590/") || /scielo/i.test(x?.publisher ?? ""),
    base: "crossref",
  };
}

const mailto = () => { const e = lerConfigFontes().email; return e ? `&mailto=${encodeURIComponent(e)}` : ""; };

export async function crossrefPorDoi(doi: string) {
  const d = await pegarJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}${mailto().replace("&", "?")}`);
  return d?.message ? deCrossref(d.message) : null;
}

/** Busca por referência inteira (o Crossref é feito para isso: query.bibliographic). */
export async function crossrefPorReferencia(ref: string, linhas = 3) {
  const d = await pegarJson(`https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(ref.slice(0, 500))}&rows=${linhas}${mailto()}`);
  return ((d?.message?.items ?? []) as any[]).map(deCrossref);
}

export async function crossrefBusca(q: string, f: Filtros) {
  const filtros = [f.anoMin ? `from-pub-date:${f.anoMin}` : "", f.anoMax ? `until-pub-date:${f.anoMax}-12-31` : "", f.tipo === "artigo" ? "type:journal-article" : f.tipo === "livro" ? "type:book" : ""].filter(Boolean).join(",");
  const d = await pegarJson(`https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=20${filtros ? `&filter=${filtros}` : ""}${mailto()}`);
  return ((d?.message?.items ?? []) as any[]).map(deCrossref);
}

// ------------------------------------------------------------------ OpenAlex

const TIPO_OPENALEX: Record<string, TipoObra> = { article: "artigo", review: "artigo", book: "livro", "book-chapter": "capitulo", dissertation: "tese" };

export function deOpenalex(x: any): Obra {
  const src = x?.primary_location?.source;
  const tipo = TIPO_OPENALEX[x?.type] ?? (src?.type === "conference" ? "anais" : "outro");
  const b = x?.biblio ?? {};
  const doi = doiLimpo(x?.doi);
  return {
    titulo: limpo(x?.title ?? x?.display_name) ?? "(sem título)",
    autores: (x?.authorships ?? []).map((a: any) => separarNome(a?.author?.display_name ?? "")).filter((a: Autor) => a.sobrenome),
    ano: x?.publication_year ?? undefined,
    tipo,
    revista: tipo === "artigo" || tipo === "anais" ? limpo(src?.display_name) : undefined,
    volume: b.volume ?? undefined, numero: b.issue ?? undefined,
    paginas: b.first_page ? (b.last_page && b.last_page !== b.first_page ? `${b.first_page}-${b.last_page}` : b.first_page) : undefined,
    editora: tipo === "livro" || tipo === "capitulo" || tipo === "tese" ? limpo(src?.host_organization_name ?? src?.display_name) : undefined,
    doi,
    url: x?.open_access?.oa_url ?? x?.primary_location?.landing_page_url ?? undefined,
    idioma: x?.language ?? undefined,
    citacoes: x?.cited_by_count ?? 0,
    acessoAberto: !!x?.open_access?.is_oa,
    revisadoPorPares: tipo === "artigo" && src?.type === "journal",
    retratado: !!x?.is_retracted,
    doaj: !!src?.is_in_doaj,
    scielo: !!doi?.startsWith("10.1590/") || /scielo/i.test(`${src?.host_organization_name ?? ""} ${src?.display_name ?? ""}`),
    openalexId: typeof x?.id === "string" ? x.id.replace("https://openalex.org/", "") : undefined,
    base: "openalex",
  };
}

const CAMPOS_OA = "id,doi,title,display_name,publication_year,type,language,authorships,primary_location,biblio,open_access,cited_by_count,is_retracted";
function sufixoOpenalex() {
  const { email, chaveOpenalex } = lerConfigFontes();
  return `${email ? `&mailto=${encodeURIComponent(email)}` : ""}${chaveOpenalex ? `&api_key=${encodeURIComponent(chaveOpenalex)}` : ""}`;
}

export type Filtros = { anoMin?: number; anoMax?: number; idioma?: string; tipo?: "artigo" | "livro" | "tese" | ""; aberto?: boolean };

export async function openalexBusca(q: string, f: Filtros) {
  const filtros = ["is_retracted:false"];
  if (f.anoMin || f.anoMax) filtros.push(`publication_year:${f.anoMin ?? 1900}-${f.anoMax ?? new Date().getFullYear() + 1}`);
  if (f.idioma) filtros.push(`language:${f.idioma}`);
  if (f.tipo === "artigo") filtros.push("type:article|review");
  else if (f.tipo === "livro") filtros.push("type:book|book-chapter");
  else if (f.tipo === "tese") filtros.push("type:dissertation");
  if (f.aberto) filtros.push("open_access.is_oa:true");
  const d = await pegarJson(`https://api.openalex.org/works?search=${encodeURIComponent(q)}&filter=${filtros.join(",")}&per_page=25&select=${CAMPOS_OA}${sufixoOpenalex()}`);
  return ((d?.results ?? []) as any[]).map(deOpenalex);
}

export async function openalexPorDoi(doi: string) {
  const d = await pegarJson(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=${CAMPOS_OA}${sufixoOpenalex()}`);
  return d?.id ? deOpenalex(d) : null;
}

export async function openalexPorId(id: string) {
  if (!/^W\d+$/.test(id)) return null;
  const d = await pegarJson(`https://api.openalex.org/works/${id}?select=${CAMPOS_OA}${sufixoOpenalex()}`);
  return d?.id ? deOpenalex(d) : null;
}

export async function openalexPorReferencia(ref: string) {
  const d = await pegarJson(`https://api.openalex.org/works?search=${encodeURIComponent(ref.replace(/https?:\/\/\S+/g, "").slice(0, 300))}&per_page=3&select=${CAMPOS_OA}${sufixoOpenalex()}`);
  return ((d?.results ?? []) as any[]).map(deOpenalex);
}

// ------------------------------------------------------------------ Open Library (livros)

function deOpenLibrary(x: any, isbn?: string): Obra {
  return {
    titulo: limpo(x?.title) ?? "(sem título)",
    subtitulo: limpo(x?.subtitle),
    autores: (x?.authors ?? x?.author_name ?? []).map((a: any) => separarNome(typeof a === "string" ? a : a?.name ?? "")).filter((a: Autor) => a.sobrenome),
    ano: Number(String(x?.publish_date ?? x?.first_publish_year ?? "").match(/\d{4}/)?.[0]) || undefined,
    tipo: "livro",
    editora: limpo(typeof primeiro(x?.publishers) === "string" ? primeiro(x?.publishers) : primeiro(x?.publishers)?.name ?? primeiro(x?.publisher)),
    local: limpo(primeiro(x?.publish_places)?.name ?? primeiro(x?.publish_place)),
    isbn: isbn ?? primeiro(x?.isbn),
    url: x?.url ?? (x?.key ? `https://openlibrary.org${x.key}` : undefined),
    base: "openlibrary",
  };
}

export async function livroPorIsbn(isbn: string) {
  const d = await pegarJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const x = d?.[`ISBN:${isbn}`];
  return x ? deOpenLibrary(x, isbn) : null;
}

export async function livrosPorReferencia(ref: string, titulo?: string, autor?: string) {
  const campos = "&limit=5&fields=title,subtitle,author_name,first_publish_year,publisher,publish_place,isbn,key";
  const busca = titulo ? `title=${encodeURIComponent(titulo.slice(0, 150))}${autor ? `&author=${encodeURIComponent(autor)}` : ""}` : `q=${encodeURIComponent(ref.replace(/https?:\/\/\S+/g, "").slice(0, 200))}`;
  const d = await pegarJson(`https://openlibrary.org/search.json?${busca}${campos}`);
  return ((d?.docs ?? []) as any[]).map((x) => deOpenLibrary(x));
}

// ------------------------------------------------------------------ Google Livros (livros, inclusive editoras brasileiras)

function deGoogleLivros(x: any): Obra {
  const v = x?.volumeInfo ?? {};
  const isbn = (v.industryIdentifiers ?? []).find((i: any) => i.type === "ISBN_13")?.identifier ?? (v.industryIdentifiers ?? []).find((i: any) => i.type === "ISBN_10")?.identifier;
  return {
    titulo: limpo(v.title) ?? "(sem título)", subtitulo: limpo(v.subtitle),
    autores: (v.authors ?? []).map((a: string) => separarNome(a)).filter((a: Autor) => a.sobrenome),
    ano: Number(String(v.publishedDate ?? "").slice(0, 4)) || undefined,
    tipo: "livro", editora: limpo(v.publisher), isbn, url: v.infoLink, idioma: v.language,
    base: "googlebooks",
  };
}

/** API pública do Google Livros (sem chave). Não é o Google Acadêmico: é o catálogo de livros. */
export async function googleLivros(titulo: string, autor?: string) {
  const q = `intitle:"${titulo.slice(0, 150).replace(/"/g, "")}"${autor ? `+inauthor:${autor.split(/\s+/).at(-1)}` : ""}`;
  const d = await pegarJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q).replace(/%2B/g, "+")}&maxResults=3&printType=books`);
  return ((d?.items ?? []) as any[]).map(deGoogleLivros);
}

export async function googleLivroPorIsbn(isbn: string) {
  const d = await pegarJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&maxResults=1`);
  const x = d?.items?.[0];
  return x ? { ...deGoogleLivros(x), isbn } : null;
}

// ------------------------------------------------------------------ confiabilidade

export type Confiabilidade = { pontos: number; nivel: "alta" | "media" | "baixa"; motivos: string[] };

/** Pontua de 0 a 100. Retratado é sempre zero. */
export function confiabilidade(o: Obra, anoAtual = new Date().getFullYear()): Confiabilidade {
  if (o.retratado) return { pontos: 0, nivel: "baixa", motivos: ["RETRATADO: o artigo foi retirado pela revista. Não usar."] };
  const m: string[] = [];
  let p = 0;
  if (o.revisadoPorPares) { p += 30; m.push("revista com revisão por pares"); }
  else if (o.tipo === "livro" || o.tipo === "capitulo") { p += 20; m.push(o.editora ? `livro (${o.editora})` : "livro"); }
  else if (o.tipo === "tese") { p += 20; m.push("tese/dissertação"); }
  if (o.doi) { p += 15; m.push("tem DOI"); }
  if (o.doaj) { p += 10; m.push("revista no DOAJ"); }
  if (o.scielo) { p += 10; m.push("SciELO"); }
  const c = o.citacoes ?? 0;
  if (c > 0) { const pc = Math.min(25, Math.round(Math.log10(c + 1) * 10)); p += pc; m.push(`${c.toLocaleString("pt-BR")} citações`); }
  if (o.ano && anoAtual - o.ano <= 10) { p += 10; m.push("dos últimos 10 anos"); }
  if (o.acessoAberto) m.push("acesso aberto");
  p = Math.min(100, p);
  return { pontos: p, nivel: p >= 60 ? "alta" : p >= 35 ? "media" : "baixa", motivos: m };
}
