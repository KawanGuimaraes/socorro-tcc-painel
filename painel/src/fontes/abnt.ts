/**
 * Referências no padrão ABNT (NBR 6023:2018) e checagens de forma, sem internet.
 *
 * Regra de ouro: a referência é montada só com os dados que vieram da base (Crossref, OpenAlex,
 * Open Library…). Campo que falta fica marcado entre colchetes para o Kawan completar com o cliente,
 * nunca é inventado.
 */

export type Autor = { sobrenome: string; nome?: string };
export type TipoObra = "artigo" | "livro" | "capitulo" | "tese" | "anais" | "outro";

export type Obra = {
  titulo: string;
  subtitulo?: string;
  autores: Autor[];
  ano?: number;
  tipo: TipoObra;
  revista?: string;
  volume?: string;
  numero?: string;
  paginas?: string;
  editora?: string;
  local?: string;
  edicao?: string;
  doi?: string;
  isbn?: string;
  url?: string;
  idioma?: string;
  citacoes?: number;
  acessoAberto?: boolean;
  revisadoPorPares?: boolean;
  retratado?: boolean;
  doaj?: boolean;
  scielo?: boolean;
  openalexId?: string;
  base: "crossref" | "openalex" | "openlibrary" | "googlebooks";
};

/** Pedaço de texto; negrito é o destaque do título exigido pela norma. */
export type Trecho = { t: string; negrito?: boolean };

const MESES = ["jan.", "fev.", "mar.", "abr.", "maio", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."];
export const dataAcesso = (d = new Date()) => {
  const p = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "numeric", month: "numeric", year: "numeric" }).formatToParts(d);
  const v = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return `${v("day")} ${MESES[v("month") - 1]} ${v("year")}`;
};

