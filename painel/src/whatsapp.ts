/**
 * Liga o bot do WhatsApp (bot-whatsapp/) dentro do painel e transforma cada conversa em cliente + pedido.
 * O bot continua o mesmo: Baileys por QR code, triagem com o Claude, resumo no seu WhatsApp.
 * O painel só escuta os eventos dele e grava no banco.
 */
import fs from "node:fs/promises";
import path from "node:path";

import QRCode from "qrcode";

import { config, RAIZ_BOT } from "./config.js";
import { agora, atualizar, inserir, registrarHistorico, rodar, todos, um } from "./db.js";
import { chamarIa, lerAtendente } from "./ia.js";
import { avisar } from "./sse.js";

// O bot grava fichas, resumos e arquivos em bot-whatsapp/dados e a sessão em bot-whatsapp/.sessao,
// os mesmos lugares de quando ele roda sozinho com `npm start`.
process.env.PASTA_DADOS ||= path.join(RAIZ_BOT, "dados");
process.env.PASTA_SESSAO ||= path.join(RAIZ_BOT, ".sessao");
process.env.PASTA_DADOS = path.resolve(RAIZ_BOT, process.env.PASTA_DADOS);
process.env.PASTA_SESSAO = path.resolve(RAIZ_BOT, process.env.PASTA_SESSAO);
export const PASTA_DADOS_BOT = process.env.PASTA_DADOS;

type Bot = {
  atendimento: typeof import("../../bot-whatsapp/src/atendimento.js");
  eventos: typeof import("../../bot-whatsapp/src/eventos.js")["eventos"];
  armazenamento: typeof import("../../bot-whatsapp/src/armazenamento.js");
};
type Lead = import("../../bot-whatsapp/src/armazenamento.js").Lead;

let bot: Bot | null = null;
const estado = {
  ativo: false,
  conexao: "desligado" as string,
  detalhe: "" as string,
  qr: null as string | null,
  qrSvg: null as string | null,
  erro: null as string | null,
  motor: "roteiro" as string,
  dono: Boolean(config.dono),
};

export const estadoWhatsapp = () => ({ ...estado, qr: undefined });

export async function iniciarWhatsapp() {
  if (config.semWhatsapp) {
    estado.conexao = "desligado";
    estado.detalhe = "Painel iniciado sem WhatsApp (npm run sem-whatsapp).";
    await importarFichasExistentes().catch((e) => console.error("[whatsapp] importação:", e));
    return;
  }
  try {
    const [atendimento, ev, armazenamento] = await Promise.all([
      import("../../bot-whatsapp/src/atendimento.js"),
      import("../../bot-whatsapp/src/eventos.js"),
      import("../../bot-whatsapp/src/armazenamento.js"),
    ]);
    bot = { atendimento, eventos: ev.eventos, armazenamento };
  } catch (e) {
    estado.erro = `Não consegui carregar o bot (rode "npm run instalar" na pasta principal): ${e instanceof Error ? e.message : e}`;
    console.error("[whatsapp]", estado.erro);
    return;
  }

  aplicarMotor();
  const { eventos } = bot;
  eventos.on("qr", async (qr) => {
    estado.qr = qr;
    estado.qrSvg = await QRCode.toString(qr, { type: "svg", margin: 1 });
    estado.conexao = "aguardando_qr";
    avisar("whatsapp", estadoWhatsapp());
  });
  eventos.on("conexao", (e, detalhe) => {
    estado.conexao = e;
    estado.detalhe = detalhe ?? "";
    if (e === "conectado") { estado.qr = null; estado.qrSvg = null; }
    avisar("whatsapp", estadoWhatsapp());
  });
  eventos.on("lead", (lead) => seguro(() => sincronizarLead(lead)));
  eventos.on("triagem", ({ lead, resumo, urgencia, caminho }) => seguro(() => {
    const { clienteId, pedidoId } = sincronizarLead(lead);
    atualizar("pedidos", pedidoId, { resumo_triagem: resumo, urgencia: ["baixa", "media", "alta"].includes(urgencia) ? urgencia : null, atualizado_em: agora() });
    registrarHistorico(clienteId, pedidoId, "triagem", `Triagem concluída pelo bot (urgência ${urgencia}). ${resumo}\nFicha: ${caminho}`);
    avisar("lead", { clienteId, pedidoId, tipo: "triagem" });
  }));
  eventos.on("encaminhado", ({ lead, motivo }) => seguro(() => {
    const { clienteId, pedidoId } = sincronizarLead(lead);
    registrarHistorico(clienteId, pedidoId, "whatsapp", `O bot passou a conversa para você: ${motivo}`);
    avisar("lead", { clienteId, pedidoId, tipo: "encaminhado" });
  }));
  eventos.on("mensagem", (m) => seguro(() => {
    if (config.dono && m.telefone === config.dono) return; // avisos para o seu WhatsApp pessoal não entram na conversa do cliente
    inserir("mensagens", { telefone: m.telefone, origem: m.origem, texto: m.texto || null, arquivo: m.arquivo ?? null, em: m.em.toISOString() });
    avisar("mensagem", { telefone: m.telefone });
  }));

  await importarFichasExistentes().catch((e) => console.error("[whatsapp] importação:", e));

  try {
    if ((process.env.CANAL || "baileys") === "baileys") {
      const { iniciarBaileys } = await import("../../bot-whatsapp/src/canal/baileys.js");
      bot.atendimento.usarCanal(await iniciarBaileys(bot.atendimento.receber));
    } else {
      // Canal oficial da Meta precisa de webhook público: rode o bot sozinho (npm start em bot-whatsapp) numa VPS.
      estado.erro = "CANAL=meta usa webhook público; nesse caso rode o bot sozinho. O painel continua importando as fichas da pasta dados/.";
      return;
    }
    estado.ativo = true;
  } catch (e) {
    estado.erro = `Falha ao iniciar o WhatsApp: ${e instanceof Error ? e.message : e}`;
    console.error("[whatsapp]", estado.erro);
  }
}

