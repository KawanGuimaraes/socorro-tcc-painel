/**
 * TikTok (Login Kit para desktop + Content Posting API + Display API).
 *
 * Requisitos: conta de desenvolvedor em developers.tiktok.com, um app com os produtos Login Kit e
 * Content Posting API, e a URL de retorno http://localhost:<porta>/oauth/tiktok/callback/ cadastrada.
 * Escopos: user.info.basic, user.info.stats, video.list, video.upload (e video.publish para o modo direto).
 *
 * Importante: enquanto o app não passa pela auditoria do TikTok, o que for publicado direto pela API
 * fica PRIVADO (só você vê). Por isso o padrão aqui é o modo "rascunho": o vídeo vai para a caixa de
 * entrada do app do TikTok e você finaliza lá (legenda, som, capa), e aí ele sai público normalmente.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";

import { config, urlBase } from "../config.js";
import { conta, consumirEstadoOAuth, ErroApi, guardarMetricas, novoEstadoOAuth, pedirJson, salvarConta, sha256, type ResultadoPublicacao } from "./comum.js";

const P = "tiktok";
const API = "https://open.tiktokapis.com";
export const retornoTikTok = () => `${urlBase()}/oauth/tiktok/callback/`;

const escopos = () => ["user.info.basic", "user.info.stats", "video.list", "video.upload", ...(config.tiktok.modo === "direto" ? ["video.publish"] : [])];

export function urlAutorizacao() {
  if (!config.tiktok.clientKey || !config.tiktok.clientSecret) throw new ErroApi(P, "preencha TIKTOK_CLIENT_KEY e TIKTOK_CLIENT_SECRET no painel/.env e reinicie");
  const { estado, verificador } = novoEstadoOAuth("tiktok");
  const q = new URLSearchParams({
    client_key: config.tiktok.clientKey, response_type: "code", scope: escopos().join(","), redirect_uri: retornoTikTok(), state: estado,
    // No desktop o TikTok usa o SHA-256 em hexadecimal (não base64url como o padrão PKCE).
    code_challenge: sha256(verificador).toString("hex"), code_challenge_method: "S256",
  });
  return `https://www.tiktok.com/v2/auth/authorize/?${q}`;
}

async function guardarTokens(r: any) {
  salvarConta("tiktok", {
    conta_id: r.open_id ?? undefined, token: r.access_token, refresh_token: r.refresh_token ?? undefined,
    expira_em: new Date(Date.now() + (r.expires_in ?? 86400) * 1000).toISOString(), escopos: r.scope ?? undefined,
  });
}

export async function concluirAutorizacao(q: URLSearchParams) {
  if (q.get("error")) throw new ErroApi(P, q.get("error_description") || q.get("error")!);
  const verificador = consumirEstadoOAuth(q.get("state"), "tiktok");
  if (!verificador) throw new ErroApi(P, "autorização expirada ou de outra aba; tente conectar de novo");
  const r = await pedirJson(P, `${API}/v2/oauth/token/`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: config.tiktok.clientKey, client_secret: config.tiktok.clientSecret, code: q.get("code") ?? "", grant_type: "authorization_code", redirect_uri: retornoTikTok(), code_verifier: verificador }),
  });
  await guardarTokens(r);
  try {
    const eu = await pedirJson(P, `${API}/v2/user/info/?fields=open_id,display_name,username`, { headers: { authorization: `Bearer ${r.access_token}` } });
    salvarConta("tiktok", { conta_nome: eu.data?.user?.username || eu.data?.user?.display_name || null });
  } catch { /* nome é só enfeite */ }
}

/** O token do TikTok vale 24 h; o refresh vale 1 ano. Renova sempre que faltar menos de 1 h. */
async function token() {
  const c = conta("tiktok");
  if (!c?.token) throw new ErroApi(P, "conta não conectada");
  if (c.expira_em && new Date(c.expira_em).getTime() - Date.now() > 3600_000) return c.token;
  if (!c.refresh_token) throw new ErroApi(P, "token vencido; conecte de novo");
  const r = await pedirJson(P, `${API}/v2/oauth/token/`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: config.tiktok.clientKey, client_secret: config.tiktok.clientSecret, grant_type: "refresh_token", refresh_token: c.refresh_token }),
  });
  await guardarTokens(r);
  return r.access_token as string;
}
export const renovarToken = () => token().then(() => undefined);

/** Regras de pedaços do TikTok: até 64 MB vai inteiro; acima, pedaços de 10 MB e o último leva a sobra. */
export function planoPedacos(tamanho: number) {
  const MAX_UNICO = 64 * 1024 * 1024;
  if (tamanho <= MAX_UNICO) return { chunk_size: tamanho, total_chunk_count: 1 };
  const chunk = 10 * 1024 * 1024;
  return { chunk_size: chunk, total_chunk_count: Math.floor(tamanho / chunk) };
}

