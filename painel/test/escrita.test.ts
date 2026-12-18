/**
 * Auxiliar de escrita: regras locais, localização das sugestões da IA, diferença da reescrita e o
 * que vai para a IA. Sem internet: a IA é trocada por uma função falsa.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-escrita-"));
process.env.PAINEL_PASTA_DADOS = tmp;
process.env.PASTA_DADOS = path.join(tmp, "bot");
process.env.PAINEL_WHATSAPP = "desligado";

const E = await import("../src/escrita.js");
const N = await import("../src/negocio.js");

describe("auxiliar de escrita", () => {
  it("checagem rápida acha erros comuns e mantém a caixa", () => {
    const t = "Concerteza o  resultado foi bom ,mas houveram falhas.Derrepente para mim fazer isso a a pesquisa.";
    const s = E.checarLocal(t);
    const trocas = s.map((x) => `${x.original}→${x.sugestao}`);
    assert.ok(trocas.includes("Concerteza→Com certeza"));
    assert.ok(trocas.includes("  → "));
    assert.ok(trocas.includes(" →"));
    assert.ok(trocas.includes(",→, "));
    assert.ok(trocas.includes(".→. "));
    assert.ok(trocas.includes("houveram→houve"));
    assert.ok(trocas.includes("Derrepente→De repente"));
    assert.ok(trocas.includes("para mim fazer→para eu fazer"));
    assert.ok(trocas.includes("a a→a"));
    // nada se sobrepõe e aplicar tudo dá um texto coerente
    for (let i = 1; i < s.length; i++) assert.ok(s[i]!.inicio >= s[i - 1]!.fim);
    assert.match(E.aplicar(t, s), /^Com certeza o resultado foi bom, mas houve falhas/);
  });

  it("não marca número decimal nem texto limpo", () => {
    assert.deepEqual(E.checarLocal("A média foi 8,3 na banca."), []);
    assert.throws(() => E.checarLocal("   "), N.ErroValidacao);
  });

  it("localiza as sugestões da IA e descarta trecho inventado", () => {
    const t = "Os dado mostram que a pesquisa foi feita. Os dado foram tabulados.";
    const s = E.localizar(t, [
      { original: "Os dado", sugestao: "Os dados", motivo: "concordância", tipo: "concordância" },
      { original: "Os dado", sugestao: "Os dados", motivo: "concordância", tipo: "concordância" },
      { original: "frase que não existe", sugestao: "x" },
    ]);
    assert.equal(s.length, 2);
    assert.equal(E.aplicar(t, s), "Os dados mostram que a pesquisa foi feita. Os dados foram tabulados.");
  });

  it("a diferença da reescrita reconstrói o texto novo", () => {
    const a = "A gente fez uma pesquisa bem legal com os alunos.\nDeu certo.";
    const b = "Realizou-se uma pesquisa com os alunos.\nO resultado foi positivo.";
    const s = E.diferenca(a, b);
    assert.ok(s.length >= 2);
    assert.equal(E.aplicar(a, s), b);
  });

  it("modo forma manda as regras da marca e devolve posições", async () => {
    let sistema = "";
    const falsa = async (p: { sistema: string }) => { sistema = p.sistema; return '```json\n{"correcoes":[{"original":"agente","sugestao":"a gente","motivo":"locução","tipo":"ortografia"}]}\n```'; };
    const r = await E.revisarComIa({ texto: "Depois agente revisou.", modo: "forma" }, falsa as never);
    assert.match(sistema, /Não acrescente ideia/);
    assert.match(sistema, /Citação direta/);
    assert.equal(r.sugestoes[0]!.inicio, 7);
    assert.equal(E.aplicar("Depois agente revisou.", r.sugestoes), "Depois a gente revisou.");
  });

  it("reescrita vira sugestões aplicáveis e respeita o limite", async () => {
    const falsa = async () => '{"reescrito":"Os resultados foram analisados.","observacoes":"Voz passiva."}';
    const r = await E.revisarComIa({ texto: "Eu analisei os resultados.\n", modo: "reescrita" }, falsa as never);
    assert.equal(E.aplicar("Eu analisei os resultados.\n", r.sugestoes), "Os resultados foram analisados.\n");
    await assert.rejects(E.revisarComIa({ texto: "x".repeat(E.LIMITE.reescrita + 1), modo: "reescrita" }, falsa as never), N.ErroValidacao);
    await assert.rejects(E.revisarComIa({ texto: "oi", modo: "escrever-o-tcc" }, falsa as never), N.ErroValidacao);
  });

  it("salva o texto final em trabalho\\ sem sobrescrever", () => {
    const id = N.criarPedido({ cliente: { nome: "Bia", telefone: "(11) 98888-7777" }, titulo: "TCC" });
    const a = E.salvarNoPedido({ pedido: id, nome: "cap1", texto: "Texto." });
    const b = E.salvarNoPedido({ pedido: id, nome: "cap1", texto: "Texto 2." });
    assert.equal(a.arquivo, "cap1.txt");
    assert.equal(b.arquivo, "cap1 (2).txt");
  });
});
