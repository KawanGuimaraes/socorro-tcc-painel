/**
 * WhatsApp Cloud API (oficial, da Meta). Recebe pelo webhook e envia pela Graph API.
 * Responder dentro de 24 h da última mensagem do cliente é grátis; fora disso, só com modelo aprovado.
 *
 * O formato do webhook e da verificação de assinatura segue o adaptador "meta" do projeto Garimpo
 * (github.com/matheusmongarde/garimpo, licença MIT, © 2026 Matheus Mongarde).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { config } from "../config.js";
import type { Canal, Recebida } from "./tipos.js";

const auth = () => ({ authorization: `Bearer ${config.meta.token}` });

export const canalMeta: Canal = {
  nome: "meta",
  async enviar(telefone, texto) {
    const r = await fetch(`${config.meta.graph}/${config.meta.phoneNumberId}/messages`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: telefone, type: "text", text: { body: texto, preview_url: false } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`Meta respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  },
};

/** GET do webhook: a Meta confirma o endereço mandando hub.challenge. */
export function verificarWebhook(u: URLSearchParams): string | null {
  if (u.get("hub.mode") === "subscribe" && config.meta.verifyToken && u.get("hub.verify_token") === config.meta.verifyToken) return u.get("hub.challenge");
  return null;
}

export function assinaturaValida(bruto: string, cabecalho: string | null) {
  if (!config.meta.appSecret) return true; // sem segredo configurado: aceita (só para testes)
  const esperado = Buffer.from(`sha256=${createHmac("sha256", config.meta.appSecret).update(bruto).digest("hex")}`);
  const dado = Buffer.from(cabecalho ?? "");
  return dado.length === esperado.length && timingSafeEqual(dado, esperado);
}

async function baixarMidia(id: string): Promise<Buffer> {
  const info = (await (await fetch(`${config.meta.graph}/${id}`, { headers: auth(), signal: AbortSignal.timeout(15_000) })).json()) as { url?: string };
  if (!info.url) throw new Error("Meta: mídia sem URL");
  const r = await fetch(info.url, { headers: auth(), signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`Meta: mídia indisponível (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

type Midia = { id: string; mime_type?: string; filename?: string; caption?: string };
type Corpo = {
  entry?: { changes?: { value?: {
    contacts?: { wa_id?: string; profile?: { name?: string } }[];
    messages?: {
      id: string; from: string; timestamp: string; type: string;
      text?: { body?: string };
      document?: Midia; image?: Midia; audio?: Midia;
      button?: { text?: string };
      interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
    }[];
  } }[] }[];
};

/** Converte o corpo do webhook nas mensagens recebidas (ignora status de entrega e afins). */
export function lerWebhook(bruto: string): Recebida[] {
  const c = JSON.parse(bruto || "{}") as Corpo;
  const saida: Recebida[] = [];
  for (const e of c.entry ?? [])
    for (const ch of e.changes ?? [])
      for (const m of ch.value?.messages ?? []) {
        const nome = ch.value?.contacts?.find((x) => x.wa_id === m.from)?.profile?.name ?? null;
        const midia = m.document ?? m.image;
        const texto =
          m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ??
          midia?.caption ?? (m.audio ? "[áudio]" : midia ? "" : `[${m.type}]`);
        saida.push({
          id: m.id,
          telefone: m.from,
          nome,
          texto,
          em: new Date(Number(m.timestamp) * 1000),
          arquivo: midia
            ? { nome: midia.filename ?? (m.image ? "imagem.jpg" : "arquivo"), mime: midia.mime_type ?? "application/octet-stream", baixar: () => baixarMidia(midia.id) }
            : null,
        });
      }
  return saida;
}
