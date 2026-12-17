import crypto from "node:crypto";

import { agora, inserir, rodar, todos, um } from "../db.js";

export type Plataforma = "instagram" | "tiktok" | "youtube";
export const PLATAFORMAS: Plataforma[] = ["instagram", "tiktok", "youtube"];

export type Conta = {
  plataforma: Plataforma;
  conta_id: string | null;
  conta_nome: string | null;
  token: string | null;
  refresh_token: string | null;
  expira_em: string | null;
  escopos: string | null;
  conectado_em: string;
  atualizado_em: string;
};

export const conta = (p: Plataforma) => um<Conta>("SELECT * FROM contas_sociais WHERE plataforma = ?", p);

export function salvarConta(p: Plataforma, d: Partial<Omit<Conta, "plataforma" | "conectado_em" | "atualizado_em">>) {
  const existe = conta(p);
  if (!existe) {
    inserir("contas_sociais", { plataforma: p, conta_id: d.conta_id ?? null, conta_nome: d.conta_nome ?? null, token: d.token ?? null, refresh_token: d.refresh_token ?? null, expira_em: d.expira_em ?? null, escopos: d.escopos ?? null, conectado_em: agora(), atualizado_em: agora() });
    return;
  }
  const cols = Object.entries(d).filter(([, v]) => v !== undefined);
  rodar(`UPDATE contas_sociais SET ${[...cols.map(([k]) => `${k} = ?`), "atualizado_em = ?"].join(", ")} WHERE plataforma = ?`, ...cols.map(([, v]) => v as string | null), agora(), p);
}

export const desconectar = (p: Plataforma) => rodar("DELETE FROM contas_sociais WHERE plataforma = ?", p);

/** Lista para a tela, sem os tokens. */
export const contasPublicas = () =>
  todos<Conta>("SELECT * FROM contas_sociais").map(({ token, refresh_token, ...resto }) => ({ ...resto, temToken: Boolean(token), temRefresh: Boolean(refresh_token) }));

export class ErroApi extends Error {
  constructor(public plataforma: string, msg: string, public status?: number) { super(`${plataforma}: ${msg}`); }
}

/** fetch + JSON com mensagem de erro legível (as APIs devolvem o erro em formatos diferentes). */
export async function pedirJson<T = any>(plataforma: string, url: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(60_000) });
  } catch (e) {
    const causa = (e as { cause?: { code?: string } }).cause?.code;
    throw new ErroApi(plataforma, `não consegui falar com o servidor (${causa ?? (e instanceof Error ? e.message : "sem resposta")}). Confira a internet e tente de novo.`);
  }
  const texto = await r.text();
  let corpo: any = null;
  try { corpo = texto ? JSON.parse(texto) : null; } catch { corpo = texto; }
  const erroTikTok = corpo?.error?.code && corpo.error.code !== "ok" ? corpo.error : null;
  if (!r.ok || erroTikTok) {
    const msg = erroTikTok?.message || corpo?.error?.message || corpo?.error_description || corpo?.error?.error_user_msg || (typeof corpo?.error === "string" ? corpo.error : null) || (typeof corpo === "string" ? corpo.slice(0, 300) : `HTTP ${r.status}`);
    throw new ErroApi(plataforma, `${msg}${erroTikTok?.code ? ` (${erroTikTok.code})` : ""}`, r.status);
  }
  return corpo as T;
}

// ------------------------------------------------------------------ OAuth com PKCE (TikTok e YouTube)

const pendentes = new Map<string, { plataforma: Plataforma; verificador: string; criado: number }>();

export function novoEstadoOAuth(plataforma: Plataforma) {
  for (const [k, v] of pendentes) if (Date.now() - v.criado > 15 * 60_000) pendentes.delete(k);
  const estado = crypto.randomBytes(24).toString("base64url");
  const verificador = crypto.randomBytes(48).toString("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 64);
  pendentes.set(estado, { plataforma, verificador, criado: Date.now() });
  return { estado, verificador };
}

export function consumirEstadoOAuth(estado: string | null, plataforma: Plataforma) {
  if (!estado) return null;
  const p = pendentes.get(estado);
  pendentes.delete(estado);
  if (!p || p.plataforma !== plataforma || Date.now() - p.criado > 15 * 60_000) return null;
  return p.verificador;
}

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest();

export function guardarMetricas(plataforma: Plataforma, dados: unknown) {
  inserir("metricas", { plataforma, dados_json: JSON.stringify(dados), coletado_em: agora() });
  // Guarda só os últimos 120 retratos de cada rede.
  rodar("DELETE FROM metricas WHERE plataforma = ? AND id NOT IN (SELECT id FROM metricas WHERE plataforma = ? ORDER BY coletado_em DESC LIMIT 120)", plataforma, plataforma);
}

export type ResultadoPublicacao = { status: "publicado" | "enviado_rascunho" | "processando" | "erro" | "manual"; id?: string; url?: string; erro?: string; detalhe?: string; em: string };
