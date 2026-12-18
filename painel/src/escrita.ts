/**
 * Auxiliar de escrita: correções rápidas num trecho colado no painel.
 *
 *   checagem rápida  regras locais (sem IA, sem internet): espaços, pontuação, palavra repetida e erros comuns.
 *   forma            a IA de Conexões aponta ortografia, gramática, concordância, crase e pontuação.
 *   clareza          também reformula frases confusas, longas ou ambíguas.
 *   reescrita        reescreve o trecho no registro acadêmico; a diferença é marcada palavra a palavra.
 *
 * Regra que vale para os três modos de IA: o texto é do aluno. Nada de ideia, dado, exemplo, citação ou
 * referência nova, e citação direta (entre aspas ou recuada) fica como está. Cada mudança volta como
 * sugestão separada para o Kawan aceitar ou descartar na tela; nada é aplicado sozinho.
 */
import fs from "node:fs";
import path from "node:path";

import { chamarIa, ErroIa, iaAtiva } from "./ia.js";
import { conferirUso, registrarUso } from "./integridade.js";
import { ErroValidacao } from "./negocio.js";
import { pastaDoPedido } from "./trabalho.js";

export type Modo = "forma" | "clareza" | "reescrita";
export const MODOS: Modo[] = ["forma", "clareza", "reescrita"];
export type Sugestao = { inicio: number; fim: number; original: string; sugestao: string; motivo: string; tipo: string; origem: "regra" | "ia" };

export const LIMITE: Record<Modo | "checagem", number> = { checagem: 60_000, forma: 12_000, clareza: 12_000, reescrita: 4_000 };

function textoValido(t: unknown, limite: number) {
  const s = String(t ?? "").replace(/\r\n?/g, "\n");
  if (!s.trim()) throw new ErroValidacao("cole um texto");
  if (s.length > limite) throw new ErroValidacao(`texto grande demais para este modo (máximo ${limite.toLocaleString("pt-BR")} caracteres). Mande por partes.`);
  return s;
}

// ------------------------------------------------------------------ checagem rápida (regras locais)

const L = "\\p{L}\\p{N}";
const ANTES = `(?<![${L}])`, DEPOIS = `(?![${L}])`;
const palavra = (s: string) => new RegExp(`${ANTES}(?:${s})${DEPOIS}`, "giu");

type Regra = { re: RegExp; troca: string | ((m: RegExpExecArray) => string); motivo: string; tipo: string };

const REGRAS: Regra[] = [
  { re: / {2,}/g, troca: " ", motivo: "Espaço duplo.", tipo: "espaçamento" },
  { re: /[ \t]+(?=[,.;:!?)])/g, troca: "", motivo: "Sem espaço antes da pontuação.", tipo: "pontuação" },
  { re: new RegExp(`([,;])(?=[\\p{L}])`, "gu"), troca: (m) => `${m[1]} `, motivo: "Falta espaço depois da pontuação.", tipo: "pontuação" },
  { re: /(?<=\p{Ll}{2})([.!?])(?=\p{Lu}\p{Ll})/gu, troca: (m) => `${m[1]} `, motivo: "Falta espaço depois do ponto.", tipo: "pontuação" },
  { re: new RegExp(`${ANTES}([\\p{L}]+)\\s+\\1${DEPOIS}`, "giu"), troca: (m) => m[1]!, motivo: "Palavra repetida.", tipo: "repetição" },
  { re: palavra("concerteza"), troca: "com certeza", motivo: "Escreve-se separado: com certeza.", tipo: "ortografia" },
  { re: palavra("derrepente"), troca: "de repente", motivo: "Escreve-se separado: de repente.", tipo: "ortografia" },
  { re: palavra("apartir"), troca: "a partir", motivo: "Escreve-se separado: a partir.", tipo: "ortografia" },
  { re: palavra("porisso"), troca: "por isso", motivo: "Escreve-se separado: por isso.", tipo: "ortografia" },
  { re: palavra("seje"), troca: "seja", motivo: "A forma correta é seja.", tipo: "ortografia" },
  { re: palavra("esteje"), troca: "esteja", motivo: "A forma correta é esteja.", tipo: "ortografia" },
  { re: palavra("menas"), troca: "menos", motivo: "Menos não varia.", tipo: "gramática" },
  { re: palavra("houveram"), troca: "houve", motivo: "Haver no sentido de existir é impessoal: houve.", tipo: "concordância" },
  { re: palavra("tratam-se de"), troca: "trata-se de", motivo: "Trata-se de é impessoal e fica no singular.", tipo: "concordância" },
  { re: palavra("fazem (\\d+|dois|duas|três|quatro|cinco|seis|sete|oito|nove|dez|muitos|vários) (anos|meses|dias|semanas|séculos|décadas)"), troca: (m) => `faz ${m[1]} ${m[2]}`, motivo: "Fazer indicando tempo é impessoal: faz.", tipo: "concordância" },
  { re: palavra("há (\\d+|\\p{L}+) (anos|meses|dias|semanas|séculos|décadas) atrás"), troca: (m) => `há ${m[1]} ${m[2]}`, motivo: "Há já indica passado; atrás é redundante.", tipo: "redundância" },
  { re: palavra("a muito tempo"), troca: "há muito tempo", motivo: "Tempo passado pede há.", tipo: "gramática" },
  { re: palavra("ao meu ver"), troca: "a meu ver", motivo: "A expressão é a meu ver.", tipo: "gramática" },
  { re: palavra("entre eu e"), troca: "entre mim e", motivo: "Depois de preposição: mim.", tipo: "gramática" },
  { re: palavra("para mim ([\\p{L}]+(?:ar|er|ir))"), troca: (m) => `para eu ${m[1]}`, motivo: "Antes de verbo no infinitivo, o sujeito é eu.", tipo: "gramática" },
  { re: palavra("a nível de"), troca: "em relação a", motivo: "\"A nível de\" é modismo; prefira \"em relação a\" ou \"no âmbito de\".", tipo: "estilo" },
  { re: palavra("afim de"), troca: "a fim de", motivo: "Com sentido de finalidade, escreve-se a fim de.", tipo: "ortografia" },
  { re: palavra("subir para cima|descer para baixo|elo de ligação|encarar de frente|planos para o futuro"), troca: (m) => m[0]!.split(" ")[0]!, motivo: "Redundância (pleonasmo).", tipo: "redundância" },
];

