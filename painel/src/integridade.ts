/**
 * IA e edital: manter o uso de IA de cada pedido dentro do que o edital ou o regulamento permite.
 *
 *  - Regras do edital por pedido: quais usos de IA são permitidos ou vedados, se exige declaração e onde,
 *    se a banca usa detector. Os editais quase nunca fixam porcentagem de IA; eles listam usos.
 *  - Registro do uso de IA: o auxiliar de escrita registra sozinho cada revisão com IA feita num pedido;
 *    outros usos (Claude Code, o que o aluno contou) entram à mão. Uso vedado pelo edital é barrado antes.
 *  - Declaração de uso de IA: montada a partir do registro, em .docx na pasta entregas, para o aluno conferir.
 *  - Alerta do detector (opcional): Binoculars rodando no computador (detector-ia/detector.py), por trecho.
 *    Serve só para revisar: nenhum detector é confiável em português para dizer "quanto" do texto é IA.
 *    No teste de 18/12/2026 (377 resumos brasileiros de 2015 a 2020 contra 29 textos de IA) o limiar de
 *    alerta errou em 1% dos textos humanos e pegou cerca de metade dos textos de IA.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

import { RAIZ_PAINEL } from "./config.js";
import { agora, atualizar, inserir, lerConfig, registrarHistorico, rodar, salvarConfig, todos, um } from "./db.js";
import { gerarDocx, paragrafosDocx, type Paragrafo } from "./fontes/docx.js";
import { ErroValidacao } from "./negocio.js";
import { caminhoArquivo, listarArquivos, pastaDoPedido } from "./trabalho.js";

// ------------------------------------------------------------------ catálogo de usos

export const USOS = {
  forma: "Revisão de ortografia, gramática e pontuação",
  clareza: "Melhoria de clareza e coesão do texto",
  reescrita: "Reescrita de trechos no registro acadêmico",
  estrutura: "Organização da estrutura e do sumário",
  traducao: "Tradução (por exemplo, do resumo para o abstract)",
  fontes: "Busca e organização de fontes",
  referencial: "Redação do referencial teórico",
  dados: "Geração ou análise de dados",
  slides: "Slides e roteiro da apresentação",
} as const;
export type Uso = keyof typeof USOS;
const ehUso = (u: unknown): u is Uso => typeof u === "string" && u in USOS;

export type Situacao = "permitido" | "vedado" | "nao_diz";
export type Regras = {
  documento: string;           // nome do edital, regulamento ou manual
  link: string;
  usos: Partial<Record<Uso, Situacao>>;
  declaracao: "obrigatoria" | "nao_exige" | "nao_diz";
  ondeDeclarar: string;        // ex.: "na Metodologia", "depois da folha de rosto"
  detector: "usa" | "nao_usa" | "nao_diz";
  observacoes: string;
};

function pedidoBase(id: number) {
  const p = um<{ id: number; cliente_id: number; titulo: string | null; tipo_trabalho: string | null; cliente_nome: string | null; instituicao: string | null; curso: string | null }>(
    "SELECT p.id, p.cliente_id, p.titulo, p.tipo_trabalho, c.nome AS cliente_nome, c.instituicao, c.curso FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE p.id = ?", id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  return p;
}

const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const umDe = <T extends string>(v: unknown, opcoes: readonly T[], padrao: T): T => (opcoes.includes(v as T) ? (v as T) : padrao);

export function lerRegras(id: number): (Regras & { autor: string; atualizado_em: string }) | null {
  const l = um<{ regras_json: string; autor: string; atualizado_em: string }>("SELECT * FROM regras_ia WHERE pedido_id = ?", id);
  if (!l) return null;
  return { ...(JSON.parse(l.regras_json) as Regras), autor: l.autor, atualizado_em: l.atualizado_em };
}

export function salvarRegras(id: number, d: Record<string, unknown>, autor: string) {
  const p = pedidoBase(id);
  const usosEntrada = (d.usos && typeof d.usos === "object" ? d.usos : {}) as Record<string, unknown>;
  const usos: Regras["usos"] = {};
  for (const u of Object.keys(USOS) as Uso[]) usos[u] = umDe(usosEntrada[u], ["permitido", "vedado", "nao_diz"] as const, "nao_diz");
  const link = texto(d.link, 500);
  if (link && !/^https?:\/\//i.test(link)) throw new ErroValidacao("o link precisa começar com http:// ou https://");
  const r: Regras = {
    documento: texto(d.documento, 200),
    link,
    usos,
    declaracao: umDe(d.declaracao, ["obrigatoria", "nao_exige", "nao_diz"] as const, "nao_diz"),
    ondeDeclarar: texto(d.ondeDeclarar, 300),
    detector: umDe(d.detector, ["usa", "nao_usa", "nao_diz"] as const, "nao_diz"),
    observacoes: texto(d.observacoes, 2000),
  };
  rodar(`INSERT INTO regras_ia (pedido_id, regras_json, autor, atualizado_em) VALUES (?, ?, ?, ?)
    ON CONFLICT(pedido_id) DO UPDATE SET regras_json = excluded.regras_json, autor = excluded.autor, atualizado_em = excluded.atualizado_em`,
    id, JSON.stringify(r), autor, agora());
  const vedados = (Object.keys(r.usos) as Uso[]).filter((u) => r.usos[u] === "vedado");
  registrarHistorico(p.cliente_id, id, "nota", `Pedido #${id}: regras de IA do edital${r.documento ? ` (${r.documento})` : ""} salvas por ${autor}${vedados.length ? `; vedado: ${vedados.map((u) => USOS[u].toLowerCase()).join(", ")}` : ""}.`);
  return r;
}

/** O que o edital diz sobre um uso. */
export function conferirUso(id: number, uso: Uso) {
  const r = lerRegras(id);
  if (!r) return { situacao: "sem_regras" as const, mensagem: "As regras de IA do edital deste pedido ainda não foram preenchidas." };
  const s = r.usos[uso] ?? "nao_diz";
  const doc = r.documento ? ` (${r.documento})` : "";
  return {
    situacao: s,
    mensagem: s === "vedado" ? `O edital${doc} veda: ${USOS[uso].toLowerCase()}.`
      : s === "permitido" ? `O edital${doc} permite: ${USOS[uso].toLowerCase()}.`
      : `O edital${doc} não diz nada sobre ${USOS[uso].toLowerCase()}. Na dúvida, confirme com o orientador.`,
  };
}