/**
 * Escolhe quem faz a triagem conforme Conexões → IA: roteiro (sem IA), a IA ativa, ou ninguém.
 * Chame de novo sempre que a configuração mudar.
 */
export async function aplicarMotor() {
  const modo = lerAtendente().modo;
  estado.motor = modo;
  if (!bot) return;
  if (modo === "desligado") bot.atendimento.usarMotor(null);
  else if (modo === "roteiro") bot.atendimento.usarMotor((await import("../../bot-whatsapp/src/roteiro.js")).motorRoteiro);
  else {
    const { criarMotorJson } = await import("../../bot-whatsapp/src/triagem-json.js");
    bot.atendimento.usarMotor(criarMotorJson((p) => chamarIa({ ...p, maxTokens: 1500 }), "ia"));
  }
  avisar("whatsapp", estadoWhatsapp());
}

function seguro(f: () => void) {
  try { f(); } catch (e) { console.error("[whatsapp → painel]", e); }
}

/** Origem do lead a partir do "(ref: instagram/reel-b)" que a landing page põe na primeira mensagem. */
export function lerRef(textos: string[]) {
  for (const t of textos) {
    const m = t.match(/\(ref:\s*([^)\s]{1,120})\)/i);
    if (m) return m[1]!;
  }
  return null;
}

