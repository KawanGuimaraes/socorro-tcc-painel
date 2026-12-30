/**
 * Área de trabalho de cada pedido: onde o serviço acontece.
 *
 * Pasta no computador (painel/dados/pedidos/<id>-<nome>/):
 *   cliente\    o que o cliente mandou (copiado da ficha do WhatsApp) e o que você subir
 *   modelos\    modelo/manual da instituição (da biblioteca de materiais) ou diretrizes da revista
 *   trabalho\   suas versões de trabalho (revisada, marcada, slides…)
 *   entregas\   o que foi entregue ao cliente
 * O Claude Code roda no mesmo computador: lê e grava direto nessas pastas (os caminhos saem na API/MCP).
 *
 * No banco: checklist da revisão e pareceres no formato de banca (nota por critério + correções).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import type http from "node:http";
import path from "node:path";

import { PASTA_DADOS, RAIZ_PAINEL } from "./config.js";
import { agora, atualizar, inserir, registrarHistorico, rodar, todos, transacao, um } from "./db.js";
import { ErroValidacao } from "./negocio.js";
import { PASTA_DADOS_BOT } from "./whatsapp.js";

export const PASTA_PEDIDOS = path.resolve(process.env.PAINEL_PASTA_PEDIDOS || path.join(PASTA_DADOS, "pedidos"));
export const PASTA_MATERIAIS = path.resolve(process.env.PAINEL_PASTA_MATERIAIS || path.join(RAIZ_PAINEL, "..", "materiais"));
export const SUBPASTAS = ["cliente", "modelos", "trabalho", "entregas"] as const;
type Sub = (typeof SUBPASTAS)[number];

const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const nomeSeguro = (n: string) => path.basename(n).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 150) || "arquivo";

type PedidoBase = { id: number; cliente_id: number; titulo: string | null; tipo_trabalho: string | null; servicos: string | null; ficha_json: string | null };
function pedido(id: number) {
  const p = um<PedidoBase & { cliente_nome: string | null; instituicao: string | null; telefone: string | null; curso: string | null }>(
    `SELECT p.*, c.nome AS cliente_nome, c.instituicao, c.telefone, c.curso FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE p.id = ?`, id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  return p;
}

/** Pasta do pedido (cria na primeira vez). O nome leva o cliente para achar fácil no Explorer. */
export function pastaDoPedido(id: number) {
  const existente = fs.existsSync(PASTA_PEDIDOS) ? fs.readdirSync(PASTA_PEDIDOS).find((d) => d === String(id) || d.startsWith(`${id}-`)) : undefined;
  const p = existente ? null : pedido(id);
  const dir = path.join(PASTA_PEDIDOS, existente ?? `${id}${p?.cliente_nome ? `-${slug(p.cliente_nome)}` : ""}`);
  for (const s of SUBPASTAS) fs.mkdirSync(path.join(dir, s), { recursive: true });
  return dir;
}

function dentroDe(base: string, alvo: string) {
  const b = path.resolve(base) + path.sep;
  return path.resolve(alvo).startsWith(b);
}

/** Copia para cliente\ os arquivos que a pessoa mandou no WhatsApp e ainda não estão lá. */
export function trazerArquivosDoWhatsapp(id: number) {
  const p = pedido(id);
  const ficha = p.ficha_json ? (JSON.parse(p.ficha_json) as { arquivos?: { nome: string; caminho: string }[] }) : null;
  const dir = path.join(pastaDoPedido(id), "cliente");
  let n = 0;
  for (const a of ficha?.arquivos ?? []) {
    const origem = path.resolve(PASTA_DADOS_BOT, a.caminho);
    if (!dentroDe(PASTA_DADOS_BOT, origem) || !fs.existsSync(origem)) continue;
    const destino = path.join(dir, nomeSeguro(path.basename(a.caminho)));
    if (fs.existsSync(destino)) continue;
    fs.copyFileSync(origem, destino);
    n++;
  }
  return n;
}

export type Arquivo = { pasta: Sub; nome: string; tamanho: number; modificado: string; caminho: string };