// ------------------------------------------------------------------ registro do uso de IA

export type EntradaUso = { uso?: unknown; ferramenta?: unknown; origem?: unknown; descricao?: unknown; trecho?: unknown; caracteres?: unknown; ignorarRegra?: unknown };

/**
 * Registra um uso de IA no pedido. Se o edital veda esse uso, recusa, a não ser que venha ignorarRegra
 * (aí fica marcado como fora da regra, para aparecer no registro e na tela).
 */
export function registrarUso(id: number, d: EntradaUso, autor: string) {
  const p = pedidoBase(id);
  if (!ehUso(d.uso)) throw new ErroValidacao(`uso inválido. Opções: ${Object.keys(USOS).join(", ")}`);
  const ferramenta = texto(d.ferramenta, 120);
  if (!ferramenta) throw new ErroValidacao("diga qual ferramenta de IA foi usada (ex.: ChatGPT, Gemini, Claude)");
  const c = conferirUso(id, d.uso);
  const fora = c.situacao === "vedado";
  if (fora && d.ignorarRegra !== true) throw new ErroValidacao(`${c.mensagem} Se mesmo assim precisar registrar, confirme que quer seguir fora da regra.`);
  const usoId = inserir("uso_ia", {
    pedido_id: id, uso: d.uso, ferramenta, origem: texto(d.origem, 60) || "manual", descricao: texto(d.descricao, 600) || null,
    trecho: texto(d.trecho, 200) || null, caracteres: Number.isFinite(Number(d.caracteres)) && d.caracteres !== undefined ? Math.round(Number(d.caracteres)) : null,
    fora_da_regra: fora ? 1 : 0, autor, em: agora(),
  });
  if (fora) registrarHistorico(p.cliente_id, id, "nota", `Pedido #${id}: uso de IA fora da regra do edital registrado por ${autor} (${USOS[d.uso].toLowerCase()}).`);
  return { id: usoId, foraDaRegra: fora, regra: c };
}