const comCaixa = (orig: string, nova: string) => (orig[0] && orig[0] !== orig[0].toLowerCase() && nova ? nova[0]!.toUpperCase() + nova.slice(1) : nova);

/** Regras locais. Não se sobrepõem: a primeira regra que pega um trecho fica com ele. */
export function checarLocal(texto: unknown): Sugestao[] {
  const t = textoValido(texto, LIMITE.checagem);
  const out: Sugestao[] = [];
  const ocupado = (i: number, f: number) => out.some((s) => i < s.fim && f > s.inicio);
  for (const r of REGRAS) {
    r.re.lastIndex = 0;
    for (let m = r.re.exec(t); m; m = r.re.exec(t)) {
      if (m[0] === "") { r.re.lastIndex++; continue; }
      const inicio = m.index, fim = m.index + m[0].length;
      if (ocupado(inicio, fim)) continue;
      const nova = comCaixa(m[0], typeof r.troca === "string" ? r.troca : r.troca(m));
      if (nova === m[0]) continue;
      out.push({ inicio, fim, original: m[0], sugestao: nova, motivo: r.motivo, tipo: r.tipo, origem: "regra" });
    }
  }
  return out.sort((a, b) => a.inicio - b.inicio);
}

// ------------------------------------------------------------------ utilidades de texto

/** Aplica as sugestões (posições do texto original), de trás para frente. */
export function aplicar(texto: string, sugestoes: Pick<Sugestao, "inicio" | "fim" | "sugestao">[]) {
  let s = texto;
  for (const x of [...sugestoes].sort((a, b) => b.inicio - a.inicio)) s = s.slice(0, x.inicio) + x.sugestao + s.slice(x.fim);
  return s;
}

/** Acha no texto cada trecho citado pela IA, em ordem e sem sobrepor. O que não for achado é descartado. */
export function localizar(texto: string, itens: { original?: unknown; sugestao?: unknown; motivo?: unknown; tipo?: unknown }[]): Sugestao[] {
  const out: Sugestao[] = [];
  let cursor = 0;
  for (const it of itens) {
    const original = String(it.original ?? ""), sugestao = String(it.sugestao ?? "");
    if (!original || original === sugestao) continue;
    let i = texto.indexOf(original, cursor);
    if (i < 0) i = texto.indexOf(original); // a IA às vezes devolve fora de ordem
    while (i >= 0 && out.some((s) => i < s.fim && i + original.length > s.inicio)) i = texto.indexOf(original, i + 1);
    if (i < 0) continue;
    out.push({ inicio: i, fim: i + original.length, original, sugestao, motivo: String(it.motivo ?? "").slice(0, 300), tipo: String(it.tipo ?? "ajuste").slice(0, 30), origem: "ia" });
    cursor = i + original.length;
  }
  return out.sort((a, b) => a.inicio - b.inicio);
}

