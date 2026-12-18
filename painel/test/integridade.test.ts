/**
 * IA e edital: regras do edital, registro do uso de IA, declaração e alerta do detector.
 * Sem internet e sem Python: a IA e o detector são trocados por versões falsas.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-integridade-"));
process.env.PAINEL_PASTA_DADOS = tmp;
process.env.PASTA_DADOS = path.join(tmp, "bot");
process.env.PAINEL_WHATSAPP = "desligado";

// Detector falso: responde "pronto" e dá nota pelo começo do trecho (IA… = 0,80; Talvez… = 0,90; resto = 1,02).
const falso = path.join(tmp, "detector-falso.mjs");
fs.writeFileSync(falso, `
import readline from "node:readline";
console.log(JSON.stringify({ pronto: true, modelo: "falso", dispositivo: "cpu" }));
readline.createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  console.log(JSON.stringify({ id: m.id, pontuacoes: m.blocos.map((b) => b.startsWith("IA") ? 0.8 : b.startsWith("Talvez") ? 0.9 : 1.02) }));
});`);
process.env.PAINEL_DETECTOR_CMD = JSON.stringify([process.execPath, falso]);

const I = await import("../src/integridade.js");
const E = await import("../src/escrita.js");
const N = await import("../src/negocio.js");
const D = await import("../src/fontes/docx.js");
const T = await import("../src/trabalho.js");

const frase = (inicio: string, n: number) => `${inicio} ${Array.from({ length: n - 1 }, (_, i) => `palavra${i}`).join(" ")}.`;
const iaFalsa = async () => JSON.stringify({ correcoes: [{ original: "houveram", sugestao: "houve", motivo: "haver impessoal", tipo: "concordância" }] });

describe("IA e edital", () => {
  after(() => I.pararDetector());
  it("salva regras e confere cada uso", () => {
    const id = N.criarPedido({ cliente: { nome: "Ana", instituicao: "UFPR" }, titulo: "TCC Letras" });
    assert.equal(I.conferirUso(id, "reescrita").situacao, "sem_regras");
    const r = I.salvarRegras(id, { documento: "Regulamento 2026", usos: { forma: "permitido", reescrita: "vedado", inventado: "permitido" }, declaracao: "obrigatoria", ondeDeclarar: "na Metodologia" }, "Kawan");
    assert.equal(r.usos.forma, "permitido");
    assert.equal(r.usos.clareza, "nao_diz");
    assert.equal((r.usos as Record<string, string>).inventado, undefined);
    assert.equal(I.conferirUso(id, "reescrita").situacao, "vedado");
    assert.match(I.conferirUso(id, "reescrita").mensagem, /Regulamento 2026/);
    assert.throws(() => I.salvarRegras(id, { link: "javascript:alert(1)" }, "Kawan"), N.ErroValidacao);
  });

  it("recusa uso vedado, a não ser que venha ignorarRegra (e marca fora da regra)", () => {
    const id = N.criarPedido({ cliente: { nome: "Bia" } });
    I.salvarRegras(id, { usos: { referencial: "vedado", traducao: "permitido" } }, "Kawan");
    assert.throws(() => I.registrarUso(id, { uso: "referencial", ferramenta: "ChatGPT" }, "Kawan"), /veda/);
    assert.throws(() => I.registrarUso(id, { uso: "nada", ferramenta: "ChatGPT" }, "Kawan"), N.ErroValidacao);
    assert.throws(() => I.registrarUso(id, { uso: "traducao" }, "Kawan"), N.ErroValidacao);
    assert.equal(I.registrarUso(id, { uso: "traducao", ferramenta: "Claude" }, "Kawan").foraDaRegra, false);
    assert.equal(I.registrarUso(id, { uso: "referencial", ferramenta: "ChatGPT", ignorarRegra: true }, "Kawan").foraDaRegra, true);
    const reg = I.registroDe(id);
    assert.equal(reg.length, 2);
    assert.equal(reg.filter((x) => x.fora_da_regra).length, 1);
  });

  it("auxiliar de escrita com pedido registra o uso e barra modo vedado antes de chamar a IA", async () => {
    const id = N.criarPedido({ cliente: { nome: "Caio" } });
    I.salvarRegras(id, { usos: { forma: "permitido", reescrita: "vedado" } }, "Kawan");
    await E.revisarComIa({ texto: "Ontem houveram falhas.", modo: "forma", pedido: id }, iaFalsa);
    const reg = I.registroDe(id);
    assert.equal(reg.length, 1);
    assert.equal(reg[0]!.uso, "forma");
    assert.equal(reg[0]!.origem, "auxiliar de escrita");
    let chamou = false;
    await assert.rejects(E.revisarComIa({ texto: "Um texto qualquer.", modo: "reescrita", pedido: id }, async () => { chamou = true; return "{}"; }), /veda/);
    assert.equal(chamou, false);
    assert.equal(I.registroDe(id).length, 1);
    // sem pedido, nada é registrado
    await E.revisarComIa({ texto: "Ontem houveram falhas.", modo: "forma" }, iaFalsa);
    assert.equal(I.registroDe(id).length, 1);
  });

  it("monta a declaração a partir do registro e grava em entregas sem sobrescrever", () => {
    const id = N.criarPedido({ cliente: { nome: "Duda Lima" }, titulo: "Evasão escolar" });
    assert.throws(() => I.textoDeclaracao(id), /nenhum uso/);
    I.salvarRegras(id, { documento: "Manual UFV", declaracao: "obrigatoria", ondeDeclarar: "depois do resumo" }, "Kawan");
    I.registrarUso(id, { uso: "forma", ferramenta: "Gemini (gemini-2.5-flash)" }, "Kawan");
    I.registrarUso(id, { uso: "forma", ferramenta: "Gemini (gemini-2.5-flash)" }, "Kawan");
    I.registrarUso(id, { uso: "traducao", ferramenta: "Claude" }, "Kawan");
    const d = I.textoDeclaracao(id);
    assert.match(d.abertura, /“Evasão escolar”/);
    assert.equal(d.itens.length, 2);
    assert.match(d.itens[0]!, /ortografia.*Gemini.*2 vezes/);
    assert.match(d.orientacao, /Manual UFV: depois do resumo/);
    assert.equal(d.assinatura, "Duda Lima");
    const g1 = I.gerarDeclaracao(id), g2 = I.gerarDeclaracao(id);
    assert.equal(g1.nome, "declaracao-uso-de-ia.docx");
    assert.equal(g2.nome, "declaracao-uso-de-ia (2).docx");
    const paras = D.paragrafosDocx(fs.readFileSync(path.join(T.pastaDoPedido(id), "entregas", g1.nome)));
    assert.ok(paras.some((p) => p.includes("Tradução")));
  });

  it("junta parágrafos de prosa em trechos e pula títulos, linhas curtas e referências", () => {
    const paras = ["INTRODUÇÃO", frase("Primeiro", 80), frase("Segundo", 70), "", "1.1 Objetivos", frase("Curto", 30), frase("Terceiro", 200), frase("Quarto", 200), "REFERÊNCIAS", frase("SILVA", 150)];
    const b = I.segmentar(paras);
    assert.equal(b.length, 3);
    assert.deepEqual(b[0]!.paragrafos, [1, 2]); // 80 + 70 palavras juntos
    assert.ok(b.every((x) => x.palavras >= I.PALAVRAS_MIN_BLOCO && x.palavras <= I.PALAVRAS_MAX_BLOCO));
    assert.ok(!b.some((x) => x.texto.includes("SILVA")));
    assert.deepEqual(b[1]!.paragrafos, [5, 6]); // parágrafo curto (30) entra junto com o seguinte
    assert.equal(I.nivel(0.8), "alerta");
    assert.equal(I.nivel(0.9), "atencao");
    assert.equal(I.nivel(1.0), "ok");
    assert.equal(I.nivel(null), "sem_nota");
  });

  it("roda o alerta com o detector e guarda o resultado por trecho", async () => {
    const id = N.criarPedido({ cliente: { nome: "Eva" } });
    const texto = [frase("IA escreveu", 150), "", frase("Talvez", 150), "", frase("Humano", 150)].join("\n");
    assert.throws(() => I.iniciarAlerta(id, { texto: "curto demais" }, "Kawan"), /120 palavras/);
    const r = I.iniciarAlerta(id, { texto }, "Kawan");
    assert.equal(r.blocos, 3);
    let v = I.verAlerta(r.id);
    for (let i = 0; i < 100 && v.status === "rodando"; i++) { await new Promise((ok) => setTimeout(ok, 50)); v = I.verAlerta(r.id); }
    assert.equal(v.status, "pronto", v.erro ?? "");
    assert.deepEqual(v.resultado!.blocos.map((b) => b.nivel), ["alerta", "atencao", "ok"]);
    assert.deepEqual(v.resultado!.totais, { blocos: 3, alerta: 1, atencao: 1, ok: 1, palavrasAvaliadas: 451 });
    assert.equal(I.estadoDetector().status, "pronto");
    assert.equal(I.areaIa(id).alertas.length, 1);
    I.pararDetector();
    assert.equal(I.estadoDetector().status, "desligado");
  });
});