export const registroDe = (id: number) =>
  todos<{ id: number; uso: Uso; ferramenta: string; origem: string; descricao: string | null; trecho: string | null; caracteres: number | null; fora_da_regra: number; autor: string; em: string }>(
    "SELECT * FROM uso_ia WHERE pedido_id = ? ORDER BY em DESC, id DESC", id);

export const apagarUso = (usoId: number) => rodar("DELETE FROM uso_ia WHERE id = ?", usoId);

// ------------------------------------------------------------------ declaração de uso de IA

const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Texto da declaração, a partir do registro. O aluno confere, completa e assina. */
export function textoDeclaracao(id: number) {
  const p = pedidoBase(id);
  const reg = registroDe(id);
  if (!reg.length) throw new ErroValidacao("nenhum uso de IA registrado neste pedido; sem registro não há o que declarar");
  const r = lerRegras(id);
  const porUso = new Map<Uso, typeof reg>();
  for (const x of [...reg].reverse()) porUso.set(x.uso, [...(porUso.get(x.uso) ?? []), x]);
  const itens = [...porUso.entries()].map(([uso, xs]) => {
    const ferramentas = [...new Set(xs.map((x) => x.ferramenta))].join(", ");
    const de = dataBr(xs[0]!.em), ate = dataBr(xs[xs.length - 1]!.em);
    return `${USOS[uso]}: ${ferramentas} (${xs.length === 1 ? "1 vez" : `${xs.length} vezes`}, ${de === ate ? `em ${de}` : `entre ${de} e ${ate}`}).`;
  });
  const trabalho = p.titulo ? `no trabalho “${p.titulo}”` : `neste ${p.tipo_trabalho?.toLowerCase() || "trabalho"}`;
  const avisos: string[] = [];
  if (!r) avisos.push("As regras do edital ainda não foram preenchidas: confira se a instituição pede um modelo próprio de declaração.");
  if (reg.some((x) => x.fora_da_regra)) avisos.push("Há uso registrado fora da regra do edital. Converse com o aluno antes de entregar a declaração.");
  avisos.push("Pergunte ao aluno se ele usou IA por conta própria em outras partes e acrescente na lista.");
  return {
    titulo: "Declaração de uso de ferramentas de inteligência artificial",
    abertura: `Declaro que, ${trabalho}, foram utilizadas ferramentas de inteligência artificial generativa somente para as finalidades listadas abaixo, sempre com leitura e revisão humana integral do resultado:`,
    itens,
    fechamento: "As ideias, a argumentação, os dados, as análises e as referências do trabalho são de minha autoria e responsabilidade. As ferramentas de inteligência artificial não foram usadas para criar dados, inventar referências nem substituir a minha participação intelectual.",
    orientacao: [
      "Orientação para o aluno (apague este parágrafo antes de entregar): confira a lista, acrescente qualquer outro uso de IA que você tenha feito e ajuste ao modelo da sua instituição, se houver.",
      r?.ondeDeclarar ? `Onde colocar, segundo ${r.documento || "o edital"}: ${r.ondeDeclarar}.` : "",
      "A palavra final sobre o uso de IA no trabalho é do seu orientador e da sua instituição.",
    ].filter(Boolean).join(" "),
    assinatura: p.cliente_nome || "Nome do(a) autor(a)",
    avisos,
  };
}