const limpar = (s?: string) => (s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const semPonto = (s: string) => s.replace(/[.\s]+$/, "");

function autorAbnt(a: Autor) {
  const sob = limpar(a.sobrenome).toLocaleUpperCase("pt-BR");
  const nome = limpar(a.nome);
  return nome ? `${sob}, ${nome}` : sob;
}

/** Até três autores, todos; quatro ou mais, o primeiro seguido de "et al." (NBR 6023:2018, 8.1.1.2). */
export function autoresAbnt(autores: Autor[]) {
  const v = autores.filter((a) => limpar(a.sobrenome));
  if (!v.length) return "";
  if (v.length > 3) return `${autorAbnt(v[0]!)} et al.`;
  return v.map(autorAbnt).join("; ");
}

function paginasAbnt(p?: string) {
  const s = limpar(p).replace(/[–—]/g, "-");
  if (!s) return "";
  return `p. ${s}`;
}

/** Referência em trechos (para tela e .docx) a partir dos metadados da base. */
export function referenciaAbnt(o: Obra, acesso = dataAcesso()): Trecho[] {
  const out: Trecho[] = [];
  const add = (t: string, negrito = false) => { if (t) out.push({ t, negrito }); };
  const autores = autoresAbnt(o.autores);
  const titulo = semPonto(limpar(o.titulo));
  const sub = semPonto(limpar(o.subtitulo));
  const ano = o.ano ? String(o.ano) : "[ano não informado]";
  if (autores) add(`${semPonto(autores)}. `);

  if (o.tipo === "artigo" || (o.revista && o.tipo !== "livro")) {
    // Artigo: título sem destaque, revista em negrito.
    add(`${titulo}${sub ? `: ${sub}` : ""}. `);
    add(semPonto(limpar(o.revista)) || "[revista não informada]", true);
    const partes = [o.local ? limpar(o.local) : "", o.volume ? `v. ${limpar(o.volume)}` : "", o.numero ? `n. ${limpar(o.numero)}` : "", paginasAbnt(o.paginas), ano].filter(Boolean);
    add(`, ${partes.join(", ")}.`);
  } else {
    // Livro, tese e outros: título em negrito, subtítulo sem destaque.
    if (!autores) {
      // Sem autor, a entrada é pela primeira palavra do título, em maiúsculas.
      const [primeira, ...resto] = titulo.split(" ");
      add(`${(primeira ?? "").toLocaleUpperCase("pt-BR")}${resto.length ? ` ${resto.join(" ")}` : ""}`, true);
    } else add(titulo, true);
    add(`${sub ? `: ${sub}` : ""}. `);
    if (o.edicao && !/^1\b/.test(o.edicao)) add(`${limpar(o.edicao).replace(/\D+$/, "")}. ed. `);
    if (o.tipo === "tese") add(`${ano}. Tese ou dissertação (${"[grau e curso a conferir]"}) – ${limpar(o.editora) || "[instituição não informada]"}, ${limpar(o.local) || "[S. l.]"}, ${ano}.`);
    else add(`${limpar(o.local) || "[S. l.]"}: ${limpar(o.editora) || "[s. n.]"}, ${ano}.`);
  }
  if (o.doi) add(` DOI: ${o.doi}.`);
  const url = o.doi ? `https://doi.org/${o.doi}` : o.url;
  if (url && (o.doi || o.acessoAberto || o.base !== "openlibrary")) add(` Disponível em: ${url}. Acesso em: ${acesso}.`);
  return out;
}

export const textoDe = (t: Trecho[]) => t.map((x) => x.t).join("");
export const htmlDe = (t: Trecho[], esc: (s: string) => string) => t.map((x) => (x.negrito ? `<b>${esc(x.t)}</b>` : esc(x.t))).join("");

// ------------------------------------------------------------------ lista de referências do cliente

export const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const INICIO_REF = /^(?:[A-ZÀ-Ý][A-ZÀ-Ý'’\- ]{1,}(?:,|\.)\s|[A-ZÀ-Ý][A-ZÀ-Ý]+\s(?:[A-ZÀ-Ý]+\s?){0,6}\.)/u;

/** Separa a lista colada em referências. Aceita uma por parágrafo ou linhas quebradas no meio. */
export function separarReferencias(texto: string): string[] {
  const linhas = texto.replace(/\r/g, "").split("\n").map((l) => l.replace(/^\s*(?:\[\d+\]|\d+[.)])\s*/, "").trim());
  const temBranco = /\n\s*\n/.test(texto.trim());
  const refs: string[] = [];
  let atual = "";
  for (const l of linhas) {
    if (!l) { if (atual) refs.push(atual); atual = ""; continue; }
    if (/^refer[eê]ncias(\s+bibliogr[aá]ficas)?:?$/i.test(l)) continue;
    const nova = !temBranco ? INICIO_REF.test(l) || !atual : false;
    if (nova && atual) { refs.push(atual); atual = l; } else atual = atual ? `${atual} ${l}` : l;
  }
  if (atual) refs.push(atual);
  return refs.map((r) => r.replace(/\s+/g, " ").trim()).filter((r) => r.length >= 15);
}

export type Partes = { titulo?: string; doi?: string; isbn?: string; ano?: number; sobrenome?: string; sobrenomes: string[]; url?: string; online: boolean };

export function extrairPartes(ref: string): Partes {
  const doi = ref.match(/\b(10\.\d{4,9}\/[^\s"<>]+?)(?=[.,;]?(?:\s|$))/)?.[1];
  const isbnBruto = ref.match(/ISBN[:\s]*([\d\-–\sXx]{10,20})/i)?.[1];
  const isbn = isbnBruto?.replace(/[^\dXx]/g, "");
  // Sem DOI, ISBN e links, para não confundir "10.1590" ou números de URL com o ano.
  const semCodigos = ref.replace(/\b10\.\d{4,9}\/\S+/g, " ").replace(/https?:\/\/\S+/g, " ").replace(/ISBN[:\s]*[\d\-–\sXx]{10,20}/gi, " ");
  const anos = [...semCodigos.matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map((m) => Number(m[1]));
  const anoAtual = new Date().getFullYear();
  // O ano da publicação costuma ser o último antes do "Disponível em"/"Acesso em".
  const corte = semCodigos.search(/Dispon[ií]vel em|Acesso em/i);
  const anosAntes = [...(corte > 0 ? semCodigos.slice(0, corte) : semCodigos).matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map((m) => Number(m[1])).filter((a) => a <= anoAtual + 1);
  const ano = anosAntes.at(-1) ?? anos.filter((a) => a <= anoAtual + 1).at(-1);
  // Autores: blocos "SOBRENOME, Nome" separados por ";" antes do primeiro ponto final do título.
  const cab = ref.split(/\.\s(?=[A-ZÀ-Ý0-9“"])/u)[0] ?? "";
  const sobrenomes = cab.split(";").map((a) => a.split(",")[0]!.trim()).filter((s) => s && s.length <= 60 && !/\d/.test(s));
  const url = ref.match(/https?:\/\/[^\s<>"]+[^\s<>".,;)]/)?.[0];
  // Título: o trecho logo depois dos autores, até o ponto (ou os dois-pontos do subtítulo).
  const depois = ref.slice(cab.length).replace(/^\.\s*/, "");
  const titulo = depois.split(/[.:](?:\s|$)/u)[0]?.trim() || undefined;
  return { titulo, doi: doi?.replace(/[.)]+$/, ""), isbn: isbn && (isbn.length === 10 || isbn.length === 13) ? isbn : undefined, ano, sobrenome: sobrenomes[0], sobrenomes, url, online: !!url };
}

export type Aviso = { regra: string; texto: string };

/** Conferência de forma pela NBR 6023:2018. São avisos para o Kawan olhar, não correções automáticas. */
export function checarForma(ref: string, anterior?: string): Aviso[] {
  const a: Aviso[] = [];
  const p = extrairPartes(ref);
  const primeiro = ref.split(/[,.;]/)[0]!.trim();
  if (primeiro && /[a-zà-ÿ]/.test(primeiro) && !/^[A-ZÀ-Ý]+(?:\s[A-ZÀ-Ý]+)*$/.test(primeiro)) {
    a.push({ regra: "8.1.1", texto: "Entrada (sobrenome do autor ou primeira palavra do título) deve vir em MAIÚSCULAS." });
  }
  if (!p.ano) a.push({ regra: "8.6", texto: "Não achei o ano de publicação." });
  if (p.online && !/Dispon[ií]vel em:/i.test(ref)) a.push({ regra: "7.1.3", texto: "Documento on-line: falta \"Disponível em:\" antes do link." });
  if (p.online && !/Acesso em:/i.test(ref)) a.push({ regra: "7.1.3", texto: "Documento on-line: falta \"Acesso em:\" com a data." });
  if (/doi\.org\//i.test(ref) && !/DOI:\s*10\./.test(ref)) a.push({ regra: "7.1.4", texto: "O DOI deve aparecer como \"DOI: 10.xxxx/…\"." });
  const artigo = /\bv\.\s*\d|\bn\.\s*\d/.test(ref);
  if (!artigo && !p.doi && !p.online && !/[A-ZÀ-Ý][^:.;]{1,40}:\s*[^,.;]+,\s*(?:\[?\d{4})/u.test(ref)) {
    a.push({ regra: "8.7", texto: "Livro: confira \"Local: Editora, ano\" (use [S. l.] ou [s. n.] quando faltar)." });
  }
  if (artigo && !/\bp\.\s*\d/.test(ref) && !p.doi) a.push({ regra: "7.7", texto: "Artigo: faltam as páginas inicial e final (p. 10-25) ou o DOI." });
  if (/\bet\.?\s*al\b/i.test(ref) && !/\bet al\./.test(ref)) a.push({ regra: "8.1.1.2", texto: "Escreva \"et al.\" (minúsculo, com ponto)." });
  if (anterior) {
    const chave = (s: string) => normal(s).replace(/[^a-z0-9 ]/g, "").trim();
    if (chave(ref).localeCompare(chave(anterior), "pt-BR") < 0) a.push({ regra: "9.1", texto: "Fora da ordem alfabética (vem antes da referência anterior)." });
  }
  return a;
}

// ------------------------------------------------------------------ citações no texto × lista

export type Citacao = { autor: string; ano: string; trecho: string };

const PALAVRA = "[A-ZÀ-Ý][A-Za-zÀ-ÿ'’\\-]+";

export function extrairCitacoes(corpo: string): Citacao[] {
  const out: Citacao[] = [];
  // (SOBRENOME, 2020), (SILVA; SOUZA, 2019, p. 12), (SILVA et al., 2018a)
  for (const m of corpo.matchAll(/\(([^()]{3,200}?\b\d{4}[a-z]?[^()]*)\)/g)) {
    // ";" separa autores da mesma obra (SOUZA; LIMA, 2013) e também obras diferentes (SOUZA, 2013; GIL, 2008):
    // junta os pedaços sem ano com o próximo que tem ano.
    let autores: string[] = [];
    for (const parte of m[1]!.split(";").map((x) => x.trim())) {
      const x = parte.match(new RegExp(`^(?:apud\\s+)?(${PALAVRA}(?:\\s+${PALAVRA})*)(?:\\s+et al\\.?)?(?:\\s*(?:e|&)\\s*${PALAVRA})?(?:,\\s*(\\d{4}[a-z]?))?`, "u"));
      if (!x) { autores = []; continue; }
      autores.push(x[1]!);
      if (x[2]) { out.push({ autor: autores[0]!, ano: x[2], trecho: m[0] }); autores = []; }
    }
  }
  // Silva (2020), Silva e Souza (2019, p. 3), Silva et al. (2018)
  for (const m of corpo.matchAll(new RegExp(`(${PALAVRA})(?:\\s+et al\\.?|\\s+e\\s+${PALAVRA})?\\s+\\((\\d{4}[a-z]?)(?:,\\s*p\\.[^)]*)?\\)`, "gu"))) {
    if (/^(Em|No|Na|De|Do|Da|Segundo|Conforme|Para|Lei|Figura|Tabela|Quadro|Gráfico)$/i.test(m[1]!)) continue;
    out.push({ autor: m[1]!, ano: m[2]!, trecho: m[0] });
  }
  return out;
}

/** Citação direta ("…" ou recuada) sem a página logo em seguida. */
export function diretasSemPagina(corpo: string) {
  const out: string[] = [];
  for (const m of corpo.matchAll(/[”"]\s*\(([^()]{3,120}?\d{4}[a-z]?)\)/g)) {
    if (!/\bp\.\s*\d/.test(m[1]!)) out.push(m[0].trim());
  }
  return out;
}

export function cruzarCitacoes(corpo: string, referencias: string[]) {
  const citacoes = extrairCitacoes(corpo);
  const refs = referencias.map((r) => {
    const p = extrairPartes(r);
    return { ref: r, sobrenomes: p.sobrenomes.map((s) => normal(s.split(/\s+/).at(-1)!)), ano: p.ano ? String(p.ano) : "" };
  });
  const usadas = new Set<number>();
  const semReferencia: Citacao[] = [];
  const vistas = new Set<string>();
  for (const c of citacoes) {
    const ultimo = normal(c.autor.split(/\s+/).at(-1)!);
    const ano = c.ano.replace(/[a-z]$/, "");
    const i = refs.findIndex((r) => r.ano === ano && r.sobrenomes.some((s) => s === ultimo || s === normal(c.autor)));
    if (i >= 0) usadas.add(i);
    else {
      const k = `${ultimo}|${c.ano}`;
      if (!vistas.has(k)) { vistas.add(k); semReferencia.push(c); }
    }
  }
  return {
    totalCitacoes: citacoes.length,
    semReferencia,
    naoCitadas: refs.filter((_, i) => !usadas.has(i)).map((r) => r.ref),
    diretasSemPagina: diretasSemPagina(corpo),
  };
}

// ------------------------------------------------------------------ comparação com o que a base achou

const PALAVRAS_VAZIAS = new Set("a o as os de da do das dos e em no na nos nas um uma para por com sobre the of and in on for to an".split(" "));
const tokens = (s: string) => normal(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((t) => t.length > 1 && !PALAVRAS_VAZIAS.has(t));

/** Quanto do título da base aparece no texto da referência (0 a 1). */
export function coberturaTitulo(titulo: string, ref: string) {
  const tt = tokens(titulo);
  if (!tt.length) return 0;
  const r = new Set(tokens(ref));
  return tt.filter((t) => r.has(t)).length / tt.length;
}

export type Status = "encontrada" | "divergente" | "nao_encontrada";

export function comparar(ref: string, o: Obra): { status: Status; cobertura: number; diferencas: string[] } {
  const p = extrairPartes(ref);
  const titulo = `${o.titulo}${o.subtitulo ? ` ${o.subtitulo}` : ""}`;
  const cobertura = Math.max(coberturaTitulo(o.titulo, ref), coberturaTitulo(titulo, ref));
  const diferencas: string[] = [];
  const sobrenomesBase = o.autores.map((a) => normal(a.sobrenome.split(/\s+/).at(-1) ?? ""));
  const sobrenomeRef = p.sobrenome ? normal(p.sobrenome.split(/\s+/).at(-1)!) : "";
  const autorBate = !sobrenomeRef || !sobrenomesBase.length || sobrenomesBase.includes(sobrenomeRef) || normal(ref).includes(sobrenomesBase[0] ?? "\u0000");
  const doiBate = !!(p.doi && o.doi && p.doi.toLowerCase() === o.doi.toLowerCase());
  if (p.ano && o.ano && Math.abs(p.ano - o.ano) >= 1) diferencas.push(`ano: na lista ${p.ano}, na base ${o.ano}`);
  if (!autorBate) diferencas.push(`autor: na lista ${p.sobrenome}, na base ${o.autores.slice(0, 3).map((a) => a.sobrenome).join("; ")}`);
  if (cobertura < 0.8) diferencas.push(`título na base: "${limpar(titulo)}"`);
  if (p.doi && o.doi && !doiBate) diferencas.push(`DOI: na lista ${p.doi}, na base ${o.doi}`);
  if (doiBate && cobertura >= 0.5) return { status: diferencas.length ? "divergente" : "encontrada", cobertura, diferencas: diferencas.filter((d) => !d.startsWith("título") || cobertura < 0.6) };
  if (cobertura >= 0.8 && autorBate && !diferencas.length) return { status: "encontrada", cobertura, diferencas };
  if (cobertura >= 0.6 && (autorBate || (p.ano && o.ano === p.ano))) return { status: "divergente", cobertura, diferencas };
  return { status: "nao_encontrada", cobertura, diferencas: [] };
}

// ------------------------------------------------------------------ Google Acadêmico (só link, abre no navegador)

export function linkScholar(busca: string, f: { anoMin?: number; anoMax?: number; idioma?: string } = {}) {
  const q = new URLSearchParams({ hl: "pt-BR", q: busca.slice(0, 250) });
  if (f.anoMin) q.set("as_ylo", String(f.anoMin));
  if (f.anoMax) q.set("as_yhi", String(f.anoMax));
  if (f.idioma === "pt") q.set("lr", "lang_pt");
  return `https://scholar.google.com/scholar?${q}`;
}
