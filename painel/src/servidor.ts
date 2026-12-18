/**
 * Painel local do Socorro TCC. Só escuta no próprio computador (127.0.0.1).
 *   npm start          → painel + WhatsApp
 *   npm run sem-whatsapp → só o painel (para testar ou quando o bot roda em outra máquina)
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import * as V1 from "./api-v1.js";
import { config, RAIZ_PAINEL } from "./config.js";
import { db, ETAPAS } from "./db.js";
import * as E from "./escrita.js";
import * as IA from "./ia.js";
import * as I from "./integridade.js";
import * as N from "./negocio.js";
import * as agenda from "./redes/agenda.js";
import { contasPublicas, desconectar, ErroApi, PLATAFORMAS, type Plataforma } from "./redes/comum.js";
import * as instagram from "./redes/instagram.js";
import * as tiktok from "./redes/tiktok.js";
import * as youtube from "./redes/youtube.js";
import { assinar } from "./sse.js";
import * as F from "./fontes/index.js";
import * as T from "./trabalho.js";
import * as W from "./whatsapp.js";

const PUBLICO = path.join(RAIZ_PAINEL, "public");
const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4", ".mov": "video/quicktime",
  ".webm": "video/webm", ".m4v": "video/mp4", ".pdf": "application/pdf", ".ico": "image/x-icon",
};

type Ctx = { req: http.IncomingMessage; res: http.ServerResponse; url: URL; params: string[]; corpo: () => Promise<any> };
type Rota = [metodo: string, padrao: RegExp, f: (c: Ctx) => unknown];

const json = (res: http.ServerResponse, status: number, dados: unknown) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(dados));
};

async function lerJson(req: http.IncomingMessage) {
  const partes: Buffer[] = [];
  let n = 0;
  for await (const p of req) {
    n += (p as Buffer).length;
    if (n > 2_000_000) throw new N.ErroValidacao("corpo grande demais");
    partes.push(p as Buffer);
  }
  const t = Buffer.concat(partes).toString("utf8");
  if (!t) return {};
  try { return JSON.parse(t); } catch { throw new N.ErroValidacao("JSON inválido"); }
}

const id = (c: Ctx, i = 0) => Number(c.params[i]);
const plataforma = (s: string): Plataforma => {
  if (!PLATAFORMAS.includes(s as Plataforma)) throw new N.ErroValidacao("rede desconhecida");
  return s as Plataforma;
};

async function enviarArquivo(res: http.ServerResponse, abs: string, baixar = false, req?: http.IncomingMessage) {
  const st = await fsp.stat(abs).catch(() => null);
  if (!st?.isFile()) return json(res, 404, { erro: "arquivo não encontrado" });
  const tipo = TIPOS[path.extname(abs).toLowerCase()] ?? "application/octet-stream";
  const cab: Record<string, string> = { "content-type": tipo, "x-content-type-options": "nosniff", "accept-ranges": "bytes" };
  if (baixar) cab["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`;
  // Range: para o <video> conseguir avançar.
  const range = req?.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const ini = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    const fim = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (ini > fim || ini >= st.size) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return void res.end(); }
    res.writeHead(206, { ...cab, "content-range": `bytes ${ini}-${fim}/${st.size}`, "content-length": String(fim - ini + 1) });
    return void fs.createReadStream(abs, { start: ini, end: fim }).pipe(res);
  }
  res.writeHead(200, { ...cab, "content-length": String(st.size) });
  fs.createReadStream(abs).pipe(res);
}

function paginaRetorno(res: http.ServerResponse, ok: boolean, texto: string) {
  res.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8" });
  const seguro = texto.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  res.end(`<!doctype html><meta charset="utf-8"><title>Socorro TCC · painel</title><body style="font:16px system-ui;max-width:560px;margin:80px auto;padding:0 20px">
<h1 style="font-size:22px">${ok ? "Conta conectada ✅" : "Não deu certo"}</h1><p>${seguro}</p><p><a href="http://localhost:${config.porta}/#/redes">Voltar ao painel</a></p>`);
}

const ROTAS: Rota[] = [
  // ----------------------------------------------------------- geral
  ["GET", /^\/api\/resumo$/, () => ({ ...N.resumo(), whatsapp: W.estadoWhatsapp(), etapas: ETAPAS })],
  ["GET", /^\/api\/etapas$/, () => ETAPAS],
  ["GET", /^\/api\/eventos$/, (c) => { assinar(c.res); return SEM_RESPOSTA; }],
  ["GET", /^\/api\/backup$/, async (c) => {
    const tmp = path.join(os.tmpdir(), `socorro-tcc-backup-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    c.res.on("close", () => void fsp.rm(tmp, { force: true }));
    c.res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="painel-${new Date().toISOString().slice(0, 10)}.db"` });
    fs.createReadStream(tmp).pipe(c.res);
    return SEM_RESPOSTA;
  }],

  // ----------------------------------------------------------- clientes
  ["GET", /^\/api\/clientes$/, (c) => N.listarClientes(c.url.searchParams.get("q") || undefined)],
  ["POST", /^\/api\/clientes$/, async (c) => ({ id: N.criarCliente(await c.corpo()) })],
  ["GET", /^\/api\/clientes\/(\d+)$/, async (c) => {
    const d = N.detalheCliente(id(c));
    if (!d) throw new N.ErroValidacao("cliente não encontrado");
    return { ...d, triagem: d.cliente.telefone ? await W.conversaTriagem(d.cliente.telefone) : null, rascunhos: d.cliente.telefone ? V1.rascunhosDe(d.cliente.telefone) : [] };
  }],
  ["PATCH", /^\/api\/clientes\/(\d+)$/, async (c) => { N.editarCliente(id(c), await c.corpo()); return { ok: true }; }],
  ["DELETE", /^\/api\/clientes\/(\d+)$/, (c) => { N.excluirCliente(id(c)); return { ok: true }; }],

  // ----------------------------------------------------------- pedidos
  ["GET", /^\/api\/pedidos$/, (c) => N.listarPedidos({ etapa: c.url.searchParams.get("etapa") || undefined, q: c.url.searchParams.get("q") || undefined, cliente_id: Number(c.url.searchParams.get("cliente")) || undefined })],
  ["POST", /^\/api\/pedidos$/, async (c) => ({ id: N.criarPedido(await c.corpo()) })],
  ["GET", /^\/api\/pedidos\/(\d+)$/, (c) => N.detalhePedido(id(c)) ?? Promise.reject(new N.ErroValidacao("pedido não encontrado"))],
  ["PATCH", /^\/api\/pedidos\/(\d+)$/, async (c) => { N.editarPedido(id(c), await c.corpo()); return { ok: true }; }],
  ["DELETE", /^\/api\/pedidos\/(\d+)$/, (c) => { N.excluirPedido(id(c)); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/notas$/, async (c) => { N.anotar(id(c), (await c.corpo()).texto); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/pagamentos$/, async (c) => ({ id: N.registrarPagamento(id(c), await c.corpo()) })],
  ["DELETE", /^\/api\/pagamentos\/(\d+)$/, (c) => { N.excluirPagamento(id(c)); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/entregas$/, async (c) => ({ id: N.registrarEntrega(id(c), await c.corpo()) })],
  ["DELETE", /^\/api\/entregas\/(\d+)$/, (c) => { N.excluirEntrega(id(c)); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/revisoes$/, async (c) => ({ id: N.abrirRevisao(id(c), await c.corpo()) })],
  ["PATCH", /^\/api\/revisoes\/(\d+)$/, async (c) => { N.atualizarRevisao(id(c), await c.corpo()); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/reclamacoes$/, async (c) => ({ id: N.abrirReclamacao(id(c), await c.corpo()) })],
  ["PATCH", /^\/api\/reclamacoes\/(\d+)$/, async (c) => { N.atualizarReclamacao(id(c), await c.corpo()); return { ok: true }; }],
  ["GET", /^\/api\/pendencias$/, () => N.listarPendencias()],

  // ----------------------------------------------------------- área de trabalho do pedido
  ["GET", /^\/api\/pedidos\/(\d+)\/trabalho$/, (c) => { T.trazerArquivosDoWhatsapp(id(c)); return T.areaDeTrabalho(id(c)); }],
  ["POST", /^\/api\/pedidos\/(\d+)\/arquivos$/, (c) => T.receberArquivo(id(c), c.url.searchParams.get("pasta") ?? "trabalho", c.url.searchParams.get("nome") ?? "arquivo", c.req)],
  ["GET", /^\/api\/pedidos\/(\d+)\/arquivos\/(\w+)\/(.+)$/, async (c) => { await enviarArquivo(c.res, T.caminhoArquivo(id(c), c.params[1]!, decodeURIComponent(c.params[2]!)), c.url.searchParams.has("baixar"), c.req); return SEM_RESPOSTA; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/abrir-pasta$/, (c) => ({ pasta: T.abrirPasta(id(c)) })],
  ["GET", /^\/api\/modelos$/, (c) => T.buscarModelos(c.url.searchParams.get("q") ?? "").slice(0, 80)],
  ["GET", /^\/api\/revistas$/, (c) => T.buscarRevistas(c.url.searchParams.get("q") ?? "")],
  ["POST", /^\/api\/pedidos\/(\d+)\/modelos$/, async (c) => ({ arquivo: T.usarModelo(id(c), String((await c.corpo()).arquivo ?? "")) })],
  ["POST", /^\/api\/pedidos\/(\d+)\/checklist$/, async (c) => { const b = await c.corpo(); return { id: T.novoItem(id(c), b.grupo, b.texto) }; }],
  ["PATCH", /^\/api\/checklist\/(\d+)$/, async (c) => { T.marcarItem(id(c), await c.corpo()); return { ok: true }; }],
  ["DELETE", /^\/api\/checklist\/(\d+)$/, (c) => { T.apagarItem(id(c)); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/pareceres$/, async (c) => T.registrarParecer(id(c), await c.corpo(), "Kawan")],
  ["DELETE", /^\/api\/pareceres\/(\d+)$/, (c) => { T.apagarParecer(id(c)); return { ok: true }; }],
  // ----------------------------------------------------------- fontes: checagem e pesquisa
  ["GET", /^\/api\/pedidos\/(\d+)\/fontes$/, (c) => F.areaFontes(id(c))],
  ["POST", /^\/api\/pedidos\/(\d+)\/fontes\/checar$/, async (c) => F.checarReferencias(id(c), await c.corpo(), "Kawan")],
  ["GET", /^\/api\/fontes\/pesquisar$/, (c) => F.pesquisarFontes(c.url.searchParams.get("q") ?? "", F.lerFiltros(c.url.searchParams))],
  ["POST", /^\/api\/pedidos\/(\d+)\/fontes\/sugeridas$/, async (c) => F.sugerirFonte(id(c), await c.corpo(), "Kawan")],
  ["PATCH", /^\/api\/fontes\/sugeridas\/(\d+)$/, async (c) => { F.anotarSugerida(id(c), (await c.corpo()).nota); return { ok: true }; }],
  ["DELETE", /^\/api\/fontes\/sugeridas\/(\d+)$/, (c) => { F.removerSugerida(id(c)); return { ok: true }; }],
  ["POST", /^\/api\/pedidos\/(\d+)\/fontes\/documento$/, (c) => F.gerarDocumentoSugeridas(id(c))],
  ["GET", /^\/parecer\/(\d+)$/, (c) => {
    c.res.writeHead(200, { "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" });
    c.res.end(T.parecerHtml(id(c)));
    return SEM_RESPOSTA;
  }],
  // ----------------------------------------------------------- IA e edital
  ["GET", /^\/api\/pedidos\/(\d+)\/ia$/, (c) => I.areaIa(id(c))],
  ["PUT", /^\/api\/pedidos\/(\d+)\/ia\/regras$/, async (c) => I.salvarRegras(id(c), await c.corpo(), "Kawan")],
  ["GET", /^\/api\/pedidos\/(\d+)\/ia\/conferir$/, (c) => {
    const uso = c.url.searchParams.get("uso") ?? "";
    if (!(uso in I.USOS)) throw new N.ErroValidacao("uso inválido");
    return I.conferirUso(id(c), uso as I.Uso);
  }],
  ["POST", /^\/api\/pedidos\/(\d+)\/ia\/uso$/, async (c) => I.registrarUso(id(c), await c.corpo(), "Kawan")],
  ["DELETE", /^\/api\/ia\/uso\/(\d+)$/, (c) => { I.apagarUso(id(c)); return { ok: true }; }],
  ["GET", /^\/api\/pedidos\/(\d+)\/ia\/declaracao$/, (c) => I.textoDeclaracao(id(c))],
  ["POST", /^\/api\/pedidos\/(\d+)\/ia\/declaracao$/, (c) => I.gerarDeclaracao(id(c))],
  ["POST", /^\/api\/pedidos\/(\d+)\/ia\/alerta$/, async (c) => I.iniciarAlerta(id(c), await c.corpo(), "Kawan")],
  ["GET", /^\/api\/ia\/alerta\/(\d+)$/, (c) => I.verAlerta(id(c))],
  ["GET", /^\/api\/ia\/detector$/, () => I.estadoDetector()],
  ["PUT", /^\/api\/ia\/detector$/, async (c) => { I.salvarConfigDetector(await c.corpo()); return { ok: true }; }],
  ["POST", /^\/api\/ia\/detector\/parar$/, () => { I.pararDetector(); return { ok: true }; }],
  // ----------------------------------------------------------- auxiliar de escrita
  ["GET", /^\/api\/escrita$/, () => E.estado()],
  ["POST", /^\/api\/escrita\/checar$/, async (c) => ({ sugestoes: E.checarLocal((await c.corpo()).texto) })],
  ["POST", /^\/api\/escrita\/revisar$/, async (c) => {
    try { return await E.revisarComIa(await c.corpo()); }
    catch (e) { if (e instanceof IA.ErroIa) throw new N.ErroValidacao(e.message); throw e; }
  }],
  ["POST", /^\/api\/escrita\/salvar$/, async (c) => E.salvarNoPedido(await c.corpo())],
  ["GET", /^\/api\/financeiro$/, (c) => N.financeiro(c.url.searchParams.get("mes") || undefined)],

  // ----------------------------------------------------------- WhatsApp
  ["GET", /^\/api\/whatsapp$/, () => ({ ...W.estadoWhatsapp(), conversas: W.ultimasConversas() })],
  ["POST", /^\/api\/whatsapp\/novo-qr$/, async () => { await W.novoQr(); return { ok: true }; }],
  ["POST", /^\/api\/whatsapp\/enviar$/, async (c) => {
    const { telefone, texto } = await c.corpo();
    if (!String(texto ?? "").trim()) throw new N.ErroValidacao("escreva a mensagem");
    await W.enviarMensagem(String(telefone), String(texto).slice(0, 4000));
    return { ok: true };
  }],
  ["POST", /^\/api\/whatsapp\/atendimento$/, async (c) => {
    const { telefone, quem } = await c.corpo();
    if (quem !== "humano" && quem !== "triagem") throw new N.ErroValidacao("quem deve ser humano ou triagem");
    await W.definirAtendimento(String(telefone), quem);
    return { ok: true };
  }],
  ["GET", /^\/api\/arquivo-cliente$/, async (c) => {
    const abs = W.arquivoSeguro(c.url.searchParams.get("caminho") ?? "");
    if (!abs) throw new N.ErroValidacao("caminho inválido");
    await enviarArquivo(c.res, abs, true);
    return SEM_RESPOSTA;
  }],

  // ----------------------------------------------------------- Conexões: IA, modo do atendente, API do Claude Code
  ["PUT", /^\/api\/conexoes\/fontes$/, async (c) => { F.salvarConfigFontes(await c.corpo()); return { ok: true }; }],
  ["GET", /^\/api\/conexoes$/, () => ({ fontes: F.resumoConfigFontes(), detector: I.estadoDetector(), ia: IA.resumoIa(), chaves: V1.listarChaves(), arquivoChave: path.relative(path.resolve(RAIZ_PAINEL, ".."), V1.ARQUIVO_CHAVE) })],
  ["PUT", /^\/api\/conexoes\/ia\/(\w+)$/, async (c) => { IA.salvarProvedor(c.params[0]!, await c.corpo()); return { ok: true }; }],
  ["DELETE", /^\/api\/conexoes\/ia\/(\w+)$/, async (c) => { IA.removerProvedor(c.params[0]!); await W.aplicarMotor(); return { ok: true }; }],
  ["POST", /^\/api\/conexoes\/ia\/(\w+)\/testar$/, (c) => IA.testarIa(c.params[0]!)],
  ["POST", /^\/api\/conexoes\/ia\/(\w+)\/ativar$/, async (c) => { IA.ativarProvedor(c.params[0]!); await W.aplicarMotor(); return { ok: true }; }],
  ["PUT", /^\/api\/conexoes\/atendente$/, async (c) => { IA.salvarAtendente((await c.corpo()).modo); await W.aplicarMotor(); return { ok: true }; }],
  ["POST", /^\/api\/conexoes\/chaves$/, async (c) => V1.novaChave(String((await c.corpo()).nome ?? "Claude Code"))],
  ["DELETE", /^\/api\/conexoes\/chaves\/(\d+)$/, (c) => { V1.revogarChave(id(c)); return { ok: true }; }],
  ["GET", /^\/api\/rascunhos$/, () => V1.rascunhosPendentes()],
  ["POST", /^\/api\/rascunhos\/(\d+)\/enviar$/, async (c) => { await V1.enviarRascunho(id(c), (await c.corpo()).texto as string | undefined); return { ok: true }; }],
  ["DELETE", /^\/api\/rascunhos\/(\d+)$/, (c) => { V1.descartarRascunho(id(c)); return { ok: true }; }],

  // ----------------------------------------------------------- redes sociais
  ["GET", /^\/api\/redes$/, () => ({
    contas: contasPublicas(),
    configurado: { instagram: true, tiktok: Boolean(config.tiktok.clientKey && config.tiktok.clientSecret), youtube: Boolean(config.youtube.clientId && config.youtube.clientSecret) },
    retornos: { tiktok: tiktok.retornoTikTok(), youtube: youtube.retornoYouTube() },
    tiktokModo: config.tiktok.modo, youtubePrivacidade: config.youtube.privacidade, urlPublicaMidia: Boolean(config.urlPublicaMidia),
  })],
  ["POST", /^\/api\/redes\/instagram\/token$/, async (c) => instagram.conectarComToken(String((await c.corpo()).token ?? ""))],
  ["DELETE", /^\/api\/redes\/(\w+)$/, (c) => { desconectar(plataforma(c.params[0]!)); return { ok: true }; }],
  ["GET", /^\/api\/metricas$/, () => agenda.ultimasMetricas()],
  ["POST", /^\/api\/metricas\/atualizar$/, async (c) => agenda.atualizarMetricas((await c.corpo()).plataforma ? plataforma((await c.corpo()).plataforma) : undefined)],
  ["GET", /^\/api\/posts$/, () => agenda.listarPosts()],
  ["POST", /^\/api\/posts$/, async (c) => ({ id: agenda.criarPost(await c.corpo()) })],
  ["PATCH", /^\/api\/posts\/(\d+)$/, async (c) => { agenda.editarPost(id(c), await c.corpo()); return { ok: true }; }],
  ["DELETE", /^\/api\/posts\/(\d+)$/, (c) => { agenda.excluirPost(id(c)); return { ok: true }; }],
  ["POST", /^\/api\/posts\/(\d+)\/publicar$/, (c) => agenda.publicarPost(id(c))],
  ["POST", /^\/api\/posts\/(\d+)\/manual$/, async (c) => { const b = await c.corpo(); agenda.marcarManual(id(c), plataforma(b.plataforma), b.url); return { ok: true }; }],
  ["POST", /^\/api\/midia$/, (c) => agenda.receberMidia(c.req, c.url.searchParams.get("nome") ?? "")],
  ["GET", /^\/midia\/([^/]+)$/, async (c) => {
    const abs = agenda.caminhoMidia(decodeURIComponent(c.params[0]!));
    if (!abs) throw new N.ErroValidacao("mídia não encontrada");
    await enviarArquivo(c.res, abs, c.url.searchParams.has("baixar"), c.req);
    return SEM_RESPOSTA;
  }],

  // ----------------------------------------------------------- OAuth (abre no navegador e volta para cá)
  ["GET", /^\/oauth\/tiktok\/iniciar$/, (c) => { c.res.writeHead(302, { location: tiktok.urlAutorizacao() }).end(); return SEM_RESPOSTA; }],
  ["GET", /^\/oauth\/tiktok\/callback\/?$/, async (c) => {
    try { await tiktok.concluirAutorizacao(c.url.searchParams); paginaRetorno(c.res, true, "O TikTok está conectado ao painel."); }
    catch (e) { paginaRetorno(c.res, false, e instanceof Error ? e.message : String(e)); }
    return SEM_RESPOSTA;
  }],
  ["GET", /^\/oauth\/youtube\/iniciar$/, (c) => { c.res.writeHead(302, { location: youtube.urlAutorizacao() }).end(); return SEM_RESPOSTA; }],
  ["GET", /^\/oauth\/youtube\/callback\/?$/, async (c) => {
    try { await youtube.concluirAutorizacao(c.url.searchParams); paginaRetorno(c.res, true, "O YouTube está conectado ao painel."); }
    catch (e) { paginaRetorno(c.res, false, e instanceof Error ? e.message : String(e)); }
    return SEM_RESPOSTA;
  }],
];
const SEM_RESPOSTA = Symbol("sem-resposta");

const HOSTS_OK = new Set([`localhost:${config.porta}`, `127.0.0.1:${config.porta}`, `[::1]:${config.porta}`]);

export const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${config.porta}`);
  try {
    // Proteções de painel local: só aceita o próprio endereço (barra "DNS rebinding") e, nas mudanças,
    // exige um cabeçalho que outro site não consegue mandar sem permissão (barra CSRF).
    if (!HOSTS_OK.has(req.headers.host ?? "")) return json(res, 403, { erro: "host não permitido" });
    const metodo = req.method ?? "GET";

    // API do Claude Code: só com a chave (Bearer). Navegador nenhum manda esse cabeçalho sozinho.
    if (url.pathname.startsWith("/api/v1")) {
      const quem = V1.autenticar(req.headers.authorization);
      if (!quem) return json(res, 401, { ok: false, erro: "nao_autorizado", mensagem: "Mande Authorization: Bearer stcc_… (crie a chave no painel em Conexões)." });
      for (const [m, padrao, f] of V1.ROTAS_V1) {
        const achou = m === metodo && url.pathname.match(padrao);
        if (!achou) continue;
        let cache: Promise<any> | null = null;
        return json(res, 200, await f({ params: achou.slice(1), q: url.searchParams, corpo: () => (cache ??= lerJson(req)), quem }));
      }
      return json(res, 404, { ok: false, erro: "rota_nao_encontrada", mensagem: "Veja GET /api/v1" });
    }

    if (metodo !== "GET" && metodo !== "HEAD" && req.headers["x-painel"] !== "1") return json(res, 403, { erro: "requisição bloqueada" });

    for (const [m, padrao, f] of ROTAS) {
      if (m !== metodo) continue;
      const achou = url.pathname.match(padrao);
      if (!achou) continue;
      let cache: Promise<any> | null = null;
      const r = await f({ req, res, url, params: achou.slice(1), corpo: () => (cache ??= lerJson(req)) });
      if (r !== SEM_RESPOSTA) json(res, 200, r ?? { ok: true });
      return;
    }
    if (url.pathname.startsWith("/api/")) return json(res, 404, { erro: "rota não encontrada" });
    if (metodo !== "GET") return json(res, 405, { erro: "método não permitido" });

    // Arquivos do painel (index.html para qualquer outra rota).
    const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const abs = path.resolve(PUBLICO, rel);
    if (!abs.startsWith(PUBLICO + path.sep)) return json(res, 403, { erro: "caminho inválido" });
    const existe = await fsp.stat(abs).then((s) => s.isFile()).catch(() => false);
    const final = existe ? abs : path.join(PUBLICO, "index.html");
    res.writeHead(200, {
      "content-type": TIPOS[path.extname(final)] ?? "application/octet-stream", "cache-control": "no-cache",
      "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    fs.createReadStream(final).pipe(res);
  } catch (e) {
    const status = e instanceof N.ErroValidacao ? 400 : e instanceof ErroApi || e instanceof F.ErroBase ? 502 : 500;
    if (status === 500) console.error("[painel]", e);
    const msg = e instanceof Error ? e.message : String(e);
    if (!res.headersSent) json(res, status, url.pathname.startsWith("/api/v1") ? { ok: false, erro: status === 400 ? "invalido" : "erro", mensagem: msg } : { erro: msg });
    else res.end();
  }
});

// Só sobe o servidor quando este arquivo é o ponto de partida (os testes importam sem subir).
if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(RAIZ_PAINEL, "src", "servidor.ts").toLowerCase()) {
  servidor.listen(config.porta, "127.0.0.1", () => {
    console.log(`\n  Socorro TCC · painel em http://localhost:${config.porta}\n`);
    const modo = IA.lerAtendente().modo;
    console.log(`  Triagem do WhatsApp: ${modo === "ia" ? `IA (${IA.iaAtiva()?.nome ?? "?"})` : modo === "roteiro" ? "roteiro sem IA" : "desligada (você responde)"}. Troque em Conexões.`);
    if (!config.dono) console.warn("  [aviso] DONO_WHATSAPP vazio: resumos e lembretes não chegam no seu WhatsApp (ficam no painel).");
  });
  servidor.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") console.error(`A porta ${config.porta} já está em uso. O painel já está aberto em outra janela? Ou mude PAINEL_PORTA no painel/.env.`);
    else console.error(e);
    process.exit(1);
  });
  agenda.iniciarAgenda();
  void W.iniciarWhatsapp();
}