/** Grava a declaração em entregas\ (.docx). Nunca sobrescreve: nome repetido vira "(2)". */
export function gerarDeclaracao(id: number) {
  const p = pedidoBase(id);
  const d = textoDeclaracao(id);
  const paragrafos: Paragrafo[] = [
    { trechos: [{ t: d.titulo }], estilo: "titulo" },
    { trechos: [{ t: d.abertura }] },
    ...d.itens.map((t): Paragrafo => ({ trechos: [{ t: `• ${t}` }] })),
    { trechos: [{ t: d.fechamento }] },
    { trechos: [{ t: "Local e data: ____________________________" }] },
    { trechos: [{ t: "______________________________________" }] },
    { trechos: [{ t: d.assinatura }] },
    { trechos: [{ t: d.orientacao }], estilo: "nota" },
  ];
  const dir = path.join(pastaDoPedido(id), "entregas");
  let nome = "declaracao-uso-de-ia.docx";
  for (let i = 2; fs.existsSync(path.join(dir, nome)); i++) nome = `declaracao-uso-de-ia (${i}).docx`;
  fs.writeFileSync(path.join(dir, nome), gerarDocx(paragrafos, d.titulo));
  registrarHistorico(p.cliente_id, id, "arquivo", `Pedido #${id}: declaração de uso de IA "${nome}" gerada em entregas.`);
  return { nome, pasta: "entregas", caminho: path.join(dir, nome), avisos: d.avisos };
}

// ------------------------------------------------------------------ alerta do detector (Binoculars)

/**
 * Limiares calibrados em 377 resumos humanos (OpenAlex, instituições brasileiras, 2015 a 2020) com
 * Qwen2.5-1.5B (observador) e Qwen2.5-1.5B-Instruct (executor). Pontuação menor = mais parecida com IA.
 *   alerta:  abaixo do 1º percentil dos humanos (1% de falso positivo; pegou ~48% dos textos de IA)
 *   atencao: abaixo do 5º percentil (5% de falso positivo; pegou ~65%)
 */
export const LIMIARES = { alerta: 0.8855, atencao: 0.9219 };
export const PALAVRAS_MIN_BLOCO = 120, PALAVRAS_MAX_BLOCO = 350, PALAVRAS_MIN_PARAGRAFO = 15, MAX_BLOCOS = 150;

export type Bloco = { paragrafos: [number, number]; palavras: number; texto: string };
const palavras = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/**
 * Junta parágrafos de prosa em trechos de 120 a 350 palavras. Títulos, itens de sumário e linhas curtas
 * ficam de fora, e a lista de referências também. Trechos menores que o mínimo não são avaliados:
 * em texto curto o detector erra demais.
 */
export function segmentar(paragrafos: string[]): Bloco[] {
  let fim = paragrafos.length;
  paragrafos.forEach((l, k) => { if (/^(\d+(\.\d+)*\s*)?refer[eê]ncias(\s+bibliogr[aá]ficas)?\s*$/i.test(l.trim())) fim = k; });
  const blocos: Bloco[] = [];
  let atual: { ini: number; fim: number; partes: string[]; n: number } | null = null;
  const fechar = () => { if (atual && atual.n >= PALAVRAS_MIN_BLOCO) blocos.push({ paragrafos: [atual.ini, atual.fim], palavras: atual.n, texto: atual.partes.join("\n") }); atual = null; };
  for (let i = 0; i < fim; i++) {
    const p = paragrafos[i]!.trim();
    const n = palavras(p);
    if (n < PALAVRAS_MIN_PARAGRAFO) { if (atual && atual.n >= PALAVRAS_MIN_BLOCO) fechar(); continue; }
    if (atual && atual.n + n > PALAVRAS_MAX_BLOCO) fechar();
    if (n > PALAVRAS_MAX_BLOCO) { // parágrafo enorme: corta por frases
      const frases = p.split(/(?<=[.!?])\s+/);
      for (const f of frases) {
        const nf = palavras(f);
        if (atual && atual.n + nf > PALAVRAS_MAX_BLOCO) fechar();
        atual ??= { ini: i, fim: i, partes: [], n: 0 };
        atual.partes.push(f); atual.n += nf; atual.fim = i;
      }
      continue;
    }
    atual ??= { ini: i, fim: i, partes: [], n: 0 };
    atual.partes.push(p); atual.n += n; atual.fim = i;
  }
  if (atual) fechar();
  return blocos;
}

