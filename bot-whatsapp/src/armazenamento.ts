import fs from "node:fs/promises";
import path from "node:path";

import { config } from "./config.js";
import { eventos } from "./eventos.js";

/** O que a triagem precisa coletar. Tudo opcional até a pessoa responder. */
export type Ficha = {
  nome?: string;
  tipo_trabalho?: string;
  curso?: string;
  instituicao?: string;
  etapa_atual?: string;
  prazo_entrega?: string;
  data_defesa?: string;
  normas_exigidas?: string;
  exigencias_orientador?: string;
  servicos_desejados?: string[];
  principais_preocupacoes?: string;
  email?: string;
  observacoes?: string;
};

export type Lead = {
  telefone: string;
  nomeWhatsapp: string | null;
  criadoEm: string;
  atualizadoEm: string;
  /** "triagem": o bot conversa. "humano": o Kawan assumiu ou a pessoa pediu uma pessoa. "concluida": resumo entregue. */
  estado: "triagem" | "humano" | "concluida";
  ficha: Ficha;
  arquivos: { nome: string; caminho: string; em: string }[];
  /** Mensagens de voz (.ogg), separadas dos arquivos do trabalho. */
  audios?: { nome: string; caminho: string; em: string }[];
  /** Conversa da triagem. Fichas antigas, da época da triagem com IA, podem ter blocos em vez de texto. */
  historico: { role: "user" | "assistant"; content: string | { type: string; text?: string }[] }[];
  /** Mensagens que chegaram com o bot travado (horário, pausa ou limite) e ainda esperam resposta. */
  adiado?: { texto: string; desde: string; motivo: string };
  resumoEnviadoEm?: string;
  /** Qual pergunta foi feita por último. */
  roteiroPasso?: string;
};

const dir = (...p: string[]) => path.resolve(config.pastaDados, ...p);
const arquivoDo = (telefone: string) => dir("leads", `${telefone}.json`);

export async function carregarLead(telefone: string, nomeWhatsapp: string | null): Promise<Lead> {
  try {
    return JSON.parse(await fs.readFile(arquivoDo(telefone), "utf8")) as Lead;
  } catch {
    const agora = new Date().toISOString();
    return { telefone, nomeWhatsapp, criadoEm: agora, atualizadoEm: agora, estado: "triagem", ficha: {}, arquivos: [], historico: [] };
  }
}

export async function salvarLead(lead: Lead) {
  lead.atualizadoEm = new Date().toISOString();
  await fs.mkdir(dir("leads"), { recursive: true });
  const tmp = `${arquivoDo(lead.telefone)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(lead, null, 2));
  await fs.rename(tmp, arquivoDo(lead.telefone));
  emitir(() => eventos.emit("lead", lead));
}

/** Telefones com mensagem esperando o bot poder responder. */
export async function leadsAdiados() {
  const nomes = await fs.readdir(dir("leads")).catch(() => [] as string[]);
  const out: string[] = [];
  for (const n of nomes) {
    if (!n.endsWith(".json")) continue;
    try {
      const lead = JSON.parse(await fs.readFile(dir("leads", n), "utf8")) as Lead;
      if (lead.adiado && lead.estado === "triagem") out.push(lead.telefone);
    } catch { /* ficha quebrada: ignora */ }
  }
  return out;
}

/** Chama um ouvinte sem deixar um erro dele interromper o bot. */
export function emitir(f: () => void) {
  try { f(); } catch (e) { console.error("[eventos]", e); }
}

/** Guarda o arquivo que a pessoa mandou em dados/arquivos/<telefone>/. */
export async function salvarArquivo(telefone: string, nome: string, conteudo: Buffer) {
  const pasta = dir("arquivos", telefone);
  await fs.mkdir(pasta, { recursive: true });
  const seguro = nome.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "arquivo";
  const caminho = path.join(pasta, `${Date.now()}-${seguro}`);
  await fs.writeFile(caminho, conteudo);
  return caminho;
}

export async function salvarResumo(telefone: string, markdown: string) {
  await fs.mkdir(dir("resumos"), { recursive: true });
  const caminho = dir("resumos", `${new Date().toISOString().slice(0, 10)}-${telefone}.md`);
  await fs.writeFile(caminho, markdown);
  return caminho;
}
