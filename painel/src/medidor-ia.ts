/**
 * Medidor de IA: ferramenta avulsa, usada só quando o Kawan quiser. Não faz parte de pedido, área de
 * trabalho nem auxiliar de escrita, e não guarda nada no banco: o resultado fica na memória até fechar o painel.
 *
 * Cola um texto ou escolhe um .docx/.txt e o detector Binoculars (detector-ia/detector.py, roda no
 * computador) pontua cada trecho. Serve só como alerta: nenhum detector é confiável em português para
 * dizer quanto do texto é IA. No teste de 18/12/2026 (377 resumos brasileiros de 2015 a 2020 contra 29 textos
 * de IA) o limiar de alerta errou em 1% dos textos humanos e pegou cerca de metade dos textos de IA.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

import { RAIZ_PAINEL } from "./config.js";
import { agora, lerConfig, salvarConfig } from "./db.js";
import { paragrafosDocx } from "./fontes/docx.js";
import { ErroValidacao } from "./negocio.js";

const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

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
    p.on("error", (e) => morreu(`Não consegui abrir o Python ("${prog}"): ${e.message}. Confira o comando em Conexões → Medidor de IA.`));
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
  if (ocioso) clearTimeout(ocioso);
  // só conta como parado quando não há outro trecho na fila
  if (!espera.size) { ocioso = setTimeout(pararDetector, PARADO_MS); ocioso.unref(); }
  return r;
}

// --- medição de um texto ou arquivo (só na memória)

function paragrafosDe(d: { texto?: unknown; arquivo?: Buffer; nome?: string }) {
  if (d.arquivo) {
    const nome = String(d.nome ?? "arquivo");
    if (/\.docx$/i.test(nome)) {
      try { return { origem: nome, paragrafos: paragrafosDocx(d.arquivo) }; }
      catch (e) { throw new ErroValidacao(e instanceof Error ? e.message : String(e)); }
    }
    if (/\.(txt|md)$/i.test(nome)) return { origem: nome, paragrafos: d.arquivo.toString("utf8").replace(/\r/g, "").split("\n") };
    throw new ErroValidacao("leio .docx, .txt e .md (salve o PDF ou .doc como .docx)");
  }
  const colado = String(d.texto ?? "").replace(/\r\n?/g, "\n");
  if (!colado.trim()) throw new ErroValidacao("cole um texto ou escolha um arquivo");
  if (colado.length > 300_000) throw new ErroValidacao("texto grande demais (máximo 300 mil caracteres)");
  return { origem: "texto colado", paragrafos: colado.split("\n") };
}

export type ResultadoMedicao = {
  blocos: { paragrafos: [number, number]; palavras: number; inicio: string; pontuacao: number | null; nivel: ReturnType<typeof nivel> }[];
  totais: { blocos: number; alerta: number; atencao: number; ok: number; palavrasAvaliadas: number };
  limiares: typeof LIMIARES;
  modelo?: string;
};
type Medicao = { id: number; origem: string; status: "rodando" | "pronto" | "erro"; erro?: string; criado_em: string; concluido_em?: string; feitos: number; total: number; resultado?: ResultadoMedicao };

const medicoes = new Map<number, Medicao>();
let seqMedicao = 0;

/** Começa a medição e devolve o id; a tela consulta até terminar. Guarda só as 10 últimas, na memória. */
export function iniciarMedicao(d: { texto?: unknown; arquivo?: Buffer; nome?: string }) {
  const { origem, paragrafos } = paragrafosDe(d);
  const blocos = segmentar(paragrafos);
  if (!blocos.length) throw new ErroValidacao(`não achei trechos de prosa com pelo menos ${PALAVRAS_MIN_BLOCO} palavras para medir`);
  if (blocos.length > MAX_BLOCOS) throw new ErroValidacao(`texto grande demais para uma vez só (${blocos.length} trechos; máximo ${MAX_BLOCOS}). Mande por capítulo.`);
  const m: Medicao = { id: ++seqMedicao, origem, status: "rodando", criado_em: agora(), feitos: 0, total: blocos.length };
  medicoes.set(m.id, m);
  for (const k of [...medicoes.keys()].slice(0, -10)) medicoes.delete(k);
  void (async () => {
    try {
      // um trecho por vez: a tela mostra o andamento e um texto curto não espera um trabalho inteiro terminar
      const notas: (number | null)[] = [];
      for (const b of blocos) { notas.push((await pontuar([b.texto]))[0] ?? null); m.feitos++; }
      const res: ResultadoMedicao = {
        blocos: blocos.map((b, i) => ({ paragrafos: b.paragrafos, palavras: b.palavras, inicio: b.texto.slice(0, 220), pontuacao: notas[i] ?? null, nivel: nivel(notas[i] ?? null) })),
        totais: { blocos: blocos.length, alerta: 0, atencao: 0, ok: 0, palavrasAvaliadas: blocos.reduce((s, b) => s + b.palavras, 0) },
        limiares: LIMIARES, modelo: estado.modelo,
      };
      for (const b of res.blocos) if (b.nivel === "alerta" || b.nivel === "atencao" || b.nivel === "ok") res.totais[b.nivel]++;
      Object.assign(m, { status: "pronto", resultado: res, concluido_em: agora() });
    } catch (e) {
      Object.assign(m, { status: "erro", erro: (e instanceof Error ? e.message : String(e)).slice(0, 1500), concluido_em: agora() });
    }
  })();
  return { id: m.id, status: m.status, origem, blocos: blocos.length };
}

export function verMedicao(id: number) {
  const m = medicoes.get(id);
  if (!m) throw new ErroValidacao("medição não encontrada (o painel guarda só as últimas, até ser fechado)");
  return m;
}

export const ultimasMedicoes = () => [...medicoes.values()].reverse();