export async function publicar(p: { legenda: string; midiaCaminho: string | null }): Promise<ResultadoPublicacao> {
  if (!p.midiaCaminho || !/\.(mp4|mov|webm)$/i.test(p.midiaCaminho)) throw new ErroApi(P, "anexe o vídeo (MP4, MOV ou WebM) ao post");
  const t = await token();
  const tamanho = (await fsp.stat(p.midiaCaminho)).size;
  const pedacos = planoPedacos(tamanho);
  const fonte = { source: "FILE_UPLOAD", video_size: tamanho, ...pedacos };
  const cab = { authorization: `Bearer ${t}`, "content-type": "application/json; charset=UTF-8" };

  let init: any;
  if (config.tiktok.modo === "direto") {
    const info = await pedirJson(P, `${API}/v2/post/publish/creator_info/query/`, { method: "POST", headers: cab, body: "{}" });
    const opcoes: string[] = info.data?.privacy_level_options ?? ["SELF_ONLY"];
    const privacidade = opcoes.includes("PUBLIC_TO_EVERYONE") ? "PUBLIC_TO_EVERYONE" : opcoes.includes("SELF_ONLY") ? "SELF_ONLY" : opcoes[0]!;
    init = await pedirJson(P, `${API}/v2/post/publish/video/init/`, {
      method: "POST", headers: cab,
      body: JSON.stringify({ post_info: { title: (p.legenda ?? "").slice(0, 2200), privacy_level: privacidade, disable_comment: false, disable_duet: false, disable_stitch: false }, source_info: fonte }),
    });
  } else {
    init = await pedirJson(P, `${API}/v2/post/publish/inbox/video/init/`, { method: "POST", headers: cab, body: JSON.stringify({ source_info: fonte }) });
  }
  const { upload_url, publish_id } = init.data ?? {};
  if (!upload_url) throw new ErroApi(P, "o TikTok não devolveu o endereço de upload");

  const mime = /\.mov$/i.test(p.midiaCaminho) ? "video/quicktime" : /\.webm$/i.test(p.midiaCaminho) ? "video/webm" : "video/mp4";
  for (let i = 0; i < pedacos.total_chunk_count; i++) {
    const inicio = i * pedacos.chunk_size;
    const fim = i === pedacos.total_chunk_count - 1 ? tamanho - 1 : inicio + pedacos.chunk_size - 1;
    const r = await fetch(upload_url, {
      method: "PUT",
      headers: { "content-type": mime, "content-length": String(fim - inicio + 1), "content-range": `bytes ${inicio}-${fim}/${tamanho}` },
      body: fs.createReadStream(p.midiaCaminho, { start: inicio, end: fim }) as unknown as BodyInit,
      // @ts-expect-error: o fetch do Node exige "duplex" para corpo em stream
      duplex: "half",
      signal: AbortSignal.timeout(20 * 60_000),
    });
    if (!r.ok) throw new ErroApi(P, `falha ao enviar o pedaço ${i + 1}/${pedacos.total_chunk_count} (HTTP ${r.status})`);
  }

  // Confere o processamento por até ~2 minutos; depois disso fica "processando" e a agenda confere de novo.
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    const s = await pedirJson(P, `${API}/v2/post/publish/status/fetch/`, { method: "POST", headers: cab, body: JSON.stringify({ publish_id }) });
    const st = s.data?.status as string | undefined;
    if (st === "FAILED") throw new ErroApi(P, `o TikTok recusou o vídeo (${s.data?.fail_reason ?? "sem motivo"})`);
    if (st === "SEND_TO_USER_INBOX") return { status: "enviado_rascunho", id: publish_id, detalhe: "Abra o app do TikTok: o vídeo está nas notificações/caixa de entrada para você finalizar e publicar.", em: new Date().toISOString() };
    if (st === "PUBLISH_COMPLETE") {
      const id = s.data?.publicaly_available_post_id?.[0] ?? s.data?.publicly_available_post_id?.[0];
      return { status: "publicado", id: String(id ?? publish_id), detalhe: "Se o app ainda não foi auditado pelo TikTok, o vídeo fica privado (só você vê).", em: new Date().toISOString() };
    }
  }
  return { status: "processando", id: publish_id, detalhe: "O TikTok ainda está processando o vídeo.", em: new Date().toISOString() };
}

export async function coletarMetricas() {
  const t = await token();
  const cab = { authorization: `Bearer ${t}`, "content-type": "application/json; charset=UTF-8" };
  const eu = await pedirJson(P, `${API}/v2/user/info/?fields=open_id,display_name,username,follower_count,following_count,likes_count,video_count`, { headers: cab });
  const lista = await pedirJson(P, `${API}/v2/video/list/?fields=id,title,video_description,create_time,share_url,view_count,like_count,comment_count,share_count`, { method: "POST", headers: cab, body: JSON.stringify({ max_count: 20 }) });
  const u = eu.data?.user ?? {};
  const dados = {
    conta: { nome: u.username || u.display_name, seguidores: u.follower_count, seguindo: u.following_count, curtidas: u.likes_count, posts: u.video_count },
    itens: (lista.data?.videos ?? []).map((v: any) => ({
      id: v.id, titulo: (v.title || v.video_description || "").slice(0, 90), tipo: "video", url: v.share_url, em: v.create_time ? new Date(v.create_time * 1000).toISOString() : null,
      visualizacoes: v.view_count ?? null, curtidas: v.like_count ?? null, comentarios: v.comment_count ?? null, compartilhamentos: v.share_count ?? null,
    })),
  };
  guardarMetricas("tiktok", dados);
  return dados;
}
