import { carregarLead, emitir, salvarArquivo, salvarLead, salvarResumo, type Lead } from "./armazenamento.js";
import type { Canal, Recebida } from "./canal/tipos.js";
import { config } from "./config.js";
import { eventos } from "./eventos.js";
import type { Acao, Motor } from "./motor.js";
import { motorRoteiro } from "./roteiro.js";
import { responder } from "./triagem.js";

/**
 * Orquestra o atendimento: junta as mensagens que a pessoa manda em sequência, chama a triagem,
 * envia as respostas e avisa o Kawan. Uma fila por telefone, para nunca responder fora de ordem.
 */

const pendentes = new Map<string, { msgs: Recebida[]; timer: NodeJS.Timeout }>();
const filas = new Map<string, Promise<void>>();
const vistos = new Set<string>();
let canal: Canal;

export function usarCanal(c: Canal) { canal = c; }

/**
 * Quem conduz a triagem. Sozinho, o bot usa o Claude (ANTHROPIC_API_KEY) ou, com TRIAGEM=roteiro
 * (ou sem chave), as perguntas fixas. O painel troca o motor conforme Conexões → IA.
 * `null` = atendimento automático desligado: o bot só guarda as mensagens e você responde.
 */
const motorClaude: Motor = { nome: "claude", responder };
let motor: Motor | null = process.env.TRIAGEM === "roteiro" || (!process.env.ANTHROPIC_API_KEY && process.env.TRIAGEM !== "claude") ? motorRoteiro : motorClaude;
export function usarMotor(m: Motor | null) { motor = m; }
export const motorAtual = () => motor?.nome ?? "desligado";
export function canalAtual(): Canal | undefined { return canal; }

/** Envia e registra a mensagem (o painel recebe uma cópia pelo evento "mensagem"). */
async function enviar(telefone: string, texto: string, origem: "bot" | "kawan" = "bot") {
  await canal.enviar(telefone, texto);
  emitir(() => eventos.emit("mensagem", { telefone, nome: null, texto, origem, em: new Date() }));
}

/** Mensagem escrita pelo Kawan no painel: envia, e o bot sai da conversa (como se ele tivesse respondido pelo celular). */
export async function enviarDoPainel(telefone: string, texto: string) {
  if (!canal) throw new Error("WhatsApp não está conectado");
  await enfileirar(telefone, async () => {
    await enviar(telefone, texto, "kawan");
    const lead = await carregarLead(telefone, null);
    if (lead.estado === "triagem") { lead.estado = "humano"; await salvarLead(lead); }
  });
}

/** Muda quem atende o contato, pelo painel: "humano" (Kawan) ou "triagem" (bot). */
export async function definirAtendimento(telefone: string, estado: "humano" | "triagem") {
  await enfileirar(telefone, async () => {
    const lead = await carregarLead(telefone, null);
    lead.estado = estado;
    await salvarLead(lead);
  });
}

/** Ponto de entrada de toda mensagem recebida. `deMim` = enviada pelo próprio número do bot (Kawan respondendo pelo celular). */
export function receber(m: Recebida, deMim = false) {
  if (vistos.has(m.id)) return; // webhooks podem chegar repetidos
  vistos.add(m.id);
  if (vistos.size > 10_000) vistos.delete(vistos.values().next().value!);

  // Comandos: do seu WhatsApp pessoal para o bot, ou digitados por você no próprio número do bot.
  if (m.texto.trim().startsWith("#") && (deMim || (config.dono && m.telefone === config.dono))) {
    return void enfileirar(m.telefone, () => comandoDoDono(m.texto.trim(), m.telefone));
  }
  emitir(() => eventos.emit("mensagem", { telefone: m.telefone, nome: m.nome, texto: m.texto, arquivo: m.arquivo?.nome, origem: deMim ? "kawan" : "cliente", em: m.em }));
  if (deMim) return void enfileirar(m.telefone, () => kawanRespondeu(m.telefone));

  const p = pendentes.get(m.telefone);
  if (p) clearTimeout(p.timer);
  const msgs = [...(p?.msgs ?? []), m];
  const timer = setTimeout(() => {
    pendentes.delete(m.telefone);
    enfileirar(m.telefone, () => processar(msgs));
  }, config.esperaMs);
  pendentes.set(m.telefone, { msgs, timer });
}