export function listarArquivos(id: number): Arquivo[] {
  const dir = pastaDoPedido(id);
  const out: Arquivo[] = [];
  for (const s of SUBPASTAS) {
    for (const nome of fs.readdirSync(path.join(dir, s))) {
      const abs = path.join(dir, s, nome);
      const st = fs.statSync(abs);
      if (st.isFile() && !nome.startsWith(".")) out.push({ pasta: s, nome, tamanho: st.size, modificado: st.mtime.toISOString(), caminho: abs });
    }
  }
  return out.sort((a, b) => (a.pasta === b.pasta ? b.modificado.localeCompare(a.modificado) : SUBPASTAS.indexOf(a.pasta) - SUBPASTAS.indexOf(b.pasta)));
}

export function caminhoArquivo(id: number, pasta: string, nome: string) {
  if (!SUBPASTAS.includes(pasta as Sub)) throw new ErroValidacao("pasta inválida");
  const abs = path.join(pastaDoPedido(id), pasta, nomeSeguro(nome));
  if (!fs.existsSync(abs)) throw new ErroValidacao("arquivo não encontrado");
  return abs;
}

/** Recebe um arquivo do navegador (corpo bruto). Nome repetido ganha "(2)", para nunca sobrescrever versão. */
export async function receberArquivo(id: number, pasta: string, nome: string, req: http.IncomingMessage) {
  if (!SUBPASTAS.includes(pasta as Sub)) throw new ErroValidacao("pasta inválida");
  const dir = path.join(pastaDoPedido(id), pasta);
  let final = nomeSeguro(nome);
  const ext = path.extname(final), base = path.basename(final, ext);
  for (let i = 2; fs.existsSync(path.join(dir, final)); i++) final = `${base} (${i})${ext}`;
  const destino = path.join(dir, final);
  const saida = fs.createWriteStream(destino);
  let n = 0;
  try {
    for await (const pedaco of req) {
      n += (pedaco as Buffer).length;
      if (n > 500 * 1024 * 1024) throw new ErroValidacao("arquivo maior que 500 MB");
      if (!saida.write(pedaco)) await new Promise<void>((r) => saida.once("drain", () => r()));
    }
    await new Promise<void>((r, j) => saida.end((e?: Error | null) => (e ? j(e) : r())));
  } catch (e) {
    saida.destroy();
    await fsp.rm(destino, { force: true });
    throw e;
  }
  const p = pedido(id);
  registrarHistorico(p.cliente_id, id, "arquivo", `Pedido #${id}: arquivo "${final}" em ${pasta}.`);
  return { nome: final, pasta };
}

/** Abre a pasta do pedido no Explorer (Windows), Finder (Mac) ou gerenciador de arquivos (Linux). */
export function abrirPasta(id: number) {
  const dir = pastaDoPedido(id);
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [dir]] : process.platform === "darwin" ? ["open", [dir]] : ["xdg-open", [dir]];
  spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
  return dir;
}

// ------------------------------------------------------------------ materiais: modelos das instituições e revistas

/** CSV simples com aspas (o formato dos índices da biblioteca). */
export function lerCsv(texto: string) {
  const linhas: string[][] = [];
  let campo = "", linha: string[] = [], aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ",") { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(campo); campo = "";
      if (linha.some((x) => x)) linhas.push(linha);
      linha = [];
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  const [cab, ...resto] = linhas;
  return resto.map((l) => Object.fromEntries((cab ?? []).map((k, i) => [k.trim(), (l[i] ?? "").trim()])));
}

const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function indice(nome: "biblioteca-modelos" | "revistas") {
  const arq = path.join(PASTA_MATERIAIS, nome, "indice.csv");
  return fs.existsSync(arq) ? lerCsv(fs.readFileSync(arq, "utf8")) : [];
}

/** Modelos e manuais da biblioteca. Sem busca, tenta a instituição do cliente. */
export function buscarModelos(busca: string) {
  const termos = normal(busca).split(/[\s,·/-]+/).filter((t) => t.length >= 3 || /^[a-z]{2,}$/i.test(t));
  const todosModelos = indice("biblioteca-modelos").map((m) => {
    const local = m["Arquivo local"] ?? "";
    const abs = local.startsWith("arquivos/") ? path.join(PASTA_MATERIAIS, "biblioteca-modelos", local) : null;
    return { instituicao: m["Instituição"] ?? "", tipo: m["Tipo"] ?? "", titulo: m["Título"] ?? "", formato: m["Formato"] ?? "", atualizacao: m["Atualização"] ?? "", link: m["Link"] ?? "", arquivo: abs && fs.existsSync(abs) ? abs : null };
  });
  if (!termos.length) return todosModelos;
  return todosModelos.filter((m) => termos.some((t) => normal(m.instituicao).split(/[\s-]+/).includes(t) || normal(`${m.instituicao} ${m.titulo}`).includes(t)));
}

