/**
 * Testes do painel sem WhatsApp e sem internet: banco temporário, fluxo de pedidos, importação de
 * fichas do bot e proteções do servidor.  npm run testar
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "painel-teste-"));
process.env.PAINEL_PASTA_DADOS = tmp;
process.env.PASTA_DADOS = path.join(tmp, "bot");
process.env.PAINEL_PORTA = "45991";
process.env.PAINEL_WHATSAPP = "desligado";

const N = await import("../src/negocio.js");
const W = await import("../src/whatsapp.js");
const { planoPedacos } = await import("../src/redes/tiktok.js");
const { servidor } = await import("../src/servidor.js");
const { um } = await import("../src/db.js");
const V1 = await import("../src/api-v1.js");
const T = await import("../src/trabalho.js");
const IA = await import("../src/ia.js");
const C = await import("../src/cripto.js");

const etapa = (id: number) => um<{ etapa: string }>("SELECT etapa FROM pedidos WHERE id = ?", id)!.etapa;

describe("fluxo de pedidos", () => {
  it("anda sozinho com pagamento, entrega, revisão e conclusão", () => {
    const id = N.criarPedido({ cliente: { nome: "Ana", telefone: "(41) 99999-8888", origem: "indicação" }, titulo: "TCC", valor: "1.234,56" });
    const p = um<{ valor_centavos: number; origem: string }>("SELECT * FROM pedidos WHERE id = ?", id)!;
    assert.equal(p.valor_centavos, 123456);
    assert.equal(p.origem, "indicação");
    assert.equal(etapa(id), "lead");
    N.registrarPagamento(id, { valor: "600", tipo: "sinal" });
    assert.equal(etapa(id), "pago");
    N.registrarEntrega(id, { descricao: "Parecer" });
    assert.equal(etapa(id), "entregue");
    N.abrirRevisao(id, { descricao: "citações" });
    assert.equal(etapa(id), "revisao");
    N.mudarEtapa(id, "concluido");
    assert.equal(um<{ n: number }>("SELECT COUNT(*) AS n FROM revisoes WHERE pedido_id = ? AND status <> 'concluida'", id)!.n, 0);
    const hist = N.detalhePedido(id)!.historico.map((h) => h.texto as string);
    assert.ok(hist.some((t) => t.includes("Lead → Pagamento registrado")));
  });

  it("reembolso entra negativo e reclamação exige resolução", () => {
    const id = N.criarPedido({ cliente: { nome: "Bia" }, valor: 300 });
    N.registrarPagamento(id, { valor: 300 });
    N.registrarPagamento(id, { valor: 100, tipo: "reembolso" });
    assert.equal(N.detalhePedido(id)!.pedido.pago_centavos, 20000);
    const r = N.abrirReclamacao(id, { descricao: "atraso", gravidade: "alta" });
    assert.throws(() => N.atualizarReclamacao(r, { status: "resolvida" }), /resolvida/);
    N.atualizarReclamacao(r, { status: "resolvida", resolucao: "desconto" });
  });

  it("recusa telefone repetido e dados inválidos", () => {
    assert.throws(() => N.criarCliente({ nome: "Outra", telefone: "41999998888" }), /telefone/);
    assert.throws(() => N.criarPedido({ cliente: {} }), /nome ou o telefone/);
    assert.throws(() => N.criarPedido({ cliente: { nome: "X" }, prazo_entrega: "amanhã" }), /data inválida/);
  });
});

describe("WhatsApp → painel", () => {
  const lead = (estado: string, ficha: Record<string, unknown> = {}) => ({
    telefone: "5521977776666", nomeWhatsapp: "Carla", criadoEm: "2026-12-17T13:00:00.000Z", atualizadoEm: new Date().toISOString(), estado,
    ficha, arquivos: [], historico: [{ role: "user", content: "Oi!\n(ref: instagram/reel-b)" }],
  }) as any;

  it("cria cliente e pedido a partir da ficha, sem duplicar", () => {
    const a = W.sincronizarLead(lead("triagem", { nome: "Carla Mendes", tipo_trabalho: "TCC", curso: "Psicologia", prazo_entrega: "até 10/01/2027" }));
    const b = W.sincronizarLead(lead("triagem", { nome: "Carla Mendes", instituicao: "UFRJ" }));
    assert.equal(a.clienteId, b.clienteId);
    assert.equal(a.pedidoId, b.pedidoId);
    const p = um<{ prazo_entrega: string; origem: string; titulo: string }>("SELECT * FROM pedidos WHERE id = ?", a.pedidoId)!;
    assert.equal(p.prazo_entrega, "2027-01-10");
    assert.equal(p.origem, "instagram/reel-b");
    assert.equal(p.titulo, "TCC · Psicologia");
    assert.equal(um<{ instituicao: string }>("SELECT instituicao FROM clientes WHERE id = ?", a.clienteId)!.instituicao, "UFRJ");
  });

  it("não abre pedido novo quando cliente com tudo concluído só manda 'obrigado'", () => {
    const { pedidoId } = W.sincronizarLead(lead("concluida"));
    N.mudarEtapa(pedidoId, "concluido");
    const c = W.sincronizarLead(lead("concluida"));
    assert.equal(c.pedidoId, pedidoId);
    const d = W.sincronizarLead(lead("triagem"));
    assert.notEqual(d.pedidoId, pedidoId);
  });

  it("lê origem e datas", () => {
    assert.equal(W.lerRef(["Oi\n(ref: google/sem-campanha)"]), "google/sem-campanha");
    assert.equal(W.lerRef(["sem ref"]), null);
    assert.equal(W.dataISO("5/3/27"), "2027-03-05");
    assert.equal(W.dataISO("fim de março"), null);
    assert.equal(W.arquivoSeguro("../../etc/passwd"), null);
  });
});

describe("TikTok", () => {
  it("divide o vídeo em pedaços pelas regras", () => {
    assert.deepEqual(planoPedacos(4_000_000), { chunk_size: 4_000_000, total_chunk_count: 1 });
    const g = planoPedacos(150 * 1024 * 1024);
    assert.equal(g.chunk_size, 10 * 1024 * 1024);
    assert.equal(g.total_chunk_count, 15);
  });
});

describe("servidor", () => {
  before(() => new Promise<void>((r) => servidor.listen(45991, "127.0.0.1", r)));
  const base = "http://127.0.0.1:45991";

  it("bloqueia mudança sem o cabeçalho do painel (CSRF)", async () => {
    const r = await fetch(`${base}/api/pedidos`, { method: "POST", body: "{}" });
    assert.equal(r.status, 403);
  });
  it("aceita com o cabeçalho e devolve erro de validação legível", async () => {
    const r = await fetch(`${base}/api/pedidos`, { method: "POST", headers: { "x-painel": "1" }, body: "{}" });
    assert.equal(r.status, 400);
    assert.match((await r.json()).erro, /nome ou o telefone/);
  });
  it("serve o painel e o resumo", async () => {
    assert.match(await (await fetch(`${base}/`)).text(), /Socorro TCC/);
    const r = await (await fetch(`${base}/api/resumo`)).json();
    assert.ok(r.porEtapa.concluido >= 1);
  });
  it("não sai da pasta pública", async () => {
    const r = await fetch(`${base}/..%2f..%2fpackage.json`);
    assert.doesNotMatch(await r.text(), /socorro-tcc-painel/);
  });
});

describe("IA e chaves", () => {
  it("guarda a chave de API cifrada e mostra só o final", () => {
    IA.salvarProvedor("google", { chave: "AIzaTesteSecreto1234", modelo: "gemini-3.5-flash-lite" });
    const bruto = um<{ valor: string }>("SELECT valor FROM config WHERE chave = 'ia'")!.valor;
    assert.doesNotMatch(bruto, /AIzaTesteSecreto1234/);
    assert.match(JSON.stringify(IA.resumoIa()), /1234/);
    assert.doesNotMatch(JSON.stringify(IA.resumoIa()), /AIzaTeste/);
    IA.salvarProvedor("google", { chave: "", modelo: "gemini-3.5-flash-lite" }); // vazio mantém a chave
    assert.equal(C.decifrar(JSON.parse(um<{ valor: string }>("SELECT valor FROM config WHERE chave = 'ia'")!.valor).provedores.google.chave), "AIzaTesteSecreto1234");
    assert.throws(() => IA.ativarProvedor("openai"), /salve a chave/);
  });
  it("chave do Claude Code: só o hash no banco, revogar corta o acesso", () => {
    const { id, chave } = V1.novaChave("teste");
    assert.equal(fs.readFileSync(V1.ARQUIVO_CHAVE, "utf8").trim(), chave);
    assert.equal(um<{ n: number }>("SELECT COUNT(*) AS n FROM chaves_api WHERE hash = ?", chave)!.n, 0);
    assert.equal(V1.autenticar(`Bearer ${chave}`), "teste");
    assert.equal(V1.autenticar("Bearer stcc_errada"), null);
    V1.revogarChave(Number(id));
    assert.equal(V1.autenticar(`Bearer ${chave}`), null);
  });
});

describe("área de trabalho", () => {
  it("cria pastas, checklist padrão e parecer com média ponderada", () => {
    const id = N.criarPedido({ cliente: { nome: "Bruno", telefone: "11 98888-7777" }, titulo: "Artigo" });
    const area = T.areaDeTrabalho(id) as Record<string, any>;
    for (const sub of T.SUBPASTAS) assert.ok(fs.existsSync(path.join(T.pastaDoPedido(id), sub)));
    assert.ok(T.checklistDe(id).length > 5);
    assert.ok(area);
    T.registrarParecer(id, { resumo: "ok", criterios: [{ nome: "Metodologia", peso: 3, nota: 6 }, { nome: "Escrita", peso: 1, nota: 10 }], correcoes: [{ prioridade: "alta", problema: "objetivo vago" }] }, "teste");
    const [p] = T.pareceresDe(id);
    assert.equal(Number(p!.nota_final), 7);
    assert.match(T.parecerHtml(Number(p!.id))!, /orientador/);
  });
  it("não deixa caminho escapar da pasta do pedido nem dos materiais", () => {
    const id = N.criarPedido({ cliente: { nome: "Caio", telefone: "21 97777-6666" }, titulo: "TCC" });
    assert.throws(() => T.caminhoArquivo(id, "cliente", "../../segredo.txt"));
    assert.throws(() => T.caminhoArquivo(id, "outra", "a.pdf"));
    assert.throws(() => T.usarModelo(id, "../../painel/package.json"));
  });
});

describe("API do Claude Code (/api/v1)", () => {
  const base = "http://127.0.0.1:45991";
  let chave = "";
  before(() => { chave = V1.novaChave("api").chave; });
  after(() => new Promise<void>((r) => { servidor.close(() => r()); servidor.closeAllConnections(); }));
  it("exige a chave e responde com ela", async () => {
    assert.equal((await fetch(`${base}/api/v1/resumo`)).status, 401);
    const r = await fetch(`${base}/api/v1/resumo`, { headers: { authorization: `Bearer ${chave}` } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
  });
  it("cria rascunho sem enviar nada", async () => {
    const r = await fetch(`${base}/api/v1/rascunhos`, { method: "POST", headers: { authorization: `Bearer ${chave}` }, body: JSON.stringify({ telefone: "5511988887777", texto: "Oi, recebi seu arquivo." }) });
    assert.equal(r.status, 200);
    assert.equal(V1.rascunhosPendentes().length, 1);
  });
});

after(() => fs.rmSync(tmp, { recursive: true, force: true }));
