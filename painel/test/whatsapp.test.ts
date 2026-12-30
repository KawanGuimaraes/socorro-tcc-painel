/**
 * Conversas simuladas no WhatsApp: canal falso, relógio controlado, nada sai do computador.
 * Cobre o roteiro, as travas, a pausa, as respostas automáticas, os áudios e o envio do Claude Code.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it, mock } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-whats-"));
process.env.PAINEL_PASTA_DADOS = tmp;
process.env.PASTA_DADOS = path.join(tmp, "bot");
process.env.PAINEL_WHATSAPP = "desligado";
process.env.ESPERA_SEGUNDOS = "0";
process.env.DONO_WHATSAPP = "";

const MEIO_DIA = Date.parse("2026-12-30T15:00:00Z"); // 12:00 em Brasília
mock.timers.enable({ apis: ["Date"], now: MEIO_DIA });

const W = await import("../src/whatsapp.js");
const TV = await import("../src/travas.js");
const N = await import("../src/negocio.js");
const { um, salvarConfig } = await import("../src/db.js");
const regras = await import("../../bot-whatsapp/src/regras.js");
const A = await import("../../bot-whatsapp/src/atendimento.js");
const { carregarLead } = await import("../../bot-whatsapp/src/armazenamento.js");

const enviadas: { para: string; texto: string }[] = [];
let existe = (n: string): string | null => n;
A.usarCanal({ nome: "falso", enviar: async (para, texto) => { enviadas.push({ para, texto }); }, verificar: async (n) => existe(n), estado: () => "conectado" });
assert.ok(await W.carregarBot());
(await import("../../bot-whatsapp/src/eventos.js")).eventos.emit("conexao", "conectado");

let seq = 0;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function chega(telefone: string, texto: string, extra: object = {}) {
  A.receber({ id: `m${++seq}`, telefone, nome: "Cliente", texto, em: new Date(), ...extra });
  await espera(60);
  await A.esperarFila(telefone);
}
const para = (t: string) => enviadas.filter((e) => e.para === t);
const PADRAO = { pausado: false, inicio: "08:00", fim: "22:00", porDia: 300, porContato: 40, primeirasPorDia: 20, intervaloMin: 20, intervaloMax: 45 };

beforeEach(() => {
  mock.timers.setTime(MEIO_DIA);
  enviadas.length = 0;
  existe = (n) => n;
  salvarConfig("travas", PADRAO);
  salvarConfig("travas_uso", { dia: "", claude: 0, primeiras: 0, proximaPrimeiraEm: null });
});
after(() => { mock.timers.reset(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* banco ainda aberto no Windows */ } });

describe("regras", () => {
  it("reconhece resposta automática, pedido para parar e o nono dígito", () => {
    assert.ok(regras.pareceAutomatica("Olá! Agradecemos sua mensagem. Não estamos disponíveis no momento, responderemos assim que possível."));
    assert.ok(!regras.pareceAutomatica("Oi, quero ajuda com meu TCC"));
    assert.ok(regras.pedeParar("Pare de me mandar mensagem"));
    assert.ok(!regras.pedeParar("não quero parar o TCC agora"));
    assert.equal(regras.normalizarNumero("41999998888"), "5541999998888");
    assert.deepEqual([...regras.variantes("5541999998888")].sort(), ["554199998888", "5541999998888"].sort());
  });
});

describe("roteiro dentro das travas", () => {
  it("responde no horário", async () => {
    await chega("5541911110001", "Oi, preciso de ajuda");
    assert.ok(para("5541911110001").length >= 1);
  });

  it("fora do horário guarda a mensagem e responde quando abre", async () => {
    const t = "5541911110002";
    mock.timers.setTime(Date.parse("2026-12-31T02:00:00Z")); // 23:00
    await chega(t, "Oi, preciso de ajuda");
    assert.equal(para(t).length, 0);
    assert.match((await carregarLead(t, null)).adiado!.motivo, /fora do horário/);
    assert.equal((await W.esperandoBot()).length, 1);
    mock.timers.setTime(Date.parse("2026-12-31T11:01:00Z")); // 08:01
    await A.retomarAdiados();
    assert.ok(para(t).length >= 1);
    assert.equal((await W.esperandoBot()).length, 0);
  });

  it("pausa geral segura e retomar solta", async () => {
    const t = "5541911110003";
    TV.salvarTravas({ pausado: true });
    await chega(t, "Oi");
    assert.equal(para(t).length, 0);
    TV.salvarTravas({ pausado: false });
    await A.retomarAdiados();
    assert.ok(para(t).length >= 1);
  });

  it("limite por dia segura o bot", async () => {
    const t = "5541911110004";
    TV.salvarTravas({ porDia: 1 });
    salvarConfig("travas_uso", { dia: "2026-12-30", claude: 1, primeiras: 0, proximaPrimeiraEm: null });
    await chega(t, "Oi");
    assert.equal(para(t).length, 0);
    assert.match((await carregarLead(t, null)).adiado!.motivo, /limite de 1/);
  });

  it("pausar a conversa cala o bot só ali", async () => {
    const t = "5541911110005";
    await chega(t, "Oi");
    await W.definirAtendimento(t, "humano");
    const n = para(t).length;
    await chega(t, "ainda está aí?");
    assert.equal(para(t).length, n);
    await chega("5541911110006", "Oi");
    assert.ok(para("5541911110006").length >= 1);
  });

  it("ignora resposta automática, para quando pedem e guarda o áudio", async () => {
    await chega("5541911110007", "Agradecemos sua mensagem! Não estamos disponíveis no momento, responderemos assim que possível.");
    assert.equal(para("5541911110007").length, 0);

    const t = "5541911110008";
    await chega(t, "Oi");
    await chega(t, "Pare de me mandar mensagem");
    assert.equal((await carregarLead(t, null)).estado, "humano");

    const a = "5541911110009";
    await chega(a, "", { audio: { nome: "audio-x.ogg", mime: "audio/ogg", baixar: async () => Buffer.from("OggS") } });
    const c = (await W.conversaTriagem(a))!;
    assert.equal(c.audios.length, 1);
    assert.ok(fs.existsSync(W.arquivoSeguro(c.audios[0]!.caminho)!));
  });
});