function enfileirar(telefone: string, tarefa: () => Promise<void>) {
  const anterior = filas.get(telefone) ?? Promise.resolve();
  const proxima = anterior.then(tarefa).catch((e) => console.error(`[atendimento] ${telefone}:`, e));
  filas.set(telefone, proxima);
  return proxima;
}

async function processar(msgs: Recebida[]) {
  const primeira = msgs[0]!;
  const lead = await carregarLead(primeira.telefone, primeira.nome);
  lead.nomeWhatsapp ??= primeira.nome;

  const partes: string[] = [];
  for (const m of msgs) {
    if (m.arquivo) {
      try {
        const caminho = await salvarArquivo(lead.telefone, m.arquivo.nome, await m.arquivo.baixar());
        lead.arquivos.push({ nome: m.arquivo.nome, caminho, em: m.em.toISOString() });
        partes.push(`[a pessoa enviou o arquivo "${m.arquivo.nome}" (${m.arquivo.mime}); já está guardado para o Kawan]`);
      } catch (e) {
        console.error("[atendimento] não consegui baixar o arquivo:", e);
        partes.push(`[a pessoa tentou enviar o arquivo "${m.arquivo.nome}", mas o download falhou; peça para reenviar]`);
      }
    }
    if (m.texto) partes.push(m.texto);
  }

  // Depois da triagem (ou com o Kawan no comando), o bot só guarda o que chega e não responde.
  if (lead.estado !== "triagem") {
    await salvarLead(lead);
    if (lead.arquivos.length && msgs.some((m) => m.arquivo)) await avisarDono(`📎 ${rotulo(lead)} mandou arquivo: ${msgs.filter((m) => m.arquivo).map((m) => m.arquivo!.nome).join(", ")}`);
    return;
  }

  if (!motor) { await salvarLead(lead); return; } // automático desligado: você responde
  const { respostas, acoes } = await motor.responder(lead, partes.join("\n"));
  await salvarLead(lead);
  for (const r of respostas) await enviar(lead.telefone, r);
  for (const a of acoes) await aplicar(lead, a);
  await salvarLead(lead);
}

async function aplicar(lead: Lead, a: Acao) {
  if (a.tipo === "encaminhar") {
    lead.estado = "humano";
    emitir(() => eventos.emit("encaminhado", { lead, motivo: a.motivo }));
    await avisarDono(`🙋 ${rotulo(lead)} precisa de você.\nMotivo: ${a.motivo}\n\nResponda direto a ${lead.telefone}. Para devolver ao bot: #bot ${lead.telefone}`);
    return;
  }
  lead.estado = "concluida";
  const md = resumoMarkdown(lead, a.resumo, a.urgencia);
  const caminho = await salvarResumo(lead.telefone, md);
  lead.resumoEnviadoEm = new Date().toISOString();
  emitir(() => eventos.emit("triagem", { lead, resumo: a.resumo, urgencia: a.urgencia, caminho }));
  await avisarDono(resumoWhatsapp(lead, a.resumo, a.urgencia) + `\n\n(Ficha completa: ${caminho})`);
}

const rotulo = (l: Lead) => `${l.ficha.nome ?? l.nomeWhatsapp ?? "Contato"} (${l.telefone})`;

