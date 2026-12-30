/**
 * WhatsApp por QR code (Baileys), o mesmo método do Garimpo. Não é oficial: o WhatsApp pode banir
 * números que usam automação. Use um número só para o Socorro TCC.
 *
 * Adaptado de servicos/whatsapp do projeto Garimpo (github.com/matheusmongarde/garimpo),
 * licença MIT, © 2026 Matheus Mongarde. Ver NOTICE.md.
 */
import path from "node:path";
import fs from "node:fs/promises";

import { emitir } from "../armazenamento.js";
import { eventos } from "../eventos.js";
import { variantes } from "../regras.js";
import type { Canal, Recebida } from "./tipos.js";

const SESSAO_DIR = path.resolve(process.env.PASTA_SESSAO || ".sessao");
const digitos = (s: string) => s.replace(/\D/g, "");
const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Inicia a sessão. `aoReceber` é chamado para cada mensagem de conversa individual (grupos e status são ignorados). */
export async function iniciarBaileys(aoReceber: (m: Recebida, deMim: boolean) => void): Promise<Canal> {
  // Import dinâmico: a dependência é opcional e só é carregada com CANAL=baileys.
  const B = await import("@whiskeysockets/baileys");
  const makeWASocket = B.default;
  const qrTerminal = (await import("qrcode-terminal")).default as { generate(t: string, o: { small: boolean }): void };
  const { pino } = await import("pino").catch(() => ({ pino: null as null }));
  const logger = pino ? pino({ level: "silent" }) : undefined;

  let sock: ReturnType<typeof makeWASocket> | null = null;
  const enviados = new Set<string>();
  let tentativas = 0;
  let estado: "conectando" | "conectado" | "caiu" | "deslogado" = "conectando";
  let geracao = 0; // ignora eventos de um socket antigo depois de "nova sessão"
  const mudar = (e: typeof estado, detalhe?: string) => { estado = e; emitir(() => eventos.emit("conexao", e, detalhe)); };

  async function conectar() {
    const minha = ++geracao;
    mudar("conectando");
    await fs.mkdir(SESSAO_DIR, { recursive: true });
    const { state, saveCreds } = await B.useMultiFileAuthState(SESSAO_DIR);
    const { version } = await B.fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    const s = makeWASocket({ ...(version ? { version } : {}), auth: state, ...(logger ? { logger } : {}), browser: B.Browsers.macOS("Socorro TCC"), markOnlineOnConnect: false, syncFullHistory: false });
    sock = s;
    s.ev.on("creds.update", saveCreds);
    s.ev.on("connection.update", async (u) => {
      if (minha !== geracao) return;
      if (u.qr) {
        emitir(() => eventos.emit("qr", u.qr!));
        console.log("[baileys] Leia o QR code no WhatsApp (Aparelhos conectados → Conectar aparelho):");
        qrTerminal.generate(u.qr, { small: true });
      }
      if (u.connection === "open") { tentativas = 0; console.log(`[baileys] conectado como ${s.user?.id ?? "?"}`); mudar("conectado", s.user?.id); }
      if (u.connection === "close") {
        const codigo = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        sock = null;
        if (codigo === B.DisconnectReason.loggedOut) {
          console.log("[baileys] sessão encerrada no celular; apague .sessao/ e rode de novo para ler outro QR (no painel: botão \"Gerar novo QR\").");
          mudar("deslogado");
          return;
        }
        const espera = Math.min(60_000, 2_000 * 2 ** Math.min(++tentativas, 5));
        console.log(`[baileys] caiu (código ${codigo ?? "?"}); reconectando em ${espera / 1000} s`);
        mudar("caiu", `código ${codigo ?? "?"}; reconectando em ${espera / 1000} s`);
        setTimeout(() => { if (minha === geracao) void conectar(); }, espera);
      }
    });
    s.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return;
      for (const m of messages) void repassar(s, m);
    });
  }

  async function telefoneDo(s: NonNullable<typeof sock>, m: import("@whiskeysockets/baileys").WAMessage) {
    const jid = m.key.remoteJid ?? "";
    if (jid.endsWith("@s.whatsapp.net")) return digitos(jid.split("@")[0]!);
    if (jid.endsWith("@lid")) {
      const alt = (m.key as { remoteJidAlt?: string }).remoteJidAlt;
      if (alt?.endsWith("@s.whatsapp.net")) return digitos(alt.split("@")[0]!);
      const pn = await s.signalRepository.lidMapping.getPNForLID(jid).catch(() => null);
      if (pn) return digitos(pn.split("@")[0]!.split(":")[0]!);
    }
    return null;
  }

  async function repassar(s: NonNullable<typeof sock>, m: import("@whiskeysockets/baileys").WAMessage) {
    const jid = m.key.remoteJid;
    if (!jid || !m.key.id || !m.message) return;
    if (B.isJidGroup(jid) || B.isJidBroadcast(jid) || B.isJidStatusBroadcast(jid) || B.isJidNewsletter(jid)) return;
    if (m.key.fromMe && enviados.has(m.key.id)) return; // eco do que o próprio bot enviou
    const c = m.message;
    const msg = c.ephemeralMessage?.message ?? c.viewOnceMessage?.message ?? c.viewOnceMessageV2?.message ?? c;
    const doc = msg.documentMessage ?? msg.documentWithCaptionMessage?.message?.documentMessage;
    const img = msg.imageMessage;
    const voz = msg.audioMessage;
    const texto = msg.conversation ?? msg.extendedTextMessage?.text ?? doc?.caption ?? img?.caption ?? (voz || doc || img ? "" : null);
    if (texto === null || texto === undefined) return;
    const telefone = await telefoneDo(s, m);
    if (!telefone) return;
    const ts = Number(m.messageTimestamp ?? 0);
    const baixar = async () => (await B.downloadMediaMessage(m, "buffer", {}, { logger: logger as never, reuploadRequest: s.updateMediaMessage })) as Buffer;
    aoReceber({
      id: m.key.id,
      telefone,
      nome: m.pushName ?? null,
      texto,
      em: ts > 0 ? new Date(ts * 1000) : new Date(),
      arquivo: doc || img
        ? {
            nome: doc?.fileName ?? "imagem.jpg",
            mime: doc?.mimetype ?? img?.mimetype ?? "application/octet-stream",
            baixar,
          }
        : null,
      audio: voz ? { nome: `audio-${m.key.id}.ogg`, mime: voz.mimetype ?? "audio/ogg", baixar } : null,
    }, Boolean(m.key.fromMe));
  }

  await conectar();

  return {
    nome: "baileys",
    estado: () => estado,
    async novaSessao() {
      const antigo = sock;
      geracao++; // o socket antigo para de reconectar
      sock = null;
      await antigo?.logout().catch(() => {});
      antigo?.end(undefined);
      await fs.rm(SESSAO_DIR, { recursive: true, force: true });
      tentativas = 0;
      await conectar();
    },
    async verificar(telefone) {
      if (!sock) throw new Error("WhatsApp (Baileys) desconectado");
      for (const numero of variantes(telefone)) {
        const [achado] = (await sock.onWhatsApp(`${numero}@s.whatsapp.net`)) ?? [];
        if (!achado?.exists) continue;
        // O jid devolvido é o número de verdade, que pode não ter o nono dígito.
        return achado.jid.endsWith("@s.whatsapp.net") ? digitos(achado.jid.split("@")[0]!.split(":")[0]!) : numero;
      }
      return null;
    },
    async enviar(telefone, texto) {
      if (!sock) throw new Error("WhatsApp (Baileys) desconectado");
      const s = sock;
      const jid = `${digitos(telefone)}@s.whatsapp.net`;
      // "Digitando…" proporcional ao texto, como no Garimpo.
      await s.sendPresenceUpdate("composing", jid).catch(() => {});
      await dorme(Math.min(6_000, 1_500 + texto.length * 30));
      await s.sendPresenceUpdate("paused", jid).catch(() => {});
      const r = await s.sendMessage(jid, { text: texto });
      if (r?.key.id) {
        enviados.add(r.key.id);
        if (enviados.size > 5_000) enviados.delete(enviados.values().next().value!);
      }
    },
  };
}
