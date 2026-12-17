/**
 * YouTube Shorts (YouTube Data API v3).
 *
 * Requisitos: projeto no console.cloud.google.com com a "YouTube Data API v3" ativada, tela de
 * consentimento OAuth (tipo Externo, em modo de teste, com o seu e-mail como usuário de teste) e uma
 * credencial OAuth do tipo "App para computador" (Desktop). O retorno é em 127.0.0.1, que o Google
 * aceita para apps de computador sem cadastrar nada.
 *
 * Importante: pela política do YouTube, vídeos enviados por projetos de API não verificados (criados
 * depois de 28/07/2020) ficam PRIVADOS até o projeto passar na auditoria de conformidade. Até lá, o
 * painel envia e você troca para "Público" no YouTube Studio (um clique).
 * Um Short é só um vídeo vertical de até 3 minutos; o painel põe #Shorts no título se faltar.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { config } from "../config.js";
import { conta, consumirEstadoOAuth, ErroApi, guardarMetricas, novoEstadoOAuth, pedirJson, salvarConta, sha256, type ResultadoPublicacao } from "./comum.js";

const P = "youtube";
export const retornoYouTube = () => `http://127.0.0.1:${config.porta}/oauth/youtube/callback`;
const ESCOPOS = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];

export function urlAutorizacao() {
  if (!config.youtube.clientId || !config.youtube.clientSecret) throw new ErroApi(P, "preencha YOUTUBE_CLIENT_ID e YOUTUBE_CLIENT_SECRET no painel/.env e reinicie");
  const { estado, verificador } = novoEstadoOAuth("youtube");
  const q = new URLSearchParams({
    client_id: config.youtube.clientId, redirect_uri: retornoYouTube(), response_type: "code", scope: ESCOPOS.join(" "),
    access_type: "offline", prompt: "consent", state: estado, code_challenge: sha256(verificador).toString("base64url"), code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function concluirAutorizacao(q: URLSearchParams) {
  if (q.get("error")) throw new ErroApi(P, q.get("error")!);
  const verificador = consumirEstadoOAuth(q.get("state"), "youtube");
  if (!verificador) throw new ErroApi(P, "autorização expirada ou de outra aba; tente conectar de novo");
  const r = await pedirJson(P, "https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.youtube.clientId, client_secret: config.youtube.clientSecret, code: q.get("code") ?? "", grant_type: "authorization_code", redirect_uri: retornoYouTube(), code_verifier: verificador }),
  });
  salvarConta("youtube", { token: r.access_token, refresh_token: r.refresh_token ?? undefined, expira_em: new Date(Date.now() + (r.expires_in ?? 3600) * 1000).toISOString(), escopos: r.scope ?? null });
  try {
    const canal = await pedirJson(P, "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { authorization: `Bearer ${r.access_token}` } });
    const c = canal.items?.[0];
    if (c) salvarConta("youtube", { conta_id: c.id, conta_nome: c.snippet?.customUrl || c.snippet?.title || null });
  } catch { /* só o nome */ }
}

async function token() {
  const c = conta("youtube");
  if (!c?.token) throw new ErroApi(P, "conta não conectada");
  if (c.expira_em && new Date(c.expira_em).getTime() - Date.now() > 120_000) return c.token;
  if (!c.refresh_token) throw new ErroApi(P, "token vencido; conecte de novo");
  const r = await pedirJson(P, "https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.youtube.clientId, client_secret: config.youtube.clientSecret, grant_type: "refresh_token", refresh_token: c.refresh_token }),
  });
  salvarConta("youtube", { token: r.access_token, expira_em: new Date(Date.now() + (r.expires_in ?? 3600) * 1000).toISOString() });
  return r.access_token as string;
}
export const renovarToken = () => token().then(() => undefined);

export async function publicar(p: { titulo: string; legenda: string; midiaCaminho: string | null }): Promise<ResultadoPublicacao> {
  if (!p.midiaCaminho || !/\.(mp4|mov|webm)$/i.test(p.midiaCaminho)) throw new ErroApi(P, "anexe o vídeo vertical (MP4, MOV ou WebM) ao post");
  const t = await token();
  const tamanho = (await fsp.stat(p.midiaCaminho)).size;
  let titulo = (p.titulo || path.basename(p.midiaCaminho)).slice(0, 90);
  if (!/#shorts/i.test(titulo) && !/#shorts/i.test(p.legenda ?? "")) titulo = `${titulo} #Shorts`;
  const meta = {
    snippet: { title: titulo.slice(0, 100), description: (p.legenda ?? "").slice(0, 5000), categoryId: "27" /* Educação */ },
    status: { privacyStatus: config.youtube.privacidade, selfDeclaredMadeForKids: false },
  };
  // Upload retomável: primeiro os metadados, depois o arquivo.
  const ini = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { authorization: `Bearer ${t}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-length": String(tamanho), "x-upload-content-type": "video/*" },
    body: JSON.stringify(meta),
  });
  const local = ini.headers.get("location");
  if (!ini.ok || !local) throw new ErroApi(P, `não consegui iniciar o envio (HTTP ${ini.status}): ${(await ini.text()).slice(0, 300)}`);
  const video = await pedirJson(P, local, {
    method: "PUT", headers: { "content-length": String(tamanho), "content-type": "video/*" },
    body: fs.createReadStream(p.midiaCaminho) as unknown as BodyInit,
    // @ts-expect-error: o fetch do Node exige "duplex" para corpo em stream
    duplex: "half",
    signal: AbortSignal.timeout(60 * 60_000),
  });
  const privado = video.status?.privacyStatus === "private" && config.youtube.privacidade !== "private";
  return {
    status: "publicado", id: video.id, url: `https://www.youtube.com/shorts/${video.id}`, em: new Date().toISOString(),
    detalhe: privado ? "O YouTube deixou o vídeo privado (projeto de API ainda não auditado). Troque para Público no YouTube Studio." : undefined,
  };
}

export async function coletarMetricas() {
  const t = await token();
  const cab = { authorization: `Bearer ${t}` };
  const canal = await pedirJson(P, "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true", { headers: cab });
  const c = canal.items?.[0];
  if (!c) throw new ErroApi(P, "nenhum canal nesta conta Google");
  const uploads = c.contentDetails?.relatedPlaylists?.uploads;
  let itens: unknown[] = [];
  if (uploads) {
    const pl = await pedirJson(P, `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=25&playlistId=${encodeURIComponent(uploads)}`, { headers: cab });
    const ids = (pl.items ?? []).map((i: any) => i.contentDetails?.videoId).filter(Boolean);
    if (ids.length) {
      const vids = await pedirJson(P, `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,status&id=${ids.join(",")}`, { headers: cab });
      itens = (vids.items ?? []).map((v: any) => ({
        id: v.id, titulo: v.snippet?.title, tipo: v.status?.privacyStatus, url: `https://www.youtube.com/shorts/${v.id}`, em: v.snippet?.publishedAt,
        visualizacoes: num(v.statistics?.viewCount), curtidas: num(v.statistics?.likeCount), comentarios: num(v.statistics?.commentCount),
      }));
    }
  }
  const s = c.statistics ?? {};
  const dados = { conta: { nome: c.snippet?.title, seguidores: s.hiddenSubscriberCount ? null : num(s.subscriberCount), visualizacoes: num(s.viewCount), posts: num(s.videoCount) }, itens };
  guardarMetricas("youtube", dados);
  return dados;
}
const num = (v: unknown) => (v == null ? null : Number(v));