function primeirosTextos(lead: Lead) {
  const out: string[] = [];
  for (const m of lead.historico) {
    if (m.role !== "user") continue;
    if (typeof m.content === "string") out.push(m.content);
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Cria ou atualiza o cliente (pelo telefone) e o pedido aberto dele a partir da ficha do bot.
 * Só preenche o que está vazio no painel: o que você editou à mão nunca é sobrescrito.
 */
export function sincronizarLead(lead: Lead) {
  const f = lead.ficha ?? {};
  const ref = lerRef(primeirosTextos(lead));
  let cliente = um<{ id: number; nome: string | null; email: string | null; curso: string | null; instituicao: string | null; origem: string | null }>("SELECT * FROM clientes WHERE telefone = ?", lead.telefone);
  if (!cliente) {
    const id = inserir("clientes", {
      telefone: lead.telefone, nome: f.nome ?? lead.nomeWhatsapp ?? null, email: f.email ?? null, curso: f.curso ?? null,
      instituicao: f.instituicao ?? null, origem: ref ? `whatsapp · ${ref}` : "whatsapp", criado_em: lead.criadoEm ?? agora(), atualizado_em: agora(),
    });
    registrarHistorico(id, null, "whatsapp", `Novo contato pelo WhatsApp${ref ? ` (origem: ${ref})` : ""}.`, lead.criadoEm ?? agora());
    cliente = um("SELECT * FROM clientes WHERE id = ?", id)!;
    avisar("lead", { clienteId: id, tipo: "novo" });
  } else {
    const faltando: Record<string, string> = {};
    const nomeFicha = f.nome ?? null;
    if (nomeFicha && (!cliente.nome || cliente.nome === lead.nomeWhatsapp)) faltando.nome = nomeFicha;
    if (!cliente.email && f.email) faltando.email = f.email;
    if (!cliente.curso && f.curso) faltando.curso = f.curso;
    if (!cliente.instituicao && f.instituicao) faltando.instituicao = f.instituicao;
    if (Object.keys(faltando).length) atualizar("clientes", cliente.id, { ...faltando, atualizado_em: agora() });
  }

  // Pedido "aberto" = qualquer um que não esteja concluído ou perdido. Sem nenhum, abre um lead novo.
  let pedido = um<{ id: number; titulo: string | null; tipo_trabalho: string | null; servicos: string | null; prazo_entrega: string | null; data_defesa: string | null }>(
    "SELECT * FROM pedidos WHERE cliente_id = ? AND etapa NOT IN ('concluido','perdido') ORDER BY criado_em DESC LIMIT 1", cliente.id);
  const titulo = [f.tipo_trabalho, f.curso].filter(Boolean).join(" · ") || null;
  const servicos = f.servicos_desejados?.join(", ") ?? null;
  if (!pedido) {
    // Cliente antigo, com todos os pedidos fechados, mandando "obrigado" ou um arquivo: não abre pedido novo.
    // Só abre se o bot voltou a fazer triagem (#bot no WhatsApp ou "Devolver ao bot" no painel).
    const ultimo = um<{ id: number }>("SELECT id FROM pedidos WHERE cliente_id = ? ORDER BY criado_em DESC LIMIT 1", cliente.id);
    if (ultimo && lead.estado !== "triagem") return { clienteId: cliente.id, pedidoId: ultimo.id };
    const id = inserir("pedidos", {
      cliente_id: cliente.id, titulo, tipo_trabalho: f.tipo_trabalho ?? null, servicos, etapa: "lead", etapa_desde: agora(),
      prazo_entrega: dataISO(f.prazo_entrega), data_defesa: dataISO(f.data_defesa), origem: ref ?? "whatsapp",
      ficha_json: JSON.stringify(fichaPublica(lead)), criado_em: agora(), atualizado_em: agora(),
    });
    registrarHistorico(cliente.id, id, "pedido", `Pedido #${id} aberto a partir da conversa no WhatsApp.`);
    pedido = { id, titulo, tipo_trabalho: f.tipo_trabalho ?? null, servicos, prazo_entrega: null, data_defesa: null };
  } else {
    const mudar: Record<string, string | null> = { ficha_json: JSON.stringify(fichaPublica(lead)), atualizado_em: agora() };
    if (!pedido.titulo && titulo) mudar.titulo = titulo;
    if (!pedido.tipo_trabalho && f.tipo_trabalho) mudar.tipo_trabalho = f.tipo_trabalho;
    if (!pedido.servicos && servicos) mudar.servicos = servicos;
    if (!pedido.prazo_entrega && dataISO(f.prazo_entrega)) mudar.prazo_entrega = dataISO(f.prazo_entrega);
    if (!pedido.data_defesa && dataISO(f.data_defesa)) mudar.data_defesa = dataISO(f.data_defesa);
    atualizar("pedidos", pedido.id, mudar);
  }
  avisar("pedido", { pedidoId: pedido.id });
  return { clienteId: cliente.id, pedidoId: pedido.id };
}

/** Ficha sem o histórico bruto da API (que é grande e fica no arquivo do bot). */
function fichaPublica(lead: Lead) {
  return { estado: lead.estado, ficha: lead.ficha, arquivos: lead.arquivos, nomeWhatsapp: lead.nomeWhatsapp, criadoEm: lead.criadoEm, resumoEnviadoEm: lead.resumoEnviadoEm };
}

/** "15/03/2027", "2027-03-15" ou "até 15/03/2027" → "2027-03-15". Texto livre ("fim de março") fica só na ficha. */
export function dataISO(s: string | undefined | null) {
  if (!s) return null;
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (br) {
    const ano = br[3]!.length === 2 ? `20${br[3]}` : br[3]!;
    return `${ano}-${br[2]!.padStart(2, "0")}-${br[1]!.padStart(2, "0")}`;
  }
  return null;
}

/** Na partida, lê as fichas que o bot já gravou (inclusive quando ele rodou sozinho, sem o painel). */
export async function importarFichasExistentes() {
  const pasta = path.join(PASTA_DADOS_BOT, "leads");
  let arquivos: string[] = [];
  try { arquivos = (await fs.readdir(pasta)).filter((a) => a.endsWith(".json")); } catch { return 0; }
  let n = 0;
  for (const a of arquivos) {
    try {
      const lead = JSON.parse(await fs.readFile(path.join(pasta, a), "utf8")) as Lead;
      if (!lead.telefone || lead.telefone === config.dono) continue;
      const existente = um<{ atualizado_em: string }>("SELECT p.atualizado_em FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE c.telefone = ? ORDER BY p.criado_em DESC LIMIT 1", lead.telefone);
      if (existente && existente.atualizado_em >= lead.atualizadoEm) continue;
      sincronizarLead(lead);
      n++;
    } catch (e) {
      console.error(`[whatsapp] ficha ${a} ignorada:`, e instanceof Error ? e.message : e);
    }
  }
  if (n) console.log(`[whatsapp] ${n} ficha(s) do bot importada(s) para o painel`);
  return n;
}

/** Conversa da triagem (só os textos), lida do arquivo do bot. */
export async function conversaTriagem(telefone: string) {
  try {
    const lead = JSON.parse(await fs.readFile(path.join(PASTA_DADOS_BOT, "leads", `${telefone.replace(/\D/g, "")}.json`), "utf8")) as Lead;
    const linhas: { quem: "cliente" | "bot"; texto: string }[] = [];
    for (const m of lead.historico) {
      if (m.role === "user" && typeof m.content === "string") linhas.push({ quem: "cliente", texto: m.content });
      if (m.role === "assistant") {
        const blocos = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
        for (const b of blocos as { type: string; text?: string }[]) if (b.type === "text" && b.text?.trim()) linhas.push({ quem: "bot", texto: b.text.trim() });
      }
    }
    return { estado: lead.estado, ficha: lead.ficha, arquivos: lead.arquivos.map((a) => ({ ...a, caminho: path.relative(PASTA_DADOS_BOT, a.caminho) })), linhas };
  } catch {
    return null;
  }
}

/** Caminho absoluto de um arquivo do cliente, só se estiver dentro de bot-whatsapp/dados (nada fora disso é servido). */
export function arquivoSeguro(relativo: string) {
  const abs = path.resolve(PASTA_DADOS_BOT, relativo);
  if (!abs.startsWith(path.resolve(PASTA_DADOS_BOT) + path.sep)) return null;
  return abs;
}

export async function enviarMensagem(telefone: string, texto: string) {
  if (!bot || !estado.ativo) throw new Error("O WhatsApp não está ligado no painel.");
  if (estado.conexao !== "conectado") throw new Error("O WhatsApp ainda não está conectado (leia o QR code na aba WhatsApp).");
  await bot.atendimento.enviarDoPainel(telefone.replace(/\D/g, ""), texto);
}

export async function definirAtendimento(telefone: string, quem: "humano" | "triagem") {
  if (!bot) throw new Error("O bot não está carregado.");
  await bot.atendimento.definirAtendimento(telefone.replace(/\D/g, ""), quem);
  const c = um<{ id: number }>("SELECT id FROM clientes WHERE telefone = ?", telefone.replace(/\D/g, ""));
  if (c) registrarHistorico(c.id, null, "whatsapp", quem === "humano" ? "Você assumiu a conversa (o bot parou de responder)." : "A conversa voltou para o bot.");
}

export async function novoQr() {
  const canal = bot?.atendimento.canalAtual();
  if (!canal?.novaSessao) throw new Error("Só disponível com o WhatsApp por QR code ligado.");
  estado.qr = null; estado.qrSvg = null; estado.conexao = "conectando";
  avisar("whatsapp", estadoWhatsapp());
  await canal.novaSessao();
}

/** Lembrete no seu WhatsApp pessoal (usado pela agenda de posts). Falha em silêncio se o bot não estiver conectado. */
export async function avisarDono(texto: string) {
  const canal = bot?.atendimento.canalAtual();
  if (!canal || !config.dono || estado.conexao !== "conectado") return false;
  try { await canal.enviar(config.dono, texto); return true; } catch { return false; }
}

export function limparMensagensAntigas(dias = 365) {
  rodar("DELETE FROM mensagens WHERE em < ?", new Date(Date.now() - dias * 864e5).toISOString());
}

export const ultimasConversas = () => todos(
  `SELECT m.telefone, MAX(m.em) AS ultima, COUNT(*) AS total, c.id AS cliente_id, c.nome
   FROM mensagens m LEFT JOIN clientes c ON c.telefone = m.telefone GROUP BY m.telefone ORDER BY ultima DESC LIMIT 30`);
