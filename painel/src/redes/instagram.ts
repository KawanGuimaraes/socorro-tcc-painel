/**
 * Instagram (API do Instagram com login do Instagram, graph.instagram.com).
 *
 * Requisitos: conta profissional (Empresa ou Criador de conteúdo) e um app no developers.facebook.com
 * com o produto "Instagram" → "API setup with Instagram login". Para usar só na sua conta, o app pode
 * ficar em modo de desenvolvimento com a sua conta adicionada como testadora; aí você gera o token
 * no próprio painel da Meta e cola aqui. Não precisa de análise do app (App Review) para isso.
 *
 * Limites da API: imagens precisam estar numa URL pública (a Meta baixa de lá) e só JPEG;
 * vídeos (Reels) podem subir direto do computador pelo upload retomável. 100 posts por 24 h.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";

import { config } from "../config.js";
import { conta, ErroApi, guardarMetricas, pedirJson, salvarConta, type ResultadoPublicacao } from "./comum.js";

const base = () => `https://graph.instagram.com/${config.instagram.versao}`;
const P = "instagram";

function tokenOuErro() {
  const c = conta("instagram");
  if (!c?.token) throw new ErroApi(P, "conta não conectada");
  return c;
}

/** Valida um token colado no painel e guarda a conta. */
export async function conectarComToken(token: string) {
  token = token.trim();
  if (!/^[A-Za-z0-9_\-|.]{20,}$/.test(token)) throw new ErroApi(P, "isso não parece um token do Instagram");
  const eu = await pedirJson(P, `${base()}/me?fields=user_id,username,account_type&access_token=${encodeURIComponent(token)}`);
  let expira: string | null = null;
  // Tokens gerados no painel da Meta já são de longa duração (60 dias); renovar agora confirma isso.
  try {
    const r = await pedirJson(P, `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
    if (r.access_token) token = r.access_token;
    if (r.expires_in) expira = new Date(Date.now() + r.expires_in * 1000).toISOString();
  } catch { /* token curto ou recém-criado (a Meta só renova depois de 24 h): segue com o que temos */ }
  salvarConta("instagram", { conta_id: String(eu.user_id ?? eu.id), conta_nome: eu.username ?? null, token, expira_em: expira, escopos: eu.account_type ?? null });
  return { usuario: eu.username, tipo: eu.account_type };
}

/** Renova o token (vale 60 dias; renovar com mais de 24 h de idade estende por mais 60). */
export async function renovarToken() {
  const c = conta("instagram");
  if (!c?.token) return;
  if (c.expira_em && new Date(c.expira_em).getTime() - Date.now() > 20 * 864e5) return;
  const r = await pedirJson(P, `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(c.token)}`);
  salvarConta("instagram", { token: r.access_token, expira_em: new Date(Date.now() + (r.expires_in ?? 5_184_000) * 1000).toISOString() });
}

const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function esperarContainer(id: string, token: string) {
  for (let i = 0; i < 30; i++) {
    const s = await pedirJson(P, `${base()}/${id}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new ErroApi(P, `a Meta não conseguiu processar a mídia (${s.status ?? s.status_code})`);
    await dorme(10_000);
  }
  throw new ErroApi(P, "a mídia demorou demais para processar; tente de novo mais tarde");
}

/**
 * Publica uma imagem (precisa de URL pública) ou um Reel (URL pública ou arquivo local).
 */
export async function publicar(p: { legenda: string; midiaCaminho: string | null; midiaUrl: string | null }): Promise<ResultadoPublicacao> {
  const c = tokenOuErro();
  const token = c.token!;
  const alvo = p.midiaUrl || p.midiaCaminho || "";
  const ehVideo = /\.(mp4|mov|m4v)(\?|$)/i.test(alvo);
  const ehImagem = /\.(jpe?g)(\?|$)/i.test(alvo);
  const corpo = new URLSearchParams({ caption: p.legenda ?? "", access_token: token });

  if (ehVideo) {
    corpo.set("media_type", "REELS");
    if (p.midiaUrl) corpo.set("video_url", p.midiaUrl);
    else corpo.set("upload_type", "resumable");
  } else if (ehImagem) {
    if (!p.midiaUrl) throw new ErroApi(P, "o Instagram só aceita imagem por URL pública. Preencha \"URL pública da mídia\" ou publique à mão.");
    corpo.set("image_url", p.midiaUrl);
  } else {
    throw new ErroApi(P, "formato não suportado: use JPEG (imagem) ou MP4/MOV (Reel)");
  }

  const container = await pedirJson(P, `${base()}/me/media`, { method: "POST", body: corpo });
  if (ehVideo && !p.midiaUrl) {
    // Upload retomável direto do computador (rupload.facebook.com), sem precisar hospedar o vídeo.
    const tamanho = (await fsp.stat(p.midiaCaminho!)).size;
    await pedirJson(P, container.uri || `https://rupload.facebook.com/ig-api-upload/${config.instagram.versao}/${container.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(tamanho) },
      body: fs.createReadStream(p.midiaCaminho!) as unknown as BodyInit,
      // @ts-expect-error: o fetch do Node exige "duplex" para corpo em stream
      duplex: "half",
      signal: AbortSignal.timeout(30 * 60_000),
    });
  }
  await esperarContainer(container.id, token);
  const pub = await pedirJson(P, `${base()}/me/media_publish`, { method: "POST", body: new URLSearchParams({ creation_id: container.id, access_token: token }) });
  let url: string | undefined;
  try { url = (await pedirJson(P, `${base()}/${pub.id}?fields=permalink&access_token=${encodeURIComponent(token)}`)).permalink; } catch { /* sem link, tudo bem */ }
  return { status: "publicado", id: pub.id, url, em: new Date().toISOString() };
}

/** Seguidores e as últimas 25 publicações com alcance, visualizações, salvamentos e compartilhamentos. */
export async function coletarMetricas() {
  const c = tokenOuErro();
  const t = encodeURIComponent(c.token!);
  const perfil = await pedirJson(P, `${base()}/me?fields=username,followers_count,follows_count,media_count&access_token=${t}`);
  const lista = await pedirJson(P, `${base()}/me/media?fields=id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count&limit=25&access_token=${t}`);
  const itens = [];
  for (const m of lista.data ?? []) {
    const extra: Record<string, number> = {};
    try {
      const ins = await pedirJson(P, `${base()}/${m.id}/insights?metric=views,reach,saved,shares,total_interactions&access_token=${t}`);
      for (const x of ins.data ?? []) extra[x.name] = x.values?.[0]?.value ?? x.total_value?.value ?? 0;
    } catch { /* algumas métricas não existem para alguns tipos de post */ }
    itens.push({
      id: m.id, titulo: (m.caption ?? "").split("\n")[0].slice(0, 90), tipo: m.media_product_type ?? m.media_type, url: m.permalink, em: m.timestamp,
      visualizacoes: extra.views ?? null, alcance: extra.reach ?? null, curtidas: m.like_count ?? null, comentarios: m.comments_count ?? null,
      salvamentos: extra.saved ?? null, compartilhamentos: extra.shares ?? null,
    });
  }
  const dados = { conta: { nome: perfil.username, seguidores: perfil.followers_count, seguindo: perfil.follows_count, posts: perfil.media_count }, itens };
  guardarMetricas("instagram", dados);
  return dados;
}