/** Diferença palavra a palavra entre o original e a reescrita, agrupada em trechos. */
export function diferenca(a: string, b: string): Sugestao[] {
  const tok = (s: string) => s.match(/\s+|[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu) ?? [];
  const x = tok(a), y = tok(b);
  const n = x.length, m = y.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  // posições de cada token no texto original
  const pos: number[] = []; let p = 0; for (const t of x) { pos.push(p); p += t.length; } pos.push(p);
  const out: Sugestao[] = [];
  let i = 0, j = 0;
  let aberto: { i0: number; nova: string } | null = null;
  const fechar = (iFim: number) => {
    if (!aberto) return;
    const original = a.slice(pos[aberto.i0], pos[iFim]);
    if (original !== aberto.nova) out.push({ inicio: pos[aberto.i0]!, fim: pos[iFim]!, original, sugestao: aberto.nova, motivo: "Reescrita", tipo: "reescrita", origem: "ia" });
    aberto = null;
  };
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      // um espaço igual entre duas mudanças entra na mesma mudança, para não picar demais
      if (aberto && /^\s+$/.test(x[i]!) && i + 1 < n && j + 1 < m && x[i + 1] !== y[j + 1]) { aberto.nova += y[j]; i++; j++; continue; }
      fechar(i); i++; j++;
    } else if (j < m && (i === n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) { aberto ??= { i0: i, nova: "" }; aberto.nova += y[j]; j++; }
    else { aberto ??= { i0: i, nova: "" }; i++; }
  }
  fechar(n);
  return out;
}

/** Tira o JSON da resposta (às vezes vem dentro de ```json … ```). */
export function lerJsonIa(resposta: string): any {
  const t = resposta.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  const i = t.indexOf("{"), f = t.lastIndexOf("}");
  if (i < 0 || f < i) throw new ErroIa("A IA não devolveu as correções no formato esperado. Tente de novo.");
  try { return JSON.parse(t.slice(i, f + 1)); } catch { throw new ErroIa("A IA devolveu as correções num formato quebrado. Tente de novo."); }
}

// ------------------------------------------------------------------ IA

const REGRAS_GERAIS = `Você é revisor de textos acadêmicos do Socorro TCC (português do Brasil, norma culta, ABNT).
O texto é do aluno e continua sendo dele. Regras que nunca podem ser quebradas:
- Não acrescente ideia, argumento, dado, exemplo, citação, autor, ano nem referência que não estejam no texto. Não tire informação.
- Citação direta (entre aspas ou em bloco recuado) fica exatamente como está, mesmo com erro: ela reproduz a fonte.
- Mantenha chamadas de citação, como (SILVA, 2020, p. 15) ou Silva (2020), números, siglas, nomes próprios e termos técnicos.
- Não invente nem "corrija" fatos; você só mexe na língua.`;

const PEDIDO: Record<Exclude<Modo, "reescrita">, string> = {
  forma: `Aponte só erros de forma: ortografia, acentuação, crase, concordância, regência, colocação pronominal e pontuação.
Não troque palavras certas por sinônimos nem mude a ordem das frases.`,
  clareza: `Aponte erros de forma (ortografia, acentuação, crase, concordância, regência, pontuação) e também frases confusas,
longas demais, ambíguas ou com repetição, propondo uma versão mais clara com as mesmas ideias. Prefira mudanças pequenas.`,
};

const FORMATO = `Responda só com JSON, sem comentário fora dele, neste formato:
{"correcoes":[{"original":"trecho copiado EXATAMENTE do texto, curto mas único","sugestao":"como fica","motivo":"explicação curta em português","tipo":"ortografia|acentuação|crase|concordância|regência|pontuação|clareza|repetição|estilo"}]}
As correções vêm na ordem em que aparecem no texto. Se não houver nada a corrigir, devolva {"correcoes":[]}.`;

export type ResultadoIa = { modo: Modo; ia: string; sugestoes: Sugestao[]; reescrito?: string; observacoes?: string; descartadas: number };

/**
 * Com `pedido`, a revisão entra no registro de uso de IA do pedido (IA e edital) e, se o edital veda esse
 * modo, é barrada antes de chamar a IA, a não ser que venha `ignorarRegra: true`.
 */