export function buscarRevistas(busca: string) {
  const t = normal(busca);
  return indice("revistas").filter((r) => !t || normal(Object.values(r).join(" ")).includes(t)).slice(0, 60);
}

/** Copia um arquivo da biblioteca para modelos\ do pedido. */
export function usarModelo(id: number, arquivo: string) {
  const abs = path.resolve(arquivo);
  if (!dentroDe(path.join(PASTA_MATERIAIS, "biblioteca-modelos"), abs) || !fs.existsSync(abs)) throw new ErroValidacao("modelo não encontrado na biblioteca");
  const destino = path.join(pastaDoPedido(id), "modelos", nomeSeguro(path.basename(abs)));
  fs.copyFileSync(abs, destino);
  const p = pedido(id);
  registrarHistorico(p.cliente_id, id, "arquivo", `Pedido #${id}: modelo "${path.basename(abs)}" copiado para a pasta do pedido.`);
  return destino;
}

// ------------------------------------------------------------------ checklist

const CHECKLIST: Record<string, string[]> = {
  "Antes de começar": [
    "Ler a ficha da triagem e o que o orientador pediu",
    "Conferir norma exigida (ABNT, APA, Vancouver ou manual da instituição) e baixar o modelo",
    "Salvar a versão original do cliente sem mexer (cliente\\)",
  ],
  "Estrutura (ABNT NBR 14724)": [
    "Capa e folha de rosto com os elementos obrigatórios",
    "Ficha catalográfica (quando a instituição exige)",
    "Resumo e abstract com palavras-chave",
    "Listas (ilustrações, tabelas, siglas) batendo com o texto",
    "Sumário com títulos e páginas iguais ao corpo",
  ],
  "Formatação": [
    "Papel A4, margens 3 cm (sup./esq.) e 2 cm (inf./dir.)",
    "Fonte 12 no texto, 10 em citações longas, notas e legendas",
    "Espaçamento 1,5; citações longas e referências em espaço simples",
    "Numeração de páginas a partir da introdução, contando desde a folha de rosto",
    "Títulos das seções numerados e com o mesmo padrão",
  ],
  "Citações e referências (NBR 10520 / NBR 6023)": [
    "Toda citação no texto está nas referências e vice-versa",
    "Citações diretas com página; longas com recuo de 4 cm",
    "Referências em ordem alfabética e no padrão da norma",
  ],
  "Conteúdo (formato banca)": [
    "Problema, objetivos e justificativa claros e coerentes",
    "Metodologia descrita de forma que outra pessoa conseguiria repetir",
    "Resultados respondem aos objetivos",
    "Conclusão retoma o problema sem trazer coisa nova",
  ],
  "Entrega": [
    "Parecer com nota por critério e lista de correções por prioridade",
    "Arquivo revisado em duas versões: limpa e com alterações marcadas",
    "Conferir que nada foi escrito pelo cliente no lugar dele (só orientação e ajustes de forma)",
  ],
};

export function checklistDe(id: number) {
  let itens = todos<{ id: number; grupo: string; texto: string; feito: number; observacao: string | null }>("SELECT * FROM checklist WHERE pedido_id = ? ORDER BY ordem, id", id);
  if (!itens.length) {
    pedido(id);
    transacao(() => {
      let ordem = 0;
      for (const [grupo, lista] of Object.entries(CHECKLIST)) for (const texto of lista) inserir("checklist", { pedido_id: id, grupo, texto, ordem: ordem++ });
    });
    itens = todos("SELECT * FROM checklist WHERE pedido_id = ? ORDER BY ordem, id", id);
  }
  return itens;
}

export function marcarItem(itemId: number, d: { feito?: unknown; observacao?: unknown }) {
  if (!um("SELECT id FROM checklist WHERE id = ?", itemId)) throw new ErroValidacao("item não encontrado");
  const mudar: Record<string, number | string | null> = {};
  if (d.feito !== undefined) mudar.feito = d.feito ? 1 : 0;
  if (d.observacao !== undefined) mudar.observacao = d.observacao ? String(d.observacao).slice(0, 1000) : null;
  atualizar("checklist", itemId, mudar);
}