export function nivel(pontuacao: number | null): "alerta" | "atencao" | "ok" | "sem_nota" {
  if (pontuacao == null || !Number.isFinite(pontuacao)) return "sem_nota";
  return pontuacao < LIMIARES.alerta ? "alerta" : pontuacao < LIMIARES.atencao ? "atencao" : "ok";
}

// --- processo do detector (Python), aberto sob demanda e fechado depois de um tempo parado

type ConfigDetector = { python: string };
const CONFIG_PADRAO: ConfigDetector = { python: process.platform === "win32" ? "python" : "python3" };
export const SCRIPT_DETECTOR = path.resolve(RAIZ_PAINEL, "..", "detector-ia", "detector.py");
const PARADO_MS = 15 * 60_000;

export const configDetector = () => lerConfig<ConfigDetector>("detector_ia", CONFIG_PADRAO);
export function salvarConfigDetector(d: { python?: unknown }) {
  const python = texto(d.python, 300);
  if (!python) throw new ErroValidacao("informe o comando do Python (ex.: python, py ou o caminho do python.exe)");
  if (/[;&|`$<>]/.test(python)) throw new ErroValidacao("comando do Python inválido");
  salvarConfig("detector_ia", { python });
  pararDetector();
}

type Estado = { status: "desligado" | "carregando" | "pronto" | "erro"; mensagem?: string; modelo?: string; dispositivo?: string };
let estado: Estado = { status: "desligado" };
let proc: ChildProcessWithoutNullStreams | null = null;
let pronto: Promise<void> | null = null;
let seq = 0;
let ocioso: NodeJS.Timeout | null = null;
const espera = new Map<number, { ok: (v: (number | null)[]) => void; falha: (e: Error) => void }>();

process.on("exit", () => proc?.kill());

export const estadoDetector = () => ({ ...estado, script: fs.existsSync(SCRIPT_DETECTOR), python: configDetector().python, limiares: LIMIARES });

function comando(): [string, string[]] {
  if (process.env.PAINEL_DETECTOR_CMD) { const c = JSON.parse(process.env.PAINEL_DETECTOR_CMD) as string[]; return [c[0]!, c.slice(1)]; }
  if (!fs.existsSync(SCRIPT_DETECTOR)) throw new ErroValidacao("não achei detector-ia/detector.py na pasta do painel");
  const py = configDetector().python;
  // "py -3" e parecidos: o primeiro pedaço é o programa, o resto são argumentos
  const partes = py.match(/"[^"]+"|\S+/g)!.map((s) => s.replace(/^"|"$/g, ""));
  return [partes[0]!, [...partes.slice(1), SCRIPT_DETECTOR, "--servir"]];
}

export function pararDetector() {
  if (ocioso) clearTimeout(ocioso);
  proc?.kill();
  proc = null; pronto = null;
  if (estado.status !== "erro") estado = { status: "desligado" };
}

function iniciar(): Promise<void> {
  if (pronto) return pronto;
  const [prog, args] = comando();
  estado = { status: "carregando", mensagem: "Abrindo o detector. Na primeira vez ele baixa uns 6 GB de modelos; pode levar vários minutos." };
  const p = spawn(prog, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } });
  proc = p;
  let stderr = "";
  p.stderr.on("data", (b: Buffer) => { stderr = (stderr + b.toString("utf8")).slice(-4000); });
  pronto = new Promise<void>((ok, falha) => {
    const rl = readline.createInterface({ input: p.stdout });
    rl.on("line", (linha) => {
      let m: any;
      try { m = JSON.parse(linha); } catch { return; }
      if (m.pronto) { estado = { status: "pronto", modelo: m.modelo, dispositivo: m.dispositivo }; ok(); return; }
      const w = espera.get(m.id);
      if (!w) return;
      espera.delete(m.id);
      if (m.erro) w.falha(new Error(String(m.erro))); else w.ok(m.pontuacoes);
    });
    const morreu = (msg: string) => {
      const dica = /No module named|ModuleNotFoundError/.test(stderr) ? " Faltam as bibliotecas: rode \"pip install -r detector-ia/requirements.txt\"." : "";
      const e = new Error(`${msg}${dica}${stderr ? ` Detalhe: ${stderr.trim().split("\n").slice(-3).join(" | ")}` : ""}`);
      if (proc === p) { proc = null; pronto = null; estado = { status: "erro", mensagem: e.message }; }
      for (const w of espera.values()) w.falha(e);
      espera.clear();
      falha(e);
    };
    p.on("error", (e) => morreu(`Não consegui abrir o Python ("${prog}"): ${e.message}. Confira o comando em Conexões → Detector de IA.`));
    p.on("exit", (code) => { if (proc === p) morreu(`O detector fechou (código ${code}).`); });
  });
  pronto.catch(() => {});
  return pronto;
}

async function pontuar(blocos: string[]): Promise<(number | null)[]> {
  await iniciar();
  if (ocioso) clearTimeout(ocioso);
  const id = ++seq;
  const r = await new Promise<(number | null)[]>((ok, falha) => {
    espera.set(id, { ok, falha });
    proc!.stdin.write(JSON.stringify({ id, blocos }) + "\n");
  });
  ocioso = setTimeout(pararDetector, PARADO_MS);
  ocioso.unref();
  return r;
}

// --- análise de um texto ou arquivo do pedido

const LEGIVEIS = /\.(docx|txt|md)$/i;
function paragrafosDe(id: number, d: { texto?: unknown; arquivo?: { pasta?: unknown; nome?: unknown } | null }) {
  const colado = String(d.texto ?? "").replace(/\r\n?/g, "\n");
  if (colado.trim()) {
    if (colado.length > 300_000) throw new ErroValidacao("texto grande demais (máximo 300 mil caracteres)");
    return { origem: "texto colado", paragrafos: colado.split("\n") };
  }
  const pasta = String(d.arquivo?.pasta ?? ""), nome = String(d.arquivo?.nome ?? "");
  if (!nome) throw new ErroValidacao("cole um texto ou escolha um arquivo do pedido");
  if (!LEGIVEIS.test(nome)) throw new ErroValidacao("leio .docx, .txt e .md (salve o PDF ou .doc como .docx)");
  const abs = caminhoArquivo(id, pasta, nome);
  if (/\.docx$/i.test(nome)) {
    try { return { origem: `${pasta}\\${nome}`, paragrafos: paragrafosDocx(fs.readFileSync(abs)) }; }
    catch (e) { throw new ErroValidacao(e instanceof Error ? e.message : String(e)); }
  }
  return { origem: `${pasta}\\${nome}`, paragrafos: fs.readFileSync(abs, "utf8").replace(/\r/g, "").split("\n") };
}

export type ResultadoAlerta = {
  blocos: { paragrafos: [number, number]; palavras: number; inicio: string; pontuacao: number | null; nivel: ReturnType<typeof nivel> }[];
  totais: { blocos: number; alerta: number; atencao: number; ok: number; palavrasAvaliadas: number };
  limiares: typeof LIMIARES;
  modelo?: string;
};

/** Começa a análise e devolve o id; o resultado fica em alertas_ia (a tela consulta até terminar). */
export function iniciarAlerta(id: number, d: { texto?: unknown; arquivo?: { pasta?: unknown; nome?: unknown } | null }, autor: string) {
  const p = pedidoBase(id);
  const { origem, paragrafos } = paragrafosDe(id, d);
  const blocos = segmentar(paragrafos);
  if (!blocos.length) throw new ErroValidacao(`não achei trechos de prosa com pelo menos ${PALAVRAS_MIN_BLOCO} palavras para avaliar`);
  if (blocos.length > MAX_BLOCOS) throw new ErroValidacao(`texto grande demais para uma vez só (${blocos.length} trechos; máximo ${MAX_BLOCOS}). Mande por capítulo.`);
  const alertaId = inserir("alertas_ia", { pedido_id: id, origem, status: "rodando", autor, criado_em: agora() });
  void (async () => {
    try {
      const notas = await pontuar(blocos.map((b) => b.texto));
      const res: ResultadoAlerta = {
        blocos: blocos.map((b, i) => ({ paragrafos: b.paragrafos, palavras: b.palavras, inicio: b.texto.slice(0, 220), pontuacao: notas[i] ?? null, nivel: nivel(notas[i] ?? null) })),
        totais: { blocos: blocos.length, alerta: 0, atencao: 0, ok: 0, palavrasAvaliadas: blocos.reduce((s, b) => s + b.palavras, 0) },
        limiares: LIMIARES, modelo: estado.modelo,
      };
      for (const b of res.blocos) if (b.nivel === "alerta" || b.nivel === "atencao" || b.nivel === "ok") res.totais[b.nivel]++;
      atualizar("alertas_ia", alertaId, { status: "pronto", resultado_json: JSON.stringify(res), concluido_em: agora() });
      registrarHistorico(p.cliente_id, id, "nota", `Pedido #${id}: alerta do detector de IA em ${origem}: ${res.totais.alerta} trecho(s) em alerta e ${res.totais.atencao} em atenção, de ${res.totais.blocos}.`);
    } catch (e) {
      atualizar("alertas_ia", alertaId, { status: "erro", erro: (e instanceof Error ? e.message : String(e)).slice(0, 1500), concluido_em: agora() });
    }
  })();
  return { id: alertaId, status: "rodando", origem, blocos: blocos.length };
}