export async function revisarComIa(d: { texto?: unknown; modo?: unknown; instrucao?: unknown; pedido?: unknown; ignorarRegra?: unknown }, chamar = chamarIa): Promise<ResultadoIa> {
  const modo = String(d.modo ?? "forma") as Modo;
  if (!MODOS.includes(modo)) throw new ErroValidacao("modo inválido");
  const texto = textoValido(d.texto, LIMITE[modo]);
  const ativa = iaAtiva();
  const nomeIa = ativa ? `${ativa.nome} (${ativa.modelo})` : "IA";
  const instrucao = String(d.instrucao ?? "").trim().slice(0, 400);
  const pedido = d.pedido == null || d.pedido === "" ? null : Number(d.pedido);
  if (pedido !== null && (!Number.isInteger(pedido) || pedido <= 0)) throw new ErroValidacao("pedido inválido");
  if (pedido !== null) {
    const regra = conferirUso(pedido, modo);
    if (regra.situacao === "vedado" && d.ignorarRegra !== true) throw new ErroValidacao(`${regra.mensagem} Para revisar mesmo assim, marque "seguir fora da regra" (fica no registro do pedido).`);
  }
  const resultado = await revisarSemRegistro(modo, texto, instrucao, nomeIa, chamar);
  if (pedido !== null) {
    registrarUso(pedido, {
      uso: modo, ferramenta: nomeIa, origem: "auxiliar de escrita", ignorarRegra: d.ignorarRegra === true,
      descricao: `${resultado.sugestoes.length} sugestão(ões) para o Kawan aceitar ou descartar`, trecho: texto.trim().slice(0, 160), caracteres: texto.length,
    }, "Kawan");
  }
  return resultado;
}

async function revisarSemRegistro(modo: Modo, texto: string, instrucao: string, nomeIa: string, chamar: typeof chamarIa): Promise<ResultadoIa> {

  if (modo === "reescrita") {
    const sistema = `${REGRAS_GERAIS}
Reescreva o trecho no registro acadêmico: impessoal, claro, coeso, sem coloquialismo, mantendo o sentido, a ordem das ideias e o tamanho aproximado.
${instrucao ? `Pedido do revisor (só vale se não quebrar as regras acima): ${instrucao}\n` : ""}Responda só com JSON: {"reescrito":"o trecho reescrito, com as mesmas quebras de parágrafo","observacoes":"uma ou duas frases sobre o que mudou"}`;
    const r = lerJsonIa(await chamar({ sistema, mensagens: [{ papel: "usuario", texto }], json: true, maxTokens: 4000 }));
    const reescrito = String(r.reescrito ?? "").trim();
    if (!reescrito) throw new ErroIa("A IA não devolveu a reescrita. Tente de novo.");
    // mantém os espaços/quebras do começo e do fim do original
    const final = (texto.match(/^\s*/)?.[0] ?? "") + reescrito + (texto.match(/\s*$/)?.[0] ?? "");
    return { modo, ia: nomeIa, sugestoes: diferenca(texto, final), reescrito: final, observacoes: String(r.observacoes ?? "").slice(0, 600), descartadas: 0 };
  }

  const sistema = `${REGRAS_GERAIS}\n${PEDIDO[modo]}\n${instrucao ? `Pedido do revisor (só vale se não quebrar as regras acima): ${instrucao}\n` : ""}${FORMATO}`;
  const r = lerJsonIa(await chamar({ sistema, mensagens: [{ papel: "usuario", texto }], json: true, maxTokens: 6000 }));
  const itens = Array.isArray(r.correcoes) ? r.correcoes.slice(0, 300) : [];
  const sugestoes = localizar(texto, itens);
  return { modo, ia: nomeIa, sugestoes, descartadas: itens.length - sugestoes.length };
}

// ------------------------------------------------------------------ salvar na pasta do pedido

/** Grava o texto final em trabalho\ do pedido (.txt). Nunca sobrescreve: nome repetido ganha "(2)". */
export function salvarNoPedido(d: { pedido?: unknown; nome?: unknown; texto?: unknown }) {
  const id = Number(d.pedido);
  if (!Number.isInteger(id) || id <= 0) throw new ErroValidacao("pedido inválido");
  const texto = textoValido(d.texto, 200_000);
  const dir = path.join(pastaDoPedido(id), "trabalho");
  const base = (String(d.nome ?? "").trim() || `texto-revisado-${new Date().toISOString().slice(0, 10)}`).replace(/\.txt$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 100);
  let final = `${base}.txt`;
  for (let i = 2; fs.existsSync(path.join(dir, final)); i++) final = `${base} (${i}).txt`;
  fs.writeFileSync(path.join(dir, final), "\ufeff" + texto.replace(/\n/g, "\r\n"), "utf8");
  return { arquivo: final, pasta: "trabalho" };
}

export const estado = () => ({ ia: iaAtiva(), limites: LIMITE });