export function novoItem(id: number, grupo: unknown, texto: unknown) {
  const t = String(texto ?? "").trim();
  if (!t) throw new ErroValidacao("escreva o item");
  checklistDe(id);
  const ordem = um<{ m: number }>("SELECT COALESCE(MAX(ordem), 0) + 1 AS m FROM checklist WHERE pedido_id = ?", id)!.m;
  return inserir("checklist", { pedido_id: id, grupo: String(grupo || "Outros").slice(0, 100), texto: t.slice(0, 500), ordem });
}

export const apagarItem = (itemId: number) => rodar("DELETE FROM checklist WHERE id = ?", itemId);

// ------------------------------------------------------------------ parecer no formato de banca

export type Criterio = { nome: string; peso?: number; nota: number; comentario?: string };
export type Correcao = { prioridade: "alta" | "media" | "baixa"; local?: string; problema: string; sugestao?: string };

/** Critérios e pesos (%) do método do Kawan; ver a skill auditoria-banca. */
export const CRITERIOS_PADRAO = [
  { nome: "Tema, problema e objetivos", peso: 10 }, { nome: "Fundamentação teórica", peso: 20 }, { nome: "Metodologia", peso: 15 },
  { nome: "Análise e resultados", peso: 20 }, { nome: "Considerações finais", peso: 10 }, { nome: "Redação", peso: 10 },
  { nome: "Normas ABNT e do modelo", peso: 5 }, { nome: "Integridade acadêmica", peso: 10 },
];

export function registrarParecer(id: number, d: Record<string, unknown>, autor: string) {
  const p = pedido(id);
  const criterios = (Array.isArray(d.criterios) ? d.criterios : []).map((c: any) => ({
    nome: String(c?.nome ?? "").slice(0, 120), peso: Number(c?.peso) > 0 ? Number(c.peso) : 1,
    nota: Math.max(0, Math.min(10, Number(c?.nota))), comentario: c?.comentario ? String(c.comentario).slice(0, 2000) : undefined,
  })).filter((c) => c.nome && Number.isFinite(c.nota));
  if (!criterios.length) throw new ErroValidacao("informe ao menos um critério com nota de 0 a 10");
  const correcoes = (Array.isArray(d.correcoes) ? d.correcoes : []).map((c: any) => ({
    prioridade: ["alta", "media", "baixa"].includes(c?.prioridade) ? c.prioridade : "media",
    local: c?.local ? String(c.local).slice(0, 120) : undefined, problema: String(c?.problema ?? "").slice(0, 1500), sugestao: c?.sugestao ? String(c.sugestao).slice(0, 1500) : undefined,
  })).filter((c) => c.problema);
  const pesoTotal = criterios.reduce((s, c) => s + c.peso, 0);
  const nota = Math.round((criterios.reduce((s, c) => s + c.nota * c.peso, 0) / pesoTotal) * 10) / 10;
  const versao = um<{ v: number }>("SELECT COALESCE(MAX(versao), 0) + 1 AS v FROM pareceres WHERE pedido_id = ?", id)!.v;
  const pid = inserir("pareceres", {
    pedido_id: id, versao, arquivo_avaliado: d.arquivo_avaliado ? String(d.arquivo_avaliado).slice(0, 300) : null, nota_final: nota,
    criterios_json: JSON.stringify(criterios), correcoes_json: JSON.stringify(correcoes), resumo: d.resumo ? String(d.resumo).slice(0, 6000) : null, autor, criado_em: agora(),
  });
  registrarHistorico(p.cliente_id, id, "parecer", `Pedido #${id}: parecer v${versao} (nota ${nota.toFixed(1).replace(".", ",")}) por ${autor}.`);
  return { id: pid, versao, nota_final: nota };
}

export const pareceresDe = (id: number) => todos<Record<string, any>>("SELECT * FROM pareceres WHERE pedido_id = ? ORDER BY versao DESC", id)
  .map((x): Record<string, any> => ({ ...x, criterios: JSON.parse(x.criterios_json), correcoes: JSON.parse(x.correcoes_json) }));

export const apagarParecer = (pid: number) => rodar("DELETE FROM pareceres WHERE id = ?", pid);

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const nota = (n: number) => n.toFixed(1).replace(".", ",");