function linhasFicha(l: Lead) {
  const f = l.ficha;
  return [
    ["Nome", f.nome ?? l.nomeWhatsapp],
    ["WhatsApp", l.telefone],
    ["E-mail", f.email],
    ["Trabalho", f.tipo_trabalho],
    ["Curso", f.curso],
    ["Instituição", f.instituicao],
    ["Etapa", f.etapa_atual],
    ["Entrega", f.prazo_entrega],
    ["Defesa", f.data_defesa],
    ["Normas", f.normas_exigidas],
    ["Orientador pediu", f.exigencias_orientador],
    ["Serviços", f.servicos_desejados?.join(", ")],
    ["Preocupações", f.principais_preocupacoes],
    ["Observações", f.observacoes],
    ["Arquivos", l.arquivos.length ? l.arquivos.map((a) => a.nome).join(", ") : "nenhum ainda"],
  ].filter(([, v]) => v) as [string, string][];
}

function resumoWhatsapp(l: Lead, resumo: string, urgencia: string) {
  const sinal = urgencia === "alta" ? "🔴" : urgencia === "media" ? "🟡" : "🟢";
  return [`${sinal} *Nova triagem: ${rotulo(l)}*`, "", resumo, "", ...linhasFicha(l).map(([k, v]) => `*${k}:* ${v}`)].join("\n");
}

function resumoMarkdown(l: Lead, resumo: string, urgencia: string) {
  return [
    `# Triagem: ${l.ficha.nome ?? l.nomeWhatsapp ?? l.telefone}`,
    "",
    `Urgência: **${urgencia}** · início: ${l.criadoEm} · concluída: ${new Date().toISOString()}`,
    "",
    "## Resumo",
    resumo,
    "",
    "## Ficha",
    ...linhasFicha(l).map(([k, v]) => `- **${k}:** ${v}`),
    "",
    "## Arquivos",
    ...(l.arquivos.length ? l.arquivos.map((a) => `- ${a.nome} → \`${a.caminho}\``) : ["- nenhum ainda"]),
  ].join("\n");
}

async function avisarDono(texto: string) {
  console.log(`[para o Kawan]\n${texto}\n`);
  if (!config.dono) return;
  try { await canal.enviar(config.dono, texto); }
  catch (e) { console.error("[atendimento] não consegui avisar o Kawan no WhatsApp (o resumo ficou salvo em dados/resumos):", e instanceof Error ? e.message : e); }
}

/** Mensagem enviada pelo número do bot a um cliente (Kawan respondendo pelo celular, só no Baileys): o bot sai da conversa. */
async function kawanRespondeu(telefone: string) {
  if (telefone === config.dono) return;
  const lead = await carregarLead(telefone, null);
  if (lead.estado === "triagem" && lead.historico.length) { lead.estado = "humano"; await salvarLead(lead); console.log(`[atendimento] Kawan assumiu ${telefone}`); }
}

/** Comandos que o Kawan manda do WhatsApp pessoal para o número do bot. */
async function comandoDoDono(texto: string, conversa: string) {
  const [cmd, alvo] = texto.split(/\s+/);
  // Sem número: vale para a conversa onde o comando foi digitado (ex.: "#bot" dentro da conversa do cliente).
  const tel = (alvo ?? "").replace(/\D/g, "") || (conversa !== config.dono ? conversa : "");
  if ((cmd === "#assumir" || cmd === "#bot" || cmd === "#reabrir") && tel) {
    const lead = await carregarLead(tel, null);
    lead.estado = cmd === "#assumir" ? "humano" : "triagem";
    await salvarLead(lead);
    return avisarDono(cmd === "#assumir" ? `Ok, o bot parou de responder ${tel}.` : `Ok, o bot voltou a atender ${tel}.`);
  }
  return avisarDono("Comandos: #assumir <telefone> (o bot para de responder), #bot <telefone> (o bot volta a atender). Dentro da conversa do cliente, basta #assumir ou #bot.");
}

/** Para a simulação: espera a fila de um telefone esvaziar. */
export async function esperarFila(telefone: string) {
  for (let i = 0; i < 600 && pendentes.has(telefone); i++) await new Promise((r) => setTimeout(r, 100));
  await filas.get(telefone);
}
