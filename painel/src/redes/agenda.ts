/**
 * Agenda de posts: cria, agenda e publica nas redes conectadas. O que não dá para publicar pela API
 * (rede não conectada, imagem sem URL pública, erro) vira um lembrete para você publicar à mão,
 * com a legenda pronta para copiar e o arquivo para baixar.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type http from "node:http";

import { config, PASTA_DADOS } from "../config.js";
import { agora, atualizar, inserir, rodar, todos, um } from "../db.js";
import { ErroValidacao } from "../negocio.js";
import { avisar } from "../sse.js";
import { avisarDono } from "../whatsapp.js";
import { conta, ErroApi, PLATAFORMAS, type Plataforma, type ResultadoPublicacao } from "./comum.js";
import * as instagram from "./instagram.js";
import * as tiktok from "./tiktok.js";
import * as youtube from "./youtube.js";

export const PASTA_MIDIA = path.join(PASTA_DADOS, "midia");
fs.mkdirSync(PASTA_MIDIA, { recursive: true });

type Post = {
  id: number; titulo: string; legenda: string | null; plataformas: string; midia_caminho: string | null; midia_url: string | null;
  agendado_para: string | null; status: string; resultados_json: string; metricas_manuais_json: string; lembrete_enviado: number;
};

const lerPlataformas = (v: unknown): Plataforma[] => {
  const lista = Array.isArray(v) ? v : String(v ?? "").split(",");
  const ok = lista.map((x) => String(x).trim()).filter((x): x is Plataforma => PLATAFORMAS.includes(x as Plataforma));
  if (!ok.length) throw new ErroValidacao("escolha ao menos uma rede");
  return [...new Set(ok)];
};

/** Arquivo de mídia enviado pelo navegador (corpo bruto da requisição, sem multipart). */
export async function receberMidia(req: http.IncomingMessage, nomeOriginal: string) {
  const ext = (path.extname(nomeOriginal).toLowerCase().match(/^\.(mp4|mov|m4v|webm|jpe?g|png|webp)$/) ?? [""])[0];
  if (!ext) throw new ErroValidacao("formato não aceito: envie MP4, MOV, WebM, JPEG, PNG ou WebP");
  const base = path.basename(nomeOriginal, path.extname(nomeOriginal)).normalize("NFD").replace(/[^\w-]+/g, "-").replace(/-+/g, "-").slice(0, 60) || "midia";
  const nome = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}-${base}${ext}`;
  const destino = path.join(PASTA_MIDIA, nome);
  const LIMITE = 1024 * 1024 * 1024; // 1 GB
  let tamanho = 0;
  const saida = fs.createWriteStream(destino);
  try {
    for await (const pedaco of req) {
      tamanho += (pedaco as Buffer).length;
      if (tamanho > LIMITE) throw new ErroValidacao("arquivo maior que 1 GB");
      if (!saida.write(pedaco)) await new Promise<void>((r) => saida.once("drain", () => r()));
    }
    await new Promise<void>((r, j) => saida.end((e?: Error | null) => (e ? j(e) : r())));
  } catch (e) {
    saida.destroy();
    await fsp.rm(destino, { force: true });
    throw e;
  }
  return { arquivo: nome, tamanho };
}

export function caminhoMidia(nome: string) {
  const abs = path.resolve(PASTA_MIDIA, path.basename(nome));
  return fs.existsSync(abs) ? abs : null;
}

function campos(d: Record<string, unknown>) {
  const out: Record<string, string | number | null> = {};
  if (d.titulo !== undefined) {
    const t = String(d.titulo ?? "").trim().slice(0, 200);
    if (!t) throw new ErroValidacao("dê um título ao post (só você vê; no YouTube vira o título do vídeo)");
    out.titulo = t;
  }
  if (d.legenda !== undefined) out.legenda = String(d.legenda ?? "").slice(0, 5000);
  if (d.plataformas !== undefined) out.plataformas = JSON.stringify(lerPlataformas(d.plataformas));
  if (d.midia !== undefined) out.midia_caminho = d.midia ? path.basename(String(d.midia)) : null;
  if (d.midia_url !== undefined) {
    const u = String(d.midia_url ?? "").trim();
    if (u && !/^https:\/\/\S+$/.test(u)) throw new ErroValidacao("a URL pública da mídia precisa começar com https://");
    out.midia_url = u || null;
  }
  if (d.agendado_para !== undefined) {
    const v = d.agendado_para ? new Date(String(d.agendado_para)) : null;
    if (v && Number.isNaN(v.getTime())) throw new ErroValidacao("data do agendamento inválida");
    out.agendado_para = v ? v.toISOString() : null;
  }
  if (d.metricas_manuais !== undefined) out.metricas_manuais_json = JSON.stringify(d.metricas_manuais ?? {});
  return out;
}

export function criarPost(d: Record<string, unknown>) {
  const c = campos({ titulo: "", plataformas: [], ...d });
  const status = c.agendado_para ? "agendado" : "rascunho";
  return inserir("posts", { ...c, status, criado_em: agora(), atualizado_em: agora() });
}

export function editarPost(id: number, d: Record<string, unknown>) {
  const p = um<Post>("SELECT * FROM posts WHERE id = ?", id);
  if (!p) throw new ErroValidacao("post não encontrado");
  const c = campos(d);
  if (["rascunho", "agendado"].includes(p.status) && c.agendado_para !== undefined) c.status = c.agendado_para ? "agendado" : "rascunho";
  atualizar("posts", id, { ...c, atualizado_em: agora() });
}

export function excluirPost(id: number) {
  rodar("DELETE FROM posts WHERE id = ?", id);
}

export function listarPosts() {
  return todos<Post>("SELECT * FROM posts ORDER BY COALESCE(agendado_para, criado_em) DESC LIMIT 300").map(formatar);
}

function formatar(p: Post) {
  return { ...p, plataformas: JSON.parse(p.plataformas) as Plataforma[], resultados: JSON.parse(p.resultados_json || "{}") as Record<string, ResultadoPublicacao>, metricas_manuais: JSON.parse(p.metricas_manuais_json || "{}") };
}

/** Marca à mão que você publicou numa rede (com o link, se quiser). */
export function marcarManual(id: number, plataforma: Plataforma, url?: string) {
  const p = um<Post>("SELECT * FROM posts WHERE id = ?", id);
  if (!p) throw new ErroValidacao("post não encontrado");
  const r = JSON.parse(p.resultados_json || "{}") as Record<string, ResultadoPublicacao>;
  r[plataforma] = { status: "publicado", url: url && /^https?:\/\//.test(url) ? url : undefined, detalhe: "Publicado à mão.", em: agora() };
  salvarResultados(p, r);
}

function statusGeral(plataformas: Plataforma[], r: Record<string, ResultadoPublicacao>) {
  const s = plataformas.map((x) => r[x]?.status);
  if (s.every((x) => x === "publicado" || x === "enviado_rascunho")) return "publicado";
  if (s.some((x) => x === "manual" || x === "erro")) return s.some((x) => x === "publicado" || x === "enviado_rascunho") ? "parcial" : "pendente_manual";
  if (s.some((x) => x === "processando")) return "processando";
  return "agendado";
}

function salvarResultados(p: Post, r: Record<string, ResultadoPublicacao>) {
  const plataformas = JSON.parse(p.plataformas) as Plataforma[];
  atualizar("posts", p.id, { resultados_json: JSON.stringify(r), status: statusGeral(plataformas, r), atualizado_em: agora() });
  avisar("post", { id: p.id });
}

const emAndamento = new Set<number>();

/** Publica agora em todas as redes do post que ainda não foram publicadas. */
export async function publicarPost(id: number) {
  if (emAndamento.has(id)) throw new ErroValidacao("esse post já está sendo publicado");
  emAndamento.add(id);
  try {
    const p = um<Post>("SELECT * FROM posts WHERE id = ?", id);
    if (!p) throw new ErroValidacao("post não encontrado");
    atualizar("posts", id, { status: "publicando", atualizado_em: agora() });
    avisar("post", { id });
    const r = JSON.parse(p.resultados_json || "{}") as Record<string, ResultadoPublicacao>;
    const midiaCaminho = p.midia_caminho ? caminhoMidia(p.midia_caminho) : null;
    const midiaUrl = p.midia_url || (config.urlPublicaMidia && p.midia_caminho ? `${config.urlPublicaMidia}/${encodeURIComponent(p.midia_caminho)}` : null);
    for (const plat of JSON.parse(p.plataformas) as Plataforma[]) {
      if (r[plat]?.status === "publicado" || r[plat]?.status === "enviado_rascunho") continue;
      if (!conta(plat)?.token) {
        r[plat] = { status: "manual", detalhe: "Rede não conectada no painel: publique à mão e marque como feito.", em: agora() };
        continue;
      }
      try {
        if (plat === "instagram") r[plat] = await instagram.publicar({ legenda: p.legenda ?? "", midiaCaminho, midiaUrl });
        if (plat === "tiktok") r[plat] = await tiktok.publicar({ legenda: p.legenda ?? "", midiaCaminho });
        if (plat === "youtube") r[plat] = await youtube.publicar({ titulo: p.titulo, legenda: p.legenda ?? "", midiaCaminho });
      } catch (e) {
        r[plat] = { status: "erro", erro: e instanceof ErroApi || e instanceof Error ? e.message : String(e), detalhe: "Não foi pela API: publique à mão ou corrija e tente de novo.", em: agora() };
      }
      salvarResultados({ ...p, resultados_json: JSON.stringify(r) }, r);
    }
    salvarResultados(p, r);
    const novo = um<Post>("SELECT * FROM posts WHERE id = ?", id)!;
    if (["pendente_manual", "parcial"].includes(novo.status) && !novo.lembrete_enviado && config.lembreteWhatsapp) {
      const faltam = Object.entries(r).filter(([, v]) => v.status === "manual" || v.status === "erro").map(([k]) => k);
      const ok = await avisarDono(`📅 Hora de publicar "${p.titulo}" em: ${faltam.join(", ")}.\nA legenda e o arquivo estão no painel (Agenda).`);
      if (ok) atualizar("posts", id, { lembrete_enviado: 1 });
    }
    return formatar(novo);
  } finally {
    emAndamento.delete(id);
  }
}

let rodando = false;
/** Confere a agenda a cada 30 s e renova tokens uma vez por hora. */
export function iniciarAgenda() {
  let ultimaRenovacao = 0;
  const passo = async () => {
    if (rodando) return;
    rodando = true;
    try {
      for (const p of todos<{ id: number }>("SELECT id FROM posts WHERE status = 'agendado' AND agendado_para <= ? ORDER BY agendado_para LIMIT 5", agora())) {
        await publicarPost(p.id).catch((e) => console.error(`[agenda] post ${p.id}:`, e instanceof Error ? e.message : e));
      }
      if (Date.now() - ultimaRenovacao > 3600_000) {
        ultimaRenovacao = Date.now();
        for (const [nome, f] of [["instagram", instagram.renovarToken], ["tiktok", tiktok.renovarToken], ["youtube", youtube.renovarToken]] as const) {
          if (conta(nome)?.token) await f().catch((e) => console.error(`[agenda] renovar ${nome}:`, e instanceof Error ? e.message : e));
        }
      }
    } finally {
      rodando = false;
    }
  };
  setInterval(() => void passo(), 30_000);
  setTimeout(() => void passo(), 3_000);
}

export async function atualizarMetricas(plataforma?: Plataforma) {
  const alvo = plataforma ? [plataforma] : PLATAFORMAS.filter((p) => conta(p)?.token);
  const resultado: Record<string, unknown> = {};
  for (const p of alvo) {
    try {
      resultado[p] = p === "instagram" ? await instagram.coletarMetricas() : p === "tiktok" ? await tiktok.coletarMetricas() : await youtube.coletarMetricas();
    } catch (e) {
      resultado[p] = { erro: e instanceof Error ? e.message : String(e) };
    }
  }
  return resultado;
}

export function ultimasMetricas() {
  const out: Record<string, unknown> = {};
  for (const p of PLATAFORMAS) {
    const l = um<{ dados_json: string; coletado_em: string }>("SELECT dados_json, coletado_em FROM metricas WHERE plataforma = ? ORDER BY coletado_em DESC LIMIT 1", p);
    const historico = todos<{ dados_json: string; coletado_em: string }>("SELECT dados_json, coletado_em FROM metricas WHERE plataforma = ? ORDER BY coletado_em DESC LIMIT 30", p)
      .map((h) => ({ em: h.coletado_em, seguidores: (JSON.parse(h.dados_json).conta ?? {}).seguidores ?? null })).reverse();
    out[p] = l ? { ...JSON.parse(l.dados_json), coletado_em: l.coletado_em, historico } : null;
  }
  return out;
}