/** Parecer pronto para imprimir/salvar em PDF (Ctrl+P no navegador). */
export function parecerHtml(pid: number) {
  const x = um<Record<string, any>>("SELECT * FROM pareceres WHERE id = ?", pid);
  if (!x) throw new ErroValidacao("parecer não encontrado");
  const p = pedido(x.pedido_id);
  const criterios = JSON.parse(x.criterios_json) as Criterio[];
  const correcoes = JSON.parse(x.correcoes_json) as Correcao[];
  const ordem = { alta: 0, media: 1, baixa: 2 };
  correcoes.sort((a, b) => ordem[a.prioridade] - ordem[b.prioridade]);
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Parecer · ${esc(p.cliente_nome)} · v${x.versao}</title>
<style>body{font:15px/1.55 Georgia,"Literata",serif;color:#111;max-width:780px;margin:40px auto;padding:0 24px}h1{font:700 26px system-ui,sans-serif;margin:0}h2{font:700 17px system-ui,sans-serif;margin:28px 0 8px;border-bottom:2px solid #1f3a8a;padding-bottom:4px}
.meta{color:#555;font:14px system-ui,sans-serif}.nota{font:800 54px system-ui,sans-serif;color:#1f3a8a}table{width:100%;border-collapse:collapse;font:14px system-ui,sans-serif}td,th{border-bottom:1px solid #ddd;padding:7px;text-align:left;vertical-align:top}
.p-alta{color:#b91c1c;font-weight:700}.p-media{color:#a15c07;font-weight:700}.p-baixa{color:#4b5563}.aviso{margin-top:32px;font:12.5px system-ui,sans-serif;color:#555;border-top:1px solid #ddd;padding-top:10px}@media print{.naoimprimir{display:none}body{margin:0}}</style></head><body>
<p class="naoimprimir" style="font:13px system-ui"><button onclick="print()">Imprimir / salvar em PDF</button></p>
<p class="meta">Socorro TCC · Parecer no formato de banca · versão ${x.versao} · ${new Date(x.criado_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
<h1>${esc(p.titulo || p.tipo_trabalho || "Trabalho acadêmico")}</h1>
<p class="meta">${esc(p.cliente_nome ?? "")}${p.curso ? ` · ${esc(p.curso)}` : ""}${p.instituicao ? ` · ${esc(p.instituicao)}` : ""}${x.arquivo_avaliado ? ` · arquivo avaliado: ${esc(x.arquivo_avaliado)}` : ""}</p>
<div style="display:flex;gap:24px;align-items:center;margin-top:18px"><div class="nota">${nota(x.nota_final)}</div><div class="meta">nota estimada (0 a 10),<br>média ponderada dos critérios</div></div>
${x.resumo ? `<h2>Parecer</h2><div style="white-space:pre-wrap">${esc(x.resumo)}</div>` : ""}
<h2>Nota por critério</h2><table><tr><th>Critério</th><th>Peso</th><th>Nota</th><th>Comentário</th></tr>${criterios.map((c) => `<tr><td>${esc(c.nome)}</td><td>${c.peso ?? 1}</td><td><b>${nota(c.nota)}</b></td><td>${esc(c.comentario ?? "")}</td></tr>`).join("")}</table>
${correcoes.length ? `<h2>Correções, em ordem de prioridade</h2><table><tr><th>Prioridade</th><th>Onde</th><th>O que corrigir</th><th>Como</th></tr>${correcoes.map((c) => `<tr><td class="p-${c.prioridade}">${c.prioridade === "media" ? "média" : c.prioridade}</td><td>${esc(c.local ?? "")}</td><td>${esc(c.problema)}</td><td>${esc(c.sugestao ?? "")}</td></tr>`).join("")}</table>` : ""}
<p class="aviso">Este parecer é uma simulação da avaliação de uma banca, feita para orientar a revisão. A nota é uma estimativa e não garante resultado: a palavra final é sempre do orientador, da banca e da instituição. O texto do trabalho é de autoria do aluno; o Socorro TCC orienta e revisa forma e normas.</p>
</body></html>`;
}

export function areaDeTrabalho(id: number) {
  const dir = pastaDoPedido(id);
  const p = pedido(id);
  return {
    pasta: dir,
    arquivos: listarArquivos(id),
    checklist: checklistDe(id),
    pareceres: pareceresDe(id),
    modelosSugeridos: p.instituicao ? buscarModelos(p.instituicao).slice(0, 12) : [],
    materiaisInstalados: fs.existsSync(path.join(PASTA_MATERIAIS, "biblioteca-modelos", "indice.csv")),
  };
}