export function verAlerta(alertaId: number) {
  const l = um<{ id: number; pedido_id: number; origem: string; status: string; resultado_json: string | null; erro: string | null; autor: string; criado_em: string; concluido_em: string | null }>(
    "SELECT * FROM alertas_ia WHERE id = ?", alertaId);
  if (!l) throw new ErroValidacao("análise não encontrada");
  const { resultado_json, ...resto } = l;
  return { ...resto, resultado: resultado_json ? (JSON.parse(resultado_json) as ResultadoAlerta) : null };
}

const alertasDe = (id: number) => todos<{ id: number }>("SELECT id FROM alertas_ia WHERE pedido_id = ? ORDER BY criado_em DESC, id DESC LIMIT 5", id).map((a) => verAlerta(a.id));

// ------------------------------------------------------------------ tudo de um pedido (tela e Claude Code)

export function areaIa(id: number) {
  const p = pedidoBase(id);
  return {
    pedido: p,
    usos: USOS,
    regras: lerRegras(id),
    registro: registroDe(id),
    alertas: alertasDe(id),
    detector: estadoDetector(),
    arquivosLegiveis: listarArquivos(id).filter((a) => LEGIVEIS.test(a.nome) && a.pasta !== "entregas").map((a) => ({ pasta: a.pasta, nome: a.nome, modificado: a.modificado })),
    manuais: listarArquivos(id).filter((a) => a.pasta === "modelos").map((a) => ({ nome: a.nome, caminho: a.caminho })),
  };
}