describe("envio pelo painel", () => {
  it("Claude Code: 20 a 45 min entre primeiras mensagens; Kawan sai na hora", async () => {
    await W.enviarMensagem("5541922220001", "Oi!", "claude");
    await assert.rejects(W.enviarMensagem("5541922220002", "Oi!", "claude"), /próxima primeira mensagem/);
    await assert.rejects(W.enviarMensagem("5541922220002", "Oi!", "rascunho"), /próxima primeira mensagem/);
    await W.enviarMensagem("5541922220002", "Oi!", "kawan");
    mock.timers.setTime(Date.now() + 19 * 60_000);
    await assert.rejects(W.enviarMensagem("5541922220003", "Oi!", "claude"), /próxima primeira mensagem/);
    assert.equal(enviadas.length, 2);
  });

  it("depois da pausa, libera", async () => {
    await W.enviarMensagem("5541922220011", "Oi!", "claude");
    mock.timers.setTime(Date.now() + 46 * 60_000);
    await W.enviarMensagem("5541922220012", "Oi!", "claude");
    assert.equal(enviadas.length, 2);
  });

  it("Claude Code não envia fora do horário, em pausa, nem para quem pediu para parar", async () => {
    TV.salvarTravas({ pausado: true });
    await assert.rejects(W.enviarMensagem("5541911110001", "Oi!", "claude"), /pausados/);
    TV.salvarTravas({ pausado: false });
    await assert.rejects(W.enviarMensagem("5541911110008", "Oi!", "claude"), /pediu para não receber/);
    mock.timers.setTime(Date.parse("2026-12-31T02:00:00Z"));
    await assert.rejects(W.enviarMensagem("5541911110001", "Oi!", "claude"), /fora do horário/);
    assert.equal(enviadas.length, 0);
  });

  it("confere o número: usa o que existe, corrige o cadastro e recusa o que não tem WhatsApp", async () => {
    const id = N.criarCliente({ nome: "Duda", telefone: "41933330001" });
    existe = () => "554133330001";
    await W.enviarMensagem("5541933330001", "Oi!");
    assert.equal(enviadas[0]!.para, "554133330001");
    assert.equal(um<{ telefone: string }>("SELECT telefone FROM clientes WHERE id = ?", id)!.telefone, "554133330001");
    existe = () => null;
    await assert.rejects(W.enviarMensagem("5541933330002", "Oi!"), /não tem WhatsApp/);
  });

  it("falha no envio devolve a vaga da primeira mensagem", async () => {
    const canal = A.canalAtual()!;
    A.usarCanal({ ...canal, enviar: async () => { throw new Error("caiu"); } });
    await assert.rejects(W.enviarMensagem("5541922220021", "Oi!", "claude"), /caiu/);
    A.usarCanal(canal);
    await W.enviarMensagem("5541922220021", "Oi!", "claude");
    assert.equal(enviadas.length, 1);
  });
});

describe("tela Conversas", () => {
  const na = async (t: string) => (await W.listarConversas()).find((c) => c.telefone === t);

  it("lista a última mensagem e marca quem espera resposta", async () => {
    const t = "5541944440001";
    await W.definirAtendimento(t, "humano");
    await chega(t, "Oi, tudo bem?");
    let c = await na(t);
    assert.equal(c!.texto, "Oi, tudo bem?");
    assert.ok(c!.sem_resposta && c!.com_voce);
    mock.timers.setTime(MEIO_DIA + 60_000);
    assert.equal(await W.enviarMensagem(t, "Tudo! Me conta do trabalho."), t);
    c = await na(t);
    assert.equal(c!.origem, "kawan");
    assert.equal(c!.sem_resposta, false);
    assert.equal((await W.listarConversas()).filter((x) => x.telefone === t).length, 1);
  });

  it("resposta automática não conta como sem resposta", async () => {
    const t = "5541944440002";
    await chega(t, "Agradecemos sua mensagem! Não estamos disponíveis no momento, responderemos assim que possível.");
    assert.equal((await na(t))!.sem_resposta, false);
  });

  it("abre a conversa em ordem, com o arquivo baixado", async () => {
    const t = "5541944440003";
    await W.definirAtendimento(t, "humano");
    await chega(t, "Segue o capítulo");
    mock.timers.setTime(MEIO_DIA + 60_000);
    await chega(t, "", { arquivo: { nome: "cap 1.docx", mime: "application/octet-stream", baixar: async () => Buffer.from("x") } });
    const { mensagens, cliente } = await W.abrirConversa(t);
    const deles = mensagens.filter((m) => m.origem === "cliente");
    assert.deepEqual(deles.map((m) => m.texto || m.arquivo), ["Segue o capítulo", "cap 1.docx"]);
    assert.ok(fs.existsSync(W.arquivoSeguro(deles[1]!.caminho!)!));
    assert.ok(cliente);
  });

  it("número sem conversa abre vazio", async () => {
    assert.deepEqual((await W.abrirConversa("5541944449999")).mensagens, []);
  });
});
