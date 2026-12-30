/**
 * Medidor de IA avulso: trechos, níveis e a medição com um detector falso (sem Python e sem internet).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-medidor-"));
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

const M = await import("../src/medidor-ia.js");
const N = await import("../src/negocio.js");
const { um } = await import("../src/db.js");

const frase = (inicio: string, n: number) => `${inicio} ${Array.from({ length: n - 1 }, (_, i) => `palavra${i}`).join(" ")}.`;
const esperar = async (id: number) => {
  let v = M.verMedicao(id);
  for (let i = 0; i < 100 && v.status === "rodando"; i++) { await new Promise((ok) => setTimeout(ok, 50)); v = M.verMedicao(id); }
  return v;
};

describe("medidor de IA", () => {
  after(() => M.pararDetector());

  it("junta parágrafos de prosa em trechos e pula títulos e referências", () => {
    const paras = ["INTRODUÇÃO", frase("Primeiro", 80), frase("Segundo", 70), "", "1.1 Objetivos", frase("Curto", 30), frase("Terceiro", 200), frase("Quarto", 200), "REFERÊNCIAS", frase("SILVA", 150)];
    const b = M.segmentar(paras);
    assert.equal(b.length, 3);
    assert.deepEqual(b[0]!.paragrafos, [1, 2]);
    assert.deepEqual(b[1]!.paragrafos, [5, 6]);
    assert.ok(b.every((x) => x.palavras >= M.PALAVRAS_MIN_BLOCO && x.palavras <= M.PALAVRAS_MAX_BLOCO));
    assert.ok(!b.some((x) => x.texto.includes("SILVA")));
    assert.equal(M.nivel(0.8), "alerta");
    assert.equal(M.nivel(0.9), "atencao");
    assert.equal(M.nivel(1.0), "ok");
    assert.equal(M.nivel(null), "sem_nota");
  });

  it("mede texto colado e arquivo .txt, sem pedido e sem gravar no banco", async () => {
    assert.throws(() => M.iniciarMedicao({ texto: "curto demais" }), /120 palavras/);
    assert.throws(() => M.iniciarMedicao({ arquivo: Buffer.from("x"), nome: "a.pdf" }), N.ErroValidacao);
    const texto = [frase("IA escreveu", 150), "", frase("Talvez", 150), "", frase("Humano", 150)].join("\n");
    const r = M.iniciarMedicao({ texto });
    assert.equal(r.blocos, 3);
    const v = await esperar(r.id);
    assert.equal(v.status, "pronto", v.erro ?? "");
    assert.deepEqual([v.feitos, v.total], [3, 3]);
    assert.deepEqual(v.resultado!.blocos.map((b) => b.nivel), ["alerta", "atencao", "ok"]);
    assert.deepEqual(v.resultado!.totais, { blocos: 3, alerta: 1, atencao: 1, ok: 1, palavrasAvaliadas: 451 });
    const a = await esperar(M.iniciarMedicao({ arquivo: Buffer.from(texto, "utf8"), nome: "capitulo.txt" }).id);
    assert.equal(a.origem, "capitulo.txt");
    assert.equal(a.status, "pronto");
    assert.equal(M.ultimasMedicoes()[0]!.id, a.id);
    assert.equal(M.estadoDetector().status, "pronto");
    // as tabelas antigas (regras, registro e alertas por pedido) saíram do banco
    assert.equal(um("SELECT name FROM sqlite_master WHERE name IN ('regras_ia','uso_ia','alertas_ia')"), undefined);
    M.pararDetector();
    assert.equal(M.estadoDetector().status, "desligado");
  });
});
