// Painel Socorro TCC: interface (JavaScript puro, sem build). Rotas por "#/".
// Todo texto que vem de fora (WhatsApp, redes) passa por esc() antes de ir para a tela.

import { telaConversas } from "./conversas.js";
import { telaEscrita } from "./escrita.js";
import { telaMedidor } from "./medidor.js";

// ------------------------------------------------------------------ utilidades
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
class Cru { constructor(s) { this.s = s; } toString() { return this.s; } }
const cru = (s) => new Cru(s);
const val = (v) => (v instanceof Cru ? v.s : Array.isArray(v) ? v.map(val).join("") : v == null || v === false ? "" : esc(v));
const html = (partes, ...vals) => cru(partes.reduce((a, p, i) => a + p + (i < vals.length ? val(vals[i]) : ""), ""));

const FUSO = "America/Sao_Paulo";
const reais = (c) => (c == null ? "–" : (Number(c) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const soData = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? "");
const data = (s) => (!s ? "–" : soData(s) ? s.split("-").reverse().join("/") : new Date(s).toLocaleDateString("pt-BR", { timeZone: FUSO }));
const dataHora = (s) => (!s ? "–" : new Date(s).toLocaleString("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }));
const hora = (s) => new Date(s).toLocaleTimeString("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" });
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: FUSO });
function relativo(s) {
  if (!s) return "";
  const min = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.round(min / 60)} h`;
  const d = Math.round(min / 1440);
  return d === 1 ? "ontem" : `há ${d} dias`;
}
function diasAte(s) {
  if (!s) return null;
  return Math.round((new Date(`${s.slice(0, 10)}T12:00:00`) - new Date(`${hoje()}T12:00:00`)) / 864e5);
}
const telefone = (t) => {
  const d = String(t ?? "").replace(/\D/g, "");
  const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d;
};
const CORES_AVATAR = ["#1f3a8a", "#0f766e", "#9333ea", "#b45309", "#be123c", "#0369a1", "#4d7c0f", "#7c2d12"];
function avatar(nome, tam = 30) {
  const n = String(nome || "?").trim();
  const ini = n.split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
  let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return html`<span class="avatar" style="width:${tam}px;height:${tam}px;background:${CORES_AVATAR[h % CORES_AVATAR.length]}">${ini}</span>`;
}
/** *negrito*, _itálico_, ~riscado~ e links, como o WhatsApp mostra (ideia do Garimpo). */
function textoWhats(t) {
  return cru(esc(t)
    .replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>")
    .replace(/(^|\s)_([^_\n]+)_/g, "$1<em>$2</em>")
    .replace(/~([^~\n]+)~/g, "<s>$1</s>")
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>'));
}

async function api(metodo, url, corpo, extra = {}) {
  const r = await fetch(url, {
    method: metodo,
    headers: { "x-painel": "1", ...(corpo !== undefined && !(corpo instanceof Blob) ? { "content-type": "application/json" } : {}), ...extra },
    body: corpo === undefined ? undefined : corpo instanceof Blob ? corpo : JSON.stringify(corpo),
  });
  const t = await r.text();
  let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = { erro: t }; }
  if (!r.ok) throw new Error(d?.erro || `Erro ${r.status}`);
  return d;
}
const get = (u) => api("GET", u);

function aviso(texto, erro = false) {
  const el = document.createElement("div");
  el.className = `aviso${erro ? " erro" : ""}`;
  el.textContent = texto;
  document.getElementById("avisos").append(el);
  setTimeout(() => el.remove(), erro ? 7000 : 3500);
}

function dadosForm(form) {
  const d = {};
  for (const [k, v] of new FormData(form)) {
    if (v instanceof File) continue;
    if (k.endsWith("[]")) (d[k.slice(0, -2)] ??= []).push(v);
    else d[k] = v;
  }
  return d;
}

/** Liga um formulário: envia, mostra erro, e chama depois(). */
function aoEnviar(raiz, seletor, f, depois) {
  raiz.querySelectorAll(seletor).forEach((form) => form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const botoes = form.querySelectorAll("button");
    botoes.forEach((b) => (b.disabled = true));
    try {
      const r = await f(dadosForm(form), form);
      delete tela.dataset.sujo;
      if (depois) await depois(r, form);
    } catch (err) {
      aviso(err.message, true);
    } finally {
      botoes.forEach((b) => (b.disabled = false));
    }
  }));
}
/** Botões com data-acao="nome" chamam acoes[nome](botão). */
function aoClicar(raiz, acoes) {
  raiz.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-acao]");
    if (!b || !raiz.contains(b) || !acoes[b.dataset.acao]) return;
    e.preventDefault();
    if (b.dataset.confirmar && !confirm(b.dataset.confirmar)) return;
    b.disabled = true;
    try { await acoes[b.dataset.acao](b); } catch (err) { aviso(err.message, true); } finally { b.disabled = false; }
  });
}

// Referência ABNT em trechos (o título em negrito vem marcado pelo servidor).
const abntHtml = (trechos) => cru((trechos ?? []).map((t) => (t.negrito ? `<b>${esc(t.t)}</b>` : esc(t.t))).join(""));
const seloConf = (c) => (!c ? "" : html`<span class="etq ${c.nivel === "alta" ? "ok" : c.nivel === "media" ? "alerta" : "erro"}" title="${c.motivos.join(", ")}">confiabilidade ${c.nivel === "media" ? "média" : c.nivel}</span>`);

// ------------------------------------------------------------------ etapas
let ETAPAS = [];
const COR_ETAPA = { lead: "#6b7280", orcamento: "#3e63dd", pago: "#0f766e", em_andamento: "#a15c07", entregue: "#7c3aed", revisao: "#d97706", concluido: "#15803d", perdido: "#c0262d" };
const nomeEtapa = (id) => ETAPAS.find((e) => e.id === id)?.nome ?? id;
const seloEtapa = (id) => html`<span class="etq"><span class="ponto" style="background:${COR_ETAPA[id] ?? "#999"}"></span>${nomeEtapa(id)}</span>`;
const seloUrg = (u) => (u === "alta" ? html`<span class="etq erro">urgente</span>` : u === "media" ? html`<span class="etq alerta">média</span>` : "");
const opcoesEtapa = (atual) => ETAPAS.map((e) => html`<option value="${e.id}" ${e.id === atual ? cru("selected") : ""}>${e.nome}</option>`);

function seloPrazo(p) {
  const d = diasAte(p.prazo_entrega);
  if (d == null || ["concluido", "perdido"].includes(p.etapa)) return "";
  if (d < 0) return html`<span class="etq erro">atrasado ${-d} d</span>`;
  if (d <= 3) return html`<span class="etq alerta">entrega em ${d} d</span>`;
  return html`<span class="etq">entrega ${data(p.prazo_entrega)}</span>`;
}

// ------------------------------------------------------------------ telas
let tela = document.getElementById("tela");
tela.addEventListener("input", () => (tela.dataset.sujo = "1"));

const TELAS = {
  // ================================================================ INÍCIO
  async inicio() {
    const r = await get("/api/resumo");
    const posts = await get("/api/posts");
    const manuais = posts.filter((p) => ["pendente_manual", "parcial"].includes(p.status));
    const proximos = posts.filter((p) => p.status === "agendado").sort((a, b) => (a.agendado_para > b.agendado_para ? 1 : -1)).slice(0, 4);
    const ativos = ["lead", "orcamento", "pago", "em_andamento", "entregue", "revisao"];
    const w = r.whatsapp;
    return html`
      <div class="topo"><div><h1>${saudacao()}, Kawan</h1><p class="mudo pequeno">${new Date().toLocaleDateString("pt-BR", { timeZone: FUSO, dateStyle: "full" })}</p></div>
        <div class="acoes"><a class="botao primario" href="#/pedidos/novo">＋ Novo pedido</a></div></div>
      <div class="grade g4">
        <div class="cartao"><p class="mudo pequeno">Recebido no mês</p><p class="numero num">${reais(r.recebidoMes)}</p></div>
        <div class="cartao"><p class="mudo pequeno">A receber (pedidos abertos)</p><p class="numero num">${reais(r.aReceber)}</p></div>
        <div class="cartao"><p class="mudo pequeno">Pedidos em aberto</p><p class="numero num">${ativos.reduce((s, e) => s + (r.porEtapa[e] || 0), 0)}</p></div>
        <a class="cartao" href="#/whatsapp" style="text-decoration:none"><p class="mudo pequeno">WhatsApp</p><p class="numero" style="font-size:18px;margin-top:6px">${rotuloConexao(w)}</p></a>
      </div>
      <div class="cartao" style="margin-top:14px"><h2>Funil <a class="mini mudo" href="#/pedidos">abrir quadro →</a></h2>
        <div class="linha">${ETAPAS.map((e) => html`<a class="etq" style="text-decoration:none;font-size:13px;padding:4px 10px" href="#/pedidos"><span class="ponto" style="background:${COR_ETAPA[e.id]}"></span>${e.nome}: <b class="num">${r.porEtapa[e.id] || 0}</b></a>`)}</div>
      </div>
      <div class="grade g2" style="margin-top:14px">
        <div class="cartao"><h2>Prazos dos próximos 7 dias</h2>${r.prazos.length ? tabelaPedidos(r.prazos) : html`<p class="vazio">Nada vencendo esta semana.</p>`}</div>
        <div class="cartao"><h2>Leads novos</h2>${r.leadsNovos.length ? tabelaPedidos(r.leadsNovos, true) : html`<p class="vazio">Nenhum lead esperando. Quando o bot concluir uma triagem, ela aparece aqui.</p>`}</div>
        <div class="cartao"><h2>Revisões em aberto</h2>${r.revisoes.length ? html`<ul class="tempo">${r.revisoes.map((v) => html`<li class="revisao"><div><a href="#/pedido/${v.pedido_id}"><b>${v.cliente_nome ?? "Cliente"}</b> · ${v.titulo ?? `pedido #${v.pedido_id}`}</a><div class="pequeno fraco">${v.descricao}</div><div class="quando">pedida em ${data(v.solicitada_em)}${v.prazo ? ` · prazo ${data(v.prazo)}` : ""}</div></div></li>`)}</ul>` : html`<p class="vazio">Nenhuma revisão pendente.</p>`}</div>
        <div class="cartao"><h2>Reclamações em aberto</h2>${r.reclamacoes.length ? html`<ul class="tempo">${r.reclamacoes.map((v) => html`<li class="reclamacao"><div><a href="#/pedido/${v.pedido_id}"><b>${v.cliente_nome ?? "Cliente"}</b></a> <span class="etq ${v.gravidade === "alta" ? "erro" : v.gravidade === "media" ? "alerta" : ""}">${v.gravidade}</span><div class="pequeno fraco">${v.descricao}</div><div class="quando">aberta em ${data(v.aberta_em)}</div></div></li>`)}</ul>` : html`<p class="vazio">Nenhuma reclamação aberta. 🎉</p>`}</div>
        <div class="cartao"><h2>Posts <a class="mini mudo" href="#/agenda">agenda →</a></h2>
          ${manuais.length ? html`<div class="nota" style="margin-bottom:10px">📌 ${manuais.length} post(s) esperando você publicar à mão.</div>` : ""}
          ${proximos.length ? html`<table>${proximos.map((p) => html`<tr><td>${dataHora(p.agendado_para)}</td><td>${p.titulo}</td><td class="mudo">${p.plataformas.join(", ")}</td></tr>`)}</table>` : html`<p class="vazio">Nenhum post agendado.</p>`}
        </div>
        <div class="cartao"><h2>De onde vêm os leads (90 dias)</h2>
          ${r.origens.length ? html`<table><tr><th>Origem</th><th>Leads</th><th>Pagaram</th><th></th></tr>${r.origens.map((o) => html`<tr><td>${o.origem}</td><td class="num">${o.leads}</td><td class="num">${o.fecharam}</td><td style="width:30%"><div class="barra"><span style="width:${o.leads ? Math.round((o.fecharam / o.leads) * 100) : 0}%"></span></div></td></tr>`)}</table>
          <p class="mini mudo" style="margin-top:8px">A origem vem do "(ref: …)" que a landing page põe na primeira mensagem do WhatsApp.</p>` : html`<p class="vazio">Ainda sem dados.</p>`}
        </div>
      </div>`;
  },

  // ================================================================ PEDIDOS (quadro)
  async pedidos() {
    const lista = await get("/api/pedidos");
    return {
      html: html`
        <div class="topo"><h1>Pedidos</h1><div class="acoes">
          <input id="filtro" type="search" placeholder="Buscar por nome, telefone, curso…" style="width:260px">
          <a class="botao primario" href="#/pedidos/novo">＋ Novo pedido</a></div></div>
        <p class="mini mudo" style="margin:-8px 0 12px">Arraste o cartão entre as colunas ou use o seletor no cartão. Registrar um pagamento, uma entrega ou uma revisão também move o pedido sozinho.</p>
        <div class="quadro"><div class="colunas">${ETAPAS.map((e) => {
          const daqui = lista.filter((p) => p.etapa === e.id);
          return html`<section class="coluna" data-etapa="${e.id}" aria-label="${e.nome}">
            <header><span class="linha"><span class="ponto" style="background:${COR_ETAPA[e.id]}"></span>${e.nome}</span><span class="cont num">${daqui.length}</span></header>
            ${daqui.map((p) => html`<article class="cartao-pedido" draggable="true" data-id="${p.id}" data-busca="${[p.cliente_nome, p.cliente_telefone, p.titulo, p.tipo_trabalho, p.cliente_instituicao].join(" ").toLowerCase()}">
              <div class="linha" style="flex-wrap:nowrap">${avatar(p.cliente_nome, 26)}<div style="min-width:0"><a class="nome" href="#/pedido/${p.id}">${p.cliente_nome || telefone(p.cliente_telefone) || "Sem nome"}</a>
                <div class="mini mudo">${p.titulo || p.tipo_trabalho || `Pedido #${p.id}`}</div></div></div>
              <div class="linha">${seloUrg(p.urgencia)}${seloPrazo(p)}
                ${p.valor_centavos ? html`<span class="etq ${p.pago_centavos >= p.valor_centavos ? "ok" : ""} num">${reais(p.pago_centavos)} / ${reais(p.valor_centavos)}</span>` : ""}
                ${p.revisoes_abertas ? html`<span class="etq alerta">${p.revisoes_abertas} revisão</span>` : ""}
                ${p.reclamacoes_abertas ? html`<span class="etq erro">${p.reclamacoes_abertas} reclamação</span>` : ""}</div>
              <div class="linha entre"><span class="mini mudo">${relativo(p.etapa_desde)}</span><select aria-label="Mover para" data-mover="${p.id}">${opcoesEtapa(p.etapa)}</select></div>
            </article>`)}
          </section>`;
        })}</div></div>`,
      montar(el) {
        const mover = async (id, etapa) => {
          let motivo;
          if (etapa === "perdido") { motivo = prompt("Motivo (opcional): preço, prazo, desistiu, sem resposta…") ?? undefined; }
          try { await api("PATCH", `/api/pedidos/${id}`, { etapa, motivo_perda: motivo }); aviso(`Movido para ${nomeEtapa(etapa)}`); }
          catch (e) { aviso(e.message, true); }
          desenhar();
        };
        el.querySelectorAll("[data-mover]").forEach((s) => s.addEventListener("change", () => mover(s.dataset.mover, s.value)));
        el.querySelectorAll(".cartao-pedido").forEach((c) => {
          c.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", c.dataset.id); c.classList.add("arrastando"); });
          c.addEventListener("dragend", () => c.classList.remove("arrastando"));
        });
        el.querySelectorAll(".coluna").forEach((col) => {
          col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("sobre"); });
          col.addEventListener("dragleave", () => col.classList.remove("sobre"));
          col.addEventListener("drop", (e) => {
            e.preventDefault(); col.classList.remove("sobre");
            const id = e.dataTransfer.getData("text/plain");
            const atual = el.querySelector(`.cartao-pedido[data-id="${CSS.escape(id)}"]`)?.closest(".coluna")?.dataset.etapa;
            if (id && atual !== col.dataset.etapa) mover(id, col.dataset.etapa);
          });
        });
        el.querySelector("#filtro").addEventListener("input", (e) => {
          const q = e.target.value.trim().toLowerCase();
          el.querySelectorAll(".cartao-pedido").forEach((c) => (c.style.display = !q || c.dataset.busca.includes(q) ? "" : "none"));
        });
      },
    };
  },

  async "pedidos/novo"(_, params) {
    const clientes = await get("/api/clientes");
    const pre = params.get("cliente");
    return {
      html: html`
        <div class="topo"><h1>Novo pedido</h1><a class="botao" href="#/pedidos">Voltar</a></div>
        <form class="cartao form" id="novo" style="max-width:760px">
          <label>Cliente <select name="cliente_id" id="sel-cliente"><option value="">➕ Cliente novo</option>${clientes.map((c) => html`<option value="${c.id}" ${String(c.id) === pre ? cru("selected") : ""}>${c.nome || "Sem nome"} · ${telefone(c.telefone)}</option>`)}</select></label>
          <fieldset id="cliente-novo" class="form" style="border:1px dashed var(--linha-forte);border-radius:10px;padding:12px">
            <legend class="pequeno mudo">Dados do cliente novo</legend>
            <div class="lado"><label>Nome <input name="c_nome"></label><label>WhatsApp (com DDD) <input name="c_telefone" inputmode="tel" placeholder="41 99999-8888"></label></div>
            <div class="lado"><label>E-mail <input name="c_email" type="email"></label><label>Curso <input name="c_curso"></label><label>Instituição <input name="c_instituicao"></label></div>
            <label>Como chegou <input name="c_origem" placeholder="indicação, Instagram, anúncio…"></label>
          </fieldset>
          <div class="lado"><label>Título <input name="titulo" placeholder="TCC Enfermagem · revisão ABNT"></label><label>Tipo de trabalho <input name="tipo_trabalho" placeholder="TCC, artigo, dissertação…"></label></div>
          <label>Serviços <input name="servicos" placeholder="auditoria no formato de banca, revisão ABNT, slides…"></label>
          <div class="lado">
            <label>Etapa <select name="etapa">${opcoesEtapa("lead")}</select></label>
            <label>Urgência <select name="urgencia"><option value="">–</option><option value="baixa">baixa</option><option value="media">média</option><option value="alta">alta</option></select></label>
            <label>Valor combinado (R$) <input name="valor" inputmode="decimal" placeholder="350,00"></label>
          </div>
          <div class="lado"><label>Prazo de entrega <input name="prazo_entrega" type="date"></label><label>Data da defesa <input name="data_defesa" type="date"></label></div>
          <label>Observações <textarea name="observacoes"></textarea></label>
          <div><button class="primario">Criar pedido</button></div>
        </form>`,
      montar(el) {
        const sel = el.querySelector("#sel-cliente"), novo = el.querySelector("#cliente-novo");
        const alterna = () => (novo.style.display = sel.value ? "none" : "");
        sel.addEventListener("change", alterna); alterna();
        aoEnviar(el, "#novo", (d) => {
          const cliente = {};
          for (const k of Object.keys(d)) if (k.startsWith("c_")) { cliente[k.slice(2)] = d[k]; delete d[k]; }
          if (!d.cliente_id) d.cliente = cliente;
          return api("POST", "/api/pedidos", d);
        }, (r) => { aviso("Pedido criado"); location.hash = `#/pedido/${r.id}`; });
      },
    };
  },

  // ================================================================ PEDIDO
  async pedido(id) {
    const d = await get(`/api/pedidos/${id}`);
    const p = d.pedido, c = d.cliente;
    const ficha = p.ficha_json ? JSON.parse(p.ficha_json) : null;
    const falta = (p.valor_centavos ?? 0) - (p.pago_centavos ?? 0);
    return {
      html: html`
        <div class="topo">
          <div class="linha">${avatar(c.nome, 40)}<div><h1>${c.nome || telefone(c.telefone) || "Cliente"}</h1>
            <p class="mudo pequeno">Pedido #${p.id} · ${p.titulo || p.tipo_trabalho || "sem título"} · criado ${data(p.criado_em)}</p></div></div>
          <div class="acoes">${seloEtapa(p.etapa)}${seloUrg(p.urgencia)}${seloPrazo(p)}
            <a class="botao primario" href="#/trabalho/${p.id}">🧰 Área de trabalho</a>
            <a class="botao" href="#/cliente/${c.id}">Ficha do cliente</a>
            ${c.telefone ? html`<a class="botao" href="https://wa.me/${c.telefone}" target="_blank" rel="noreferrer">Abrir no WhatsApp</a>` : ""}</div>
        </div>
        <div class="grade g3">
          <div class="cartao"><p class="mudo pequeno">Valor combinado</p><p class="numero num">${reais(p.valor_centavos)}</p></div>
          <div class="cartao"><p class="mudo pequeno">Pago</p><p class="numero num" style="color:var(--ok)">${reais(p.pago_centavos)}</p></div>
          <div class="cartao"><p class="mudo pequeno">Falta receber</p><p class="numero num" style="${falta > 0 ? "color:var(--alerta)" : ""}">${reais(Math.max(falta, 0))}</p></div>
        </div>
        <div class="grade g2" style="margin-top:14px;align-items:start">
          <div class="pilha">
            <form class="cartao form" id="dados"><h2>Pedido</h2>
              <div class="lado"><label>Etapa <select name="etapa">${opcoesEtapa(p.etapa)}</select></label>
                <label>Urgência <select name="urgencia"><option value="">–</option>${["baixa", "media", "alta"].map((u) => html`<option value="${u}" ${p.urgencia === u ? cru("selected") : ""}>${u}</option>`)}</select></label>
                <label>Valor combinado (R$) <input name="valor" inputmode="decimal" value="${p.valor_centavos != null ? (p.valor_centavos / 100).toFixed(2).replace(".", ",") : ""}"></label></div>
              <div class="lado"><label>Título <input name="titulo" value="${p.titulo ?? ""}"></label><label>Tipo de trabalho <input name="tipo_trabalho" value="${p.tipo_trabalho ?? ""}"></label></div>
              <label>Serviços <input name="servicos" value="${p.servicos ?? ""}"></label>
              <div class="lado"><label>Prazo de entrega <input type="date" name="prazo_entrega" value="${p.prazo_entrega ?? ""}"></label><label>Defesa <input type="date" name="data_defesa" value="${p.data_defesa ?? ""}"></label><label>Origem <input name="origem" value="${p.origem ?? ""}"></label></div>
              ${p.etapa === "perdido" ? html`<label>Motivo da perda <input name="motivo_perda" value="${p.motivo_perda ?? ""}"></label>` : ""}
              <label>Observações <textarea name="observacoes">${p.observacoes ?? ""}</textarea></label>
              <div class="linha entre"><button class="primario">Salvar</button><button type="button" class="discreto perigo" data-acao="excluir" data-confirmar="Excluir este pedido com pagamentos, entregas, revisões e reclamações?">Excluir pedido</button></div>
            </form>

            ${p.resumo_triagem || ficha ? html`<div class="cartao"><h2>Triagem do WhatsApp</h2>
              ${p.resumo_triagem ? html`<p style="white-space:pre-wrap">${p.resumo_triagem}</p>` : ""}
              ${ficha ? html`<details><summary>Ficha completa</summary><table>${Object.entries(ficha.ficha || {}).map(([k, v]) => html`<tr><td class="mudo pequeno">${k.replace(/_/g, " ")}</td><td>${Array.isArray(v) ? v.join(", ") : v}</td></tr>`)}</table>
                ${ficha.arquivos?.length ? html`<p class="pequeno" style="margin-top:8px">Arquivos: ${ficha.arquivos.map((a) => a.nome).join(", ")} (baixe na ficha do cliente)</p>` : ""}</details>` : ""}
            </div>` : ""}

            <div class="cartao"><h2>Anotações e histórico</h2>
              <form class="form" id="nota"><textarea name="texto" placeholder="Ex.: mandei orçamento de R$ 350 com prazo de 5 dias úteis" style="min-height:56px"></textarea><div><button>Anotar</button></div></form>
              <hr><ul class="tempo">${d.historico.map((h) => html`<li class="${h.tipo}"><div><div style="white-space:pre-wrap">${h.texto}</div><div class="quando">${dataHora(h.em)}</div></div></li>`)}</ul>
            </div>
          </div>

          <div class="pilha">
            <div class="cartao"><h2>Pagamentos <span class="mini mudo">${d.pagamentos.length} registro(s)</span></h2>
              ${d.pagamentos.length ? html`<table>${d.pagamentos.map((g) => html`<tr><td>${data(g.pago_em)}</td><td class="num" style="${g.valor_centavos < 0 ? "color:var(--erro)" : ""}">${reais(g.valor_centavos)}</td><td class="mudo">${g.tipo} · ${g.metodo}${g.observacao ? ` · ${g.observacao}` : ""}</td><td><button class="discreto" data-acao="apagar-pagamento" data-id="${g.id}" data-confirmar="Apagar este registro de pagamento?" title="Apagar">✕</button></td></tr>`)}</table>` : html`<p class="vazio">Nenhum pagamento ainda.</p>`}
              <details ${d.pagamentos.length ? "" : cru("open")}><summary>＋ Registrar pagamento</summary>
                <form class="form" id="pagamento"><div class="lado">
                  <label>Valor (R$) <input name="valor" inputmode="decimal" required value="${falta > 0 ? (falta / 100).toFixed(2).replace(".", ",") : ""}"></label>
                  <label>Data <input type="date" name="pago_em" value="${hoje()}"></label></div>
                  <div class="lado"><label>Tipo <select name="tipo"><option value="sinal">sinal</option><option value="parcela">parcela</option><option value="integral" selected>integral</option><option value="reembolso">reembolso (devolução)</option></select></label>
                  <label>Forma <select name="metodo"><option value="pix">Pix</option><option value="cartao">cartão</option><option value="transferencia">transferência</option><option value="boleto">boleto</option><option value="dinheiro">dinheiro</option><option value="outro">outro</option></select></label></div>
                  <label>Observação <input name="observacao" placeholder="nº do comprovante, parcela 1/2…"></label>
                  <div><button class="primario">Registrar</button></div></form></details>
            </div>

            <div class="cartao"><h2>Entregas</h2>
              ${d.entregas.length ? html`<ul class="tempo">${d.entregas.map((x) => html`<li class="entrega"><div><div>${x.descricao}</div>${x.arquivo ? html`<div class="mini mudo">${x.arquivo}</div>` : ""}<div class="quando">${data(x.entregue_em)} <button class="discreto mini" data-acao="apagar-entrega" data-id="${x.id}" data-confirmar="Apagar esta entrega?">apagar</button></div></div></li>`)}</ul>` : html`<p class="vazio">Nada entregue ainda.</p>`}
              <details><summary>＋ Registrar entrega</summary>
                <form class="form" id="entrega"><label>O que foi entregue <input name="descricao" required placeholder="Parecer da banca + arquivo revisado (versão limpa e marcada)"></label>
                  <div class="lado"><label>Data <input type="date" name="entregue_em" value="${hoje()}"></label><label>Arquivo ou link (opcional) <input name="arquivo" placeholder="C:\\...\\parecer.pdf ou link do Drive"></label></div>
                  <div><button class="primario">Registrar entrega</button></div></form></details>
            </div>

            <div class="cartao"><h2>Revisões</h2>
              ${d.revisoes.length ? html`<ul class="tempo">${d.revisoes.map((v) => html`<li class="revisao"><div>
                <div class="linha entre"><span>${v.descricao}</span><span class="etq ${v.status === "concluida" ? "ok" : "alerta"}">${v.status.replace("_", " ")}</span></div>
                <div class="quando">pedida em ${data(v.solicitada_em)}${v.prazo ? ` · prazo ${data(v.prazo)}` : ""}${v.concluida_em ? ` · concluída ${data(v.concluida_em)}` : ""}</div>
                ${v.status !== "concluida" ? html`<div class="linha" style="margin-top:4px">${v.status === "aberta" ? html`<button class="discreto mini" data-acao="revisao" data-id="${v.id}" data-status="em_andamento">começar</button>` : ""}<button class="discreto mini" data-acao="revisao" data-id="${v.id}" data-status="concluida">concluir</button></div>` : ""}
              </div></li>`)}</ul>` : html`<p class="vazio">Nenhuma revisão pedida.</p>`}
              <details><summary>＋ Abrir revisão</summary>
                <form class="form" id="revisao"><label>O que o cliente pediu <textarea name="descricao" required placeholder="Orientador pediu para ajustar as citações do cap. 2…"></textarea></label>
                  <div class="lado"><label>Pedida em <input type="date" name="solicitada_em" value="${hoje()}"></label><label>Prazo <input type="date" name="prazo"></label></div>
                  <div><button class="primario">Abrir revisão</button></div></form></details>
            </div>

            <div class="cartao"><h2>Reclamações</h2>
              ${d.reclamacoes.length ? html`<ul class="tempo">${d.reclamacoes.map((v) => html`<li class="reclamacao"><div>
                <div class="linha entre"><span>${v.descricao}</span><span class="etq ${v.status === "resolvida" ? "ok" : "erro"}">${v.status} · ${v.gravidade}</span></div>
                <div class="quando">aberta em ${data(v.aberta_em)}${v.resolvida_em ? ` · resolvida ${data(v.resolvida_em)}` : ""}</div>
                ${v.resolucao ? html`<div class="pequeno fraco">Resolução: ${v.resolucao}</div>` : ""}
                ${v.status === "aberta" ? html`<form class="form resolver" data-id="${v.id}" style="margin-top:6px"><input name="resolucao" placeholder="Como foi resolvida" required><div><button class="mini">Marcar resolvida</button></div></form>` : html`<button class="discreto mini" data-acao="reabrir" data-id="${v.id}">reabrir</button>`}
              </div></li>`)}</ul>` : html`<p class="vazio">Nenhuma reclamação.</p>`}
              <details><summary>＋ Registrar reclamação</summary>
                <form class="form" id="reclamacao"><label>O que aconteceu <textarea name="descricao" required></textarea></label>
                  <div class="lado"><label>Gravidade <select name="gravidade"><option value="baixa">baixa</option><option value="media" selected>média</option><option value="alta">alta</option></select></label><label>Data <input type="date" name="aberta_em" value="${hoje()}"></label></div>
                  <div><button class="primario">Registrar</button></div></form></details>
            </div>
          </div>
        </div>`,
      montar(el) {
        const recarregar = () => desenhar();
        aoEnviar(el, "#dados", (x) => api("PATCH", `/api/pedidos/${id}`, x), () => { aviso("Salvo"); recarregar(); });
        aoEnviar(el, "#nota", (x) => api("POST", `/api/pedidos/${id}/notas`, x), recarregar);
        aoEnviar(el, "#pagamento", (x) => api("POST", `/api/pedidos/${id}/pagamentos`, x), () => { aviso("Pagamento registrado"); recarregar(); });
        aoEnviar(el, "#entrega", (x) => api("POST", `/api/pedidos/${id}/entregas`, x), () => { aviso("Entrega registrada"); recarregar(); });
        aoEnviar(el, "#revisao", (x) => api("POST", `/api/pedidos/${id}/revisoes`, x), () => { aviso("Revisão aberta"); recarregar(); });
        aoEnviar(el, "#reclamacao", (x) => api("POST", `/api/pedidos/${id}/reclamacoes`, x), () => { aviso("Reclamação registrada"); recarregar(); });
        aoEnviar(el, ".resolver", (x, f) => api("PATCH", `/api/reclamacoes/${f.dataset.id}`, { ...x, status: "resolvida" }), recarregar);
        aoClicar(el, {
          excluir: async () => { await api("DELETE", `/api/pedidos/${id}`); aviso("Pedido excluído"); location.hash = "#/pedidos"; },
          "apagar-pagamento": async (b) => { await api("DELETE", `/api/pagamentos/${b.dataset.id}`); recarregar(); },
          "apagar-entrega": async (b) => { await api("DELETE", `/api/entregas/${b.dataset.id}`); recarregar(); },
          revisao: async (b) => { await api("PATCH", `/api/revisoes/${b.dataset.id}`, { status: b.dataset.status }); recarregar(); },
          reabrir: async (b) => { await api("PATCH", `/api/reclamacoes/${b.dataset.id}`, { status: "aberta" }); recarregar(); },
        });
      },
    };
  },

  // ================================================================ CLIENTES
  async clientes(_, params) {
    const q = params.get("q") ?? "";
    const lista = await get(`/api/clientes${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    return {
      html: html`
        <div class="topo"><h1>Clientes</h1><form class="acoes" id="busca"><input name="q" type="search" value="${q}" placeholder="Nome, telefone, e-mail, curso…" style="width:260px"><button>Buscar</button><a class="botao primario" href="#/pedidos/novo">＋ Novo pedido</a></form></div>
        <div class="cartao tabela">${lista.length ? html`<table><tr><th></th><th>Nome</th><th>WhatsApp</th><th>Curso · Instituição</th><th>Pedidos</th><th>Pago</th><th>Origem</th><th>Atualizado</th></tr>
          ${lista.map((c) => html`<tr class="clicavel" data-ir="#/cliente/${c.id}"><td>${avatar(c.nome, 26)}</td><td><b>${c.nome || "Sem nome"}</b>${c.reclamacoes_abertas ? html` <span class="etq erro">reclamação</span>` : ""}</td><td>${telefone(c.telefone)}</td><td class="fraco">${[c.curso, c.instituicao].filter(Boolean).join(" · ")}</td><td class="num">${c.pedidos}</td><td class="num">${reais(c.pago_centavos)}</td><td class="mudo pequeno">${c.origem ?? ""}</td><td class="mudo pequeno">${relativo(c.atualizado_em)}</td></tr>`)}</table>`
          : html`<p class="vazio">Nenhum cliente${q ? " com essa busca" : " ainda"}.</p>`}</div>`,
      montar(el) {
        el.querySelector("#busca").addEventListener("submit", (e) => { e.preventDefault(); location.hash = `#/clientes?q=${encodeURIComponent(new FormData(e.target).get("q"))}`; });
        el.addEventListener("click", (e) => { const tr = e.target.closest("[data-ir]"); if (tr) location.hash = tr.dataset.ir; });
      },
    };
  },

  async cliente(id) {
    const d = await get(`/api/clientes/${id}`);
    const c = d.cliente, t = d.triagem;
    const whats = await get("/api/whatsapp");
    // Junta a conversa da triagem (arquivo do bot) com as mensagens registradas pelo painel, sem repetir.
    const msgs = d.mensagens.map((m) => ({ quem: m.origem, texto: m.texto || (m.arquivo ? `📎 ${m.arquivo}` : ""), em: m.em }));
    const triagemSo = !msgs.length && t?.linhas?.length;
    let ultimoDia = "";
    const bolhas = (triagemSo ? t.linhas.map((l) => ({ quem: l.quem, texto: l.texto })) : msgs).map((m) => {
      const dia = m.em ? new Date(m.em).toLocaleDateString("pt-BR", { timeZone: FUSO }) : "";
      const selo = dia && dia !== ultimoDia ? html`<div class="selo-dia">${dia}</div>` : "";
      ultimoDia = dia || ultimoDia;
      const nossa = m.quem !== "cliente";
      return html`${selo}<div class="balao ${nossa ? "nossa" : "deles"}">${textoWhats(m.texto)}<div class="meta">${m.quem === "bot" ? "🤖 automática" : m.quem === "kawan" ? "nós" : ""}${m.em ? ` ${hora(m.em)}` : ""}</div></div>`;
    });
    const atendePor = t?.estado === "triagem" ? "bot" : t?.estado === "humano" ? "você" : t?.estado === "concluida" ? "você (triagem concluída)" : null;
    return {
      html: html`
        <div class="topo"><div class="linha">${avatar(c.nome, 40)}<div><h1>${c.nome || "Sem nome"}</h1><p class="mudo pequeno">${telefone(c.telefone)} · cliente desde ${data(c.criado_em)}${c.origem ? ` · ${c.origem}` : ""}</p></div></div>
          <div class="acoes">${c.telefone ? html`<a class="botao" href="#/conversas/${c.telefone}">💬 Abrir conversa</a>` : ""}<a class="botao primario" href="#/pedidos/novo?cliente=${c.id}">＋ Pedido para este cliente</a></div></div>
        <div class="grade g2" style="align-items:start">
          <div class="pilha">
            <div class="cartao"><h2>Pedidos</h2>${d.pedidos.length ? html`<table>${d.pedidos.map((p) => html`<tr class="clicavel" data-ir="#/pedido/${p.id}"><td>#${p.id}</td><td>${p.titulo || p.tipo_trabalho || "–"}</td><td>${seloEtapa(p.etapa)}</td><td class="num">${reais(p.pago_centavos)} / ${reais(p.valor_centavos)}</td></tr>`)}</table>` : html`<p class="vazio">Nenhum pedido.</p>`}</div>
            <div class="cartao"><h2>WhatsApp ${atendePor ? html`<span class="etq ${t.estado === "triagem" ? "info" : ""}">atende: ${atendePor}</span>` : ""}</h2>
              ${bolhas.length ? html`<div class="whats" id="conversa">${bolhas}</div>` : html`<p class="vazio">Nenhuma mensagem registrada.</p>`}
              ${triagemSo ? html`<p class="mini mudo" style="margin-top:6px">Conversa da triagem, lida da ficha do bot.</p>` : ""}
              ${d.rascunhos?.length ? html`<div class="pilha" style="margin-top:10px">${d.rascunhos.map((r) => html`<form class="nota info form rascunho" data-id="${r.id}"><div class="mini"><b>Rascunho de ${r.autor}</b> · ${dataHora(r.criado_em)}</div><textarea name="texto">${r.texto}</textarea>
                <div class="linha"><button class="primario mini" ${whats.conexao === "conectado" ? "" : cru("disabled")}>Enviar</button><button type="button" class="discreto mini" data-acao="descartar" data-id="${r.id}">Descartar</button></div></form>`)}</div>` : ""}
              ${c.telefone ? html`
                <form class="form" id="enviar" style="margin-top:10px"><textarea name="texto" placeholder="${whats.conexao === "conectado" ? "Escreva para o cliente (o bot sai da conversa)" : "Conecte o WhatsApp na aba WhatsApp para enviar daqui"}" style="min-height:56px"></textarea>
                  <div class="linha entre"><button class="primario" ${whats.conexao === "conectado" ? "" : cru("disabled")}>Enviar pelo WhatsApp</button>
                  <span class="linha">${t?.estado === "triagem" ? html`<button type="button" class="discreto" data-acao="assumir">⏸ Pausar o bot nesta conversa</button>` : t ? html`<button type="button" class="discreto" data-acao="devolver" data-confirmar="O bot volta a responder este contato e reabre a triagem. Continuar?">▶ Devolver ao bot</button>` : ""}</span></div></form>` : ""}
              ${t?.esperando ? html`<div class="nota mini" style="margin-top:8px">O bot ainda não respondeu: ${t.esperando}. Ele responde sozinho quando puder, ou você responde agora.</div>` : ""}
              ${t?.audios?.length ? html`<hr><h3>Áudios recebidos</h3><div class="pilha">${t.audios.map((a) => html`<div><span class="mini mudo">${dataHora(a.em)}</span><audio controls preload="none" style="display:block;width:100%" src="/api/arquivo-cliente?caminho=${encodeURIComponent(a.caminho)}"></audio></div>`)}</div>` : ""}
              ${t?.arquivos?.length ? html`<hr><h3>Arquivos recebidos</h3><ul>${t.arquivos.map((a) => html`<li><a href="/api/arquivo-cliente?caminho=${encodeURIComponent(a.caminho)}">${a.nome}</a> <span class="mini mudo">${dataHora(a.em)}</span></li>`)}</ul>` : ""}
            </div>
          </div>
          <div class="pilha">
            <form class="cartao form" id="dados"><h2>Dados</h2>
              <div class="lado"><label>Nome <input name="nome" value="${c.nome ?? ""}"></label><label>WhatsApp <input name="telefone" value="${c.telefone ?? ""}"></label></div>
              <div class="lado"><label>E-mail <input name="email" type="email" value="${c.email ?? ""}"></label><label>Curso <input name="curso" value="${c.curso ?? ""}"></label><label>Instituição <input name="instituicao" value="${c.instituicao ?? ""}"></label></div>
              <label>Origem <input name="origem" value="${c.origem ?? ""}"></label>
              <label>Observações <textarea name="observacoes">${c.observacoes ?? ""}</textarea></label>
              <div class="linha entre"><button class="primario">Salvar</button><button type="button" class="discreto perigo" data-acao="excluir" data-confirmar="Apagar o cliente e TODO o histórico dele no painel (pedidos, pagamentos, mensagens)? Use quando o cliente pedir a exclusão dos dados (LGPD). A ficha e os arquivos em bot-whatsapp/dados precisam ser apagados à mão.">Apagar dados (LGPD)</button></div>
            </form>
            <div class="cartao"><h2>Histórico</h2><ul class="tempo">${d.historico.map((h) => html`<li class="${h.tipo}"><div><div style="white-space:pre-wrap">${h.texto}</div><div class="quando">${dataHora(h.em)}${h.pedido_id ? html` · <a href="#/pedido/${h.pedido_id}">pedido #${h.pedido_id}</a>` : ""}</div></div></li>`)}</ul></div>
          </div>
        </div>`,
      montar(el) {
        const conv = el.querySelector("#conversa"); if (conv) conv.scrollTop = conv.scrollHeight;
        el.addEventListener("click", (e) => { const tr = e.target.closest("[data-ir]"); if (tr) location.hash = tr.dataset.ir; });
        aoEnviar(el, "#dados", (x) => api("PATCH", `/api/clientes/${id}`, x), () => { aviso("Salvo"); desenhar(); });
        aoEnviar(el, ".rascunho", (x, f) => api("POST", `/api/rascunhos/${f.dataset.id}/enviar`, x), () => { aviso("Mensagem enviada"); desenhar(); });
        aoEnviar(el, "#enviar", (x) => api("POST", "/api/whatsapp/enviar", { telefone: c.telefone, texto: x.texto }), () => { aviso("Mensagem enviada"); desenhar(); });
        aoClicar(el, {
          excluir: async () => { await api("DELETE", `/api/clientes/${id}`); aviso("Dados apagados"); location.hash = "#/clientes"; },
          descartar: async (b) => { await api("DELETE", `/api/rascunhos/${b.dataset.id}`); desenhar(); },
          assumir: async () => { await api("POST", "/api/whatsapp/atendimento", { telefone: c.telefone, quem: "humano" }); aviso("O bot parou de responder este contato"); desenhar(); },
          devolver: async () => { await api("POST", "/api/whatsapp/atendimento", { telefone: c.telefone, quem: "triagem" }); aviso("O bot voltou a atender este contato"); desenhar(); },
        });
      },
    };
  },

  // ================================================================ FINANCEIRO
  async financeiro(_, params) {
    const f = await get(`/api/financeiro${params.get("mes") ? `?mes=${params.get("mes")}` : ""}`);
    return {
      html: html`
        <div class="topo"><h1>Financeiro</h1><form class="acoes" id="mes"><input type="month" name="mes" value="${f.mes}"><button>Ver mês</button></form></div>
        <div class="grade g3">
          <div class="cartao"><p class="mudo pequeno">Recebido em ${f.mes.split("-").reverse().join("/")}</p><p class="numero num">${reais(f.total)}</p></div>
          <div class="cartao"><p class="mudo pequeno">Pagamentos no mês</p><p class="numero num">${f.pagamentos.length}</p></div>
          <div class="cartao"><p class="mudo pequeno">A receber (pedidos com saldo)</p><p class="numero num">${reais(f.emAberto.reduce((s, p) => s + Math.max(0, (p.valor_centavos || 0) - (p.pago_centavos || 0)), 0))}</p></div>
        </div>
        <div class="grade g2" style="margin-top:14px;align-items:start">
          <div class="cartao tabela"><h2>Pagamentos do mês</h2>${f.pagamentos.length ? html`<table><tr><th>Data</th><th>Cliente</th><th>Valor</th><th>Tipo</th></tr>${f.pagamentos.map((g) => html`<tr class="clicavel" data-ir="#/pedido/${g.pedido_id}"><td>${data(g.pago_em)}</td><td>${g.cliente_nome ?? "–"}<div class="mini mudo">${g.titulo ?? `pedido #${g.pedido_id}`}</div></td><td class="num">${reais(g.valor_centavos)}</td><td class="mudo pequeno">${g.tipo} · ${g.metodo}</td></tr>`)}</table>` : html`<p class="vazio">Nenhum pagamento neste mês.</p>`}</div>
          <div class="pilha">
            <div class="cartao tabela"><h2>Com saldo a receber</h2>${f.emAberto.length ? html`<table><tr><th>Cliente</th><th>Etapa</th><th>Falta</th></tr>${f.emAberto.map((p) => html`<tr class="clicavel" data-ir="#/pedido/${p.id}"><td>${p.cliente_nome ?? "–"}</td><td>${seloEtapa(p.etapa)}</td><td class="num">${reais((p.valor_centavos || 0) - (p.pago_centavos || 0))}</td></tr>`)}</table>` : html`<p class="vazio">Tudo recebido.</p>`}</div>
            <div class="cartao tabela"><h2>Últimos meses</h2>${f.meses.length ? html`<table>${f.meses.map((m) => html`<tr class="clicavel" data-ir="#/financeiro?mes=${m.mes}"><td>${m.mes.split("-").reverse().join("/")}</td><td class="num">${reais(m.total)}</td><td class="mudo pequeno">${m.n} pagamento(s)</td></tr>`)}</table>` : html`<p class="vazio">Sem histórico.</p>`}</div>
          </div>
        </div>`,
      montar(el) {
        el.querySelector("#mes").addEventListener("submit", (e) => { e.preventDefault(); location.hash = `#/financeiro?mes=${new FormData(e.target).get("mes")}`; });
        el.addEventListener("click", (e) => { const tr = e.target.closest("[data-ir]"); if (tr) location.hash = tr.dataset.ir; });
      },
    };
  },

  // ================================================================ CONVERSAS
  conversas: (tel) => telaConversas(tel, { html, cru, api, get, aviso, aoEnviar, aoClicar, avatar, telefone, textoWhats, hora, dataHora, seloEtapa, rotuloConexao }),

  // ================================================================ WHATSAPP
  async whatsapp() {
    const w = await get("/api/whatsapp");
    const v = w.travas;
    return {
      html: html`
        <div class="topo"><h1>WhatsApp</h1><div class="acoes"><button class="${v.pausado ? "primario" : ""}" data-acao="pausar">${v.pausado ? "▶ Retomar envios" : "⏸ Pausar envios"}</button>${w.ativo ? html`<button data-acao="novo-qr" data-confirmar="Desconectar o aparelho atual e gerar um QR novo?">Gerar novo QR</button>` : ""}</div></div>
        ${v.pausado ? html`<div class="nota" style="margin-bottom:14px"><b>Envios pausados.</b> O bot e o Claude Code não mandam nada. O que você escreve continua saindo.</div>` : ""}
        <div class="grade g2" style="align-items:start">
          <div class="cartao"><h2>Conexão <span class="etq ${w.conexao === "conectado" ? "ok" : w.conexao === "aguardando_qr" ? "info" : "alerta"}">${rotuloConexao(w)}</span></h2>
            ${w.erro ? html`<div class="nota">${w.erro}</div>` : ""}
            ${w.qrSvg ? html`<div class="linha" style="align-items:flex-start;gap:18px"><div class="qr">${cru(w.qrSvg)}</div>
              <ol class="passos"><li>Abra o WhatsApp do <b>número do Socorro TCC</b> (não o seu pessoal).</li><li>Toque em ⋮ ou Configurações → <b>Aparelhos conectados</b>.</li><li><b>Conectar um aparelho</b> e aponte para este QR.</li><li>O QR muda a cada ~20 s; esta tela atualiza sozinha.</li></ol></div>` : ""}
            ${w.conexao === "conectado" ? html`<p>Conectado${w.detalhe ? html` como <code>${w.detalhe.split(":")[0].split("@")[0]}</code>` : ""}. ${w.motor === "desligado" ? "As mensagens são guardadas e você responde." : "O bot faz a triagem de quem chamar."}</p>` : ""}
            ${w.detalhe && w.conexao !== "conectado" ? html`<p class="mudo pequeno">${w.detalhe}</p>` : ""}
            <hr>
            <ul class="pequeno" style="margin:0;padding-left:18px;display:grid;gap:4px">
              <li>🤖 Triagem: <b>${{ roteiro: "roteiro de perguntas (sem IA)", desligado: "desligada (você responde)" }[w.motor] ?? w.motor}</b> · <a href="#/conexoes">trocar em Conexões</a></li>
              <li>${w.dono ? "✅" : "⚠️"} Seu WhatsApp pessoal ${w.dono ? "configurado (recebe resumos e lembretes)" : html`faltando: <code>DONO_WHATSAPP</code> em <code>bot-whatsapp/.env</code>`}</li>
            </ul>
            <div class="nota" style="margin-top:12px">Conexão por QR code não é oficial: use um número só do Socorro TCC. As travas e o "digitando…" reduzem o risco de bloqueio, mas não zeram.</div>
          </div>
          <div class="pilha">
          <div class="cartao"><h2>Esperando você ${w.rascunhos.length ? html`<span class="etq info">${w.rascunhos.length}</span>` : ""}</h2>
            ${w.rascunhos.length ? html`<div class="pilha">${w.rascunhos.map((r) => html`<form class="nota info form rascunho" data-id="${r.id}"><div class="mini"><b>${r.cliente_nome || telefone(r.telefone)}</b> · rascunho de ${r.autor} · ${dataHora(r.criado_em)}</div><textarea name="texto">${r.texto}</textarea>
              <div class="linha"><button class="primario mini" ${w.conexao === "conectado" ? "" : cru("disabled")}>Aprovar e enviar</button><button type="button" class="discreto mini" data-acao="descartar" data-id="${r.id}">Descartar</button>${r.cliente_id ? html`<a class="mini" href="#/cliente/${r.cliente_id}">Ver conversa</a>` : ""}</div></form>`)}</div>`
              : html`<p class="vazio">Nenhum rascunho. No Claude Code, peça: "veja as conversas sem resposta e me sugira respostas".</p>`}
            ${w.esperando.length ? html`<p class="mini mudo" style="margin-top:8px">${w.esperando.length} conversa(s) esperando o bot poder responder: ${w.esperando.map((x) => x.nome || telefone(x.telefone)).join(", ")}.</p>` : ""}</div>
          <div class="cartao"><h2>Últimas conversas</h2>${w.conversas.length ? html`<table>${w.conversas.map((x) => html`<tr class="clicavel" data-ir="#/conversas/${x.telefone}"><td>${avatar(x.nome || x.telefone, 26)}</td><td><b>${x.nome || telefone(x.telefone)}</b><div class="mini mudo">${telefone(x.telefone)}</div></td><td class="num mudo">${x.total} msg</td><td class="mudo pequeno">${relativo(x.ultima)}</td></tr>`)}</table>` : html`<p class="vazio">Nenhuma mensagem ainda.</p>`}
            <p class="mini mudo" style="margin-top:8px">Comandos que continuam valendo no celular: <code>#assumir</code> e <code>#bot</code> dentro da conversa do cliente.</p></div>
          </div>
          <form class="cartao form" id="travas"><h2>Travas de envio <span class="etq ${v.bloqueio ? "alerta" : "ok"}">${v.bloqueio ?? "liberado agora"}</span></h2>
            <p class="pequeno fraco" style="margin-top:-6px">Valem para o bot e para o que o Claude Code envia direto. O que você escreve sai na hora.</p>
            <div class="lado"><label>Envia das <input type="time" name="inicio" value="${v.inicio}" required></label><label>até as <input type="time" name="fim" value="${v.fim}" required></label></div>
            <div class="lado"><label>Mensagens por dia <input type="number" name="porDia" min="1" max="1000" value="${v.porDia}" required></label><label>Automáticas por contato, por dia <input type="number" name="porContato" min="1" max="200" value="${v.porContato}" required></label></div>
            <h3>Primeira mensagem para quem nunca escreveu</h3>
            <div class="lado"><label>Pausa mínima (min) <input type="number" name="intervaloMin" min="5" max="600" value="${v.intervaloMin}" required></label><label>Pausa máxima (min) <input type="number" name="intervaloMax" min="5" max="600" value="${v.intervaloMax}" required></label><label>Por dia <input type="number" name="primeirasPorDia" min="0" max="50" value="${v.primeirasPorDia}" required></label></div>
            <div class="linha entre"><button class="primario mini">Salvar</button><span class="mini mudo">Hoje: ${v.enviadasHoje} enviadas, ${v.primeirasHoje} primeiras mensagens${v.bloqueioPrimeira ? ` · ${v.bloqueioPrimeira}` : ""}</span></div>
          </form>
        </div>`,
      montar(el) {
        el.addEventListener("click", (e) => { const tr = e.target.closest("[data-ir]"); if (tr?.dataset.ir) location.hash = tr.dataset.ir; });
        aoEnviar(el, "#travas", (x) => api("PUT", "/api/whatsapp/travas", x), () => { aviso("Travas salvas"); desenhar(); });
        aoEnviar(el, ".rascunho", (x, f) => api("POST", `/api/rascunhos/${f.dataset.id}/enviar`, x), () => { aviso("Mensagem enviada"); desenhar(); });
        aoClicar(el, { pausar: async () => { await api("PUT", "/api/whatsapp/travas", { pausado: !v.pausado }); aviso(v.pausado ? "Envios retomados" : "Envios pausados"); desenhar(); },
          descartar: async (b) => { await api("DELETE", `/api/rascunhos/${b.dataset.id}`); desenhar(); },
          "novo-qr": async () => { await api("POST", "/api/whatsapp/novo-qr"); aviso("Gerando QR novo…"); setTimeout(desenhar, 1500); } });
      },
    };
  },


  // ================================================================ ÁREA DE TRABALHO DO PEDIDO
  async trabalho(id) {
    if (!id) return escolherPedido("Área de trabalho", "trabalho", "Arquivos, modelos da instituição, checklist e parecer de cada pedido.");
    const [d, t] = await Promise.all([get(`/api/pedidos/${id}`), get(`/api/pedidos/${id}/trabalho`)]);
    const p = d.pedido, c = d.cliente;
    const PASTAS = { cliente: "Do cliente (original, não mexer)", modelos: "Modelo / manual da instituição", trabalho: "Suas versões de trabalho", entregas: "Entregas ao cliente" };
    const tam = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
    const grupos = [...new Set(t.checklist.map((i) => i.grupo))];
    const feitos = t.checklist.filter((i) => i.feito).length;
    const prompt = `Abra o pedido #${p.id} no painel (ferramenta area_de_trabalho) e faça a auditoria no formato de banca do arquivo mais recente da pasta cliente, seguindo a skill auditoria-banca. Registre o parecer no painel e me mostre antes de marcar qualquer entrega.`;
    return {
      html: html`
        <div class="topo"><div class="linha">${avatar(c.nome, 40)}<div><h1>Área de trabalho · ${c.nome || "Cliente"}</h1>
          <p class="mudo pequeno">Pedido #${p.id} · ${p.titulo || p.tipo_trabalho || "sem título"} · ${c.instituicao || "instituição não informada"} · ${seloEtapa(p.etapa)}</p></div></div>
          <div class="acoes"><a class="botao" href="#/pedido/${p.id}">Voltar ao pedido</a><a class="botao" href="#/fontes/${p.id}">📚 Fontes</a><a class="botao" href="#/escrita?pedido=${p.id}">✍️ Auxiliar de escrita</a><button data-acao="abrir-pasta">📂 Abrir pasta</button></div></div>
        <div class="nota info" style="margin-bottom:14px">Pasta no seu computador: <code>${t.pasta}</code><br>
          <b>Com o Claude Code</b> aberto na pasta do painel, peça por exemplo: <i>"${prompt}"</i> <button class="mini" data-acao="copiar" data-texto="${prompt}">Copiar pedido</button></div>
        <div class="grade g2" style="align-items:start">
          <div class="pilha">
            <div class="cartao"><h2>Arquivos</h2>
              ${Object.entries(PASTAS).map(([k, nome]) => {
                const arqs = t.arquivos.filter((a) => a.pasta === k);
                return html`<h3 style="margin:10px 0 4px">${nome} <span class="mini mudo">${k}\\</span></h3>
                  ${arqs.length ? html`<table>${arqs.map((a) => html`<tr><td><a href="/api/pedidos/${p.id}/arquivos/${k}/${encodeURIComponent(a.nome)}" target="_blank" rel="noreferrer">${a.nome}</a></td><td class="mini mudo">${tam(a.tamanho)}</td><td class="mini mudo">${dataHora(a.modificado)}</td><td><a class="mini" href="/api/pedidos/${p.id}/arquivos/${k}/${encodeURIComponent(a.nome)}?baixar=1">baixar</a></td></tr>`)}</table>` : html`<p class="vazio" style="padding:2px 0">vazio</p>`}`;
              })}
              <hr><form class="form" id="subir"><div class="lado"><label>Enviar para <select name="pasta">${Object.entries(PASTAS).map(([k, n]) => html`<option value="${k}" ${k === "trabalho" ? cru("selected") : ""}>${n}</option>`)}</select></label><label>Arquivo <input type="file" name="arquivo" required></label></div><div><button>Enviar arquivo</button></div></form>
              <p class="mini mudo">Nome repetido vira "(2)": nenhuma versão é sobrescrita.</p>
            </div>
            <div class="cartao"><h2>Modelos da instituição</h2>
              ${!t.materiaisInstalados ? html`<div class="nota">A biblioteca não está em <code>materiais/</code>. Veja o README.</div>` : ""}
              ${t.modelosSugeridos.length ? html`<table>${t.modelosSugeridos.map((m) => html`<tr><td><b>${m.instituicao}</b> · ${m.titulo}<div class="mini mudo">${m.tipo} · ${m.formato} · ${m.atualizacao}</div></td><td>${m.arquivo ? html`<button class="mini" data-acao="usar-modelo" data-arquivo="${m.arquivo}">Copiar para o pedido</button>` : html`<a class="mini" href="${m.link}" target="_blank" rel="noreferrer">abrir site</a>`}</td></tr>`)}</table>` : html`<p class="vazio">Nada da instituição do cliente na biblioteca.</p>`}
              <form class="form" id="busca-modelo" style="margin-top:8px"><div class="linha"><input name="q" placeholder="Buscar outra instituição (UFPR, USP…)" style="flex:1"><button>Buscar</button></div></form><div id="res-modelos"></div>
              <details style="margin-top:10px"><summary>Revistas (para artigo)</summary><form class="form" id="busca-revista"><div class="linha"><input name="q" placeholder="Área, norma ou nome" style="flex:1"><button>Buscar</button></div></form><div id="res-revistas"></div></details>
            </div>
          </div>
          <div class="pilha">
            <div class="cartao"><h2>Checklist <span class="mini mudo">${feitos}/${t.checklist.length}</span></h2>
              <div class="barra" style="margin-bottom:10px"><span style="width:${t.checklist.length ? Math.round((feitos / t.checklist.length) * 100) : 0}%"></span></div>
              ${grupos.map((g) => html`<h3 style="margin:10px 0 4px">${g}</h3>${t.checklist.filter((i) => i.grupo === g).map((i) => html`<label class="check" style="padding:3px 0"><input type="checkbox" data-item="${i.id}" ${i.feito ? cru("checked") : ""}> <span style="${i.feito ? "text-decoration:line-through;color:var(--tinta-3)" : ""}">${i.texto}</span></label>${i.observacao ? html`<div class="mini mudo" style="margin-left:22px">${i.observacao}</div>` : ""}`)}`)}
              <form class="form" id="item" style="margin-top:10px"><div class="linha"><input name="texto" placeholder="Novo item (pedido do orientador…)" style="flex:1"><button>Adicionar</button></div></form>
            </div>
            <div class="cartao"><h2>Pareceres (formato banca)</h2>
              ${t.pareceres.length ? html`<table>${t.pareceres.map((x) => html`<tr><td>v${x.versao}</td><td class="num"><b>${String(x.nota_final.toFixed(1)).replace(".", ",")}</b></td><td class="mini mudo">${x.autor} · ${dataHora(x.criado_em)}${x.arquivo_avaliado ? html`<br>${x.arquivo_avaliado}` : ""}</td><td><a class="mini" href="/parecer/${x.id}" target="_blank" rel="noreferrer">abrir / PDF</a> <button class="discreto mini" data-acao="apagar-parecer" data-id="${x.id}" data-confirmar="Apagar este parecer?">✕</button></td></tr>`)}</table>` : html`<p class="vazio">Nenhum parecer ainda. O Claude Code pode registrar pela ferramenta registrar_parecer, ou preencha abaixo.</p>`}
              <details><summary>＋ Parecer à mão</summary>
                <form class="form" id="parecer"><label>Arquivo avaliado <input name="arquivo_avaliado"></label>
                  <table>${["Problema e objetivos", "Fundamentação teórica", "Metodologia", "Resultados e discussão", "Conclusão", "Escrita e clareza", "Normas (ABNT) e formatação"].map((n, i) => html`<tr><td>${n}</td><td style="width:80px"><input name="n${i}" inputmode="decimal" placeholder="0-10"></td><td><input name="c${i}" placeholder="comentário"></td></tr>`)}</table>
                  <label>Parecer geral <textarea name="resumo"></textarea></label>
                  <label>Correções (uma por linha: prioridade | onde | o que corrigir) <textarea name="correcoes" placeholder="alta | p. 12, cap. 2 | citação direta sem página"></textarea></label>
                  <div><button class="primario">Registrar parecer</button></div></form></details>
            </div>
          </div>
        </div>`,
      montar(el) {
        const r = () => desenhar();
        const CRIT = ["Problema e objetivos", "Fundamentação teórica", "Metodologia", "Resultados e discussão", "Conclusão", "Escrita e clareza", "Normas (ABNT) e formatação"];
        el.querySelectorAll("[data-item]").forEach((cb) => cb.addEventListener("change", async () => { try { await api("PATCH", `/api/checklist/${cb.dataset.item}`, { feito: cb.checked }); r(); } catch (e) { aviso(e.message, true); } }));
        aoEnviar(el, "#item", (x) => api("POST", `/api/pedidos/${id}/checklist`, { grupo: "Outros", texto: x.texto }), r);
        aoEnviar(el, "#subir", async (x, f) => {
          const arq = f.querySelector('input[type="file"]').files[0];
          aviso(`Enviando ${arq.name}…`);
          return api("POST", `/api/pedidos/${id}/arquivos?pasta=${x.pasta}&nome=${encodeURIComponent(arq.name)}`, arq, { "content-type": "application/octet-stream" });
        }, () => { aviso("Arquivo salvo"); r(); });
        aoEnviar(el, "#parecer", (x) => api("POST", `/api/pedidos/${id}/pareceres`, {
          arquivo_avaliado: x.arquivo_avaliado, resumo: x.resumo,
          criterios: CRIT.map((nome, i) => ({ nome, nota: Number(String(x[`n${i}`]).replace(",", ".")), comentario: x[`c${i}`] })).filter((c) => x[`n${CRIT.indexOf(c.nome)}`] !== "" && Number.isFinite(c.nota)),
          correcoes: String(x.correcoes || "").split("\n").map((l) => l.split("|").map((s) => s.trim())).filter((l) => l.some(Boolean)).map(([pr, local, problema]) => ({ prioridade: ({ alta: "alta", media: "media", "média": "media", baixa: "baixa" })[(pr || "").toLowerCase()] ?? "media", local, problema: problema ?? local ?? pr })),
        }), () => { aviso("Parecer registrado"); r(); });
        const listaModelos = (ms) => html`<table>${ms.map((m) => html`<tr><td><b>${m.instituicao}</b> · ${m.titulo}<div class="mini mudo">${m.tipo} · ${m.formato}</div></td><td>${m.arquivo ? html`<button class="mini" data-acao="usar-modelo" data-arquivo="${m.arquivo}">Copiar para o pedido</button>` : html`<a class="mini" href="${m.link}" target="_blank" rel="noreferrer">abrir site</a>`}</td></tr>`)}</table>`.s;
        aoEnviar(el, "#busca-modelo", async (x) => { const ms = await get(`/api/modelos?q=${encodeURIComponent(x.q)}`); el.querySelector("#res-modelos").innerHTML = ms.length ? listaModelos(ms) : '<p class="vazio">Nada encontrado.</p>'; });
        aoEnviar(el, "#busca-revista", async (x) => {
          const rs = await get(`/api/revistas?q=${encodeURIComponent(x.q)}`);
          el.querySelector("#res-revistas").innerHTML = rs.length ? html`<table>${rs.map((v) => html`<tr><td><b>${v["Revista"]}</b><div class="mini mudo">${v["Área"]} · ${v["Norma"]} · ${v["Tamanho"]} · graduando: ${v["Aceita graduando?"]}</div>${v["Alerta"] ? html`<div class="mini" style="color:var(--alerta)">${v["Alerta"]}</div>` : ""}</td><td>${v["Link (diretrizes/submissão)"] ? html`<a class="mini" href="${v["Link (diretrizes/submissão)"]}" target="_blank" rel="noreferrer">diretrizes</a>` : ""}</td></tr>`)}</table>`.s : '<p class="vazio">Nada encontrado.</p>';
        });
        aoClicar(el, {
          "abrir-pasta": async () => { await api("POST", `/api/pedidos/${id}/abrir-pasta`); aviso("Abrindo a pasta…"); },
          "usar-modelo": async (b) => { await api("POST", `/api/pedidos/${id}/modelos`, { arquivo: b.dataset.arquivo }); aviso("Modelo copiado para a pasta modelos"); r(); },
          "apagar-parecer": async (b) => { await api("DELETE", `/api/pareceres/${b.dataset.id}`); r(); },
          copiar: async (b) => { await navigator.clipboard.writeText(b.dataset.texto); aviso("Copiado"); },
        });
      },
    };
  },

  // ================================================================ AUXILIAR DE ESCRITA (public/escrita.js)
  escrita: (_, params) => telaEscrita(params, { html, cru, api, get, aviso }),

  // ================================================================ MEDIDOR DE IA (public/medidor.js), avulso
  medidor: () => telaMedidor({ html, cru, api, get, aviso, aoEnviar, dataHora, desenhar }),

  // ================================================================ FONTES: checagem e pesquisa
  async fontes(id) {
    if (!id) return escolherPedido("Fontes e referências", "fontes", "Checar as referências do trabalho e pesquisar fontes confiáveis para sugerir.");
    const [d, f] = await Promise.all([get(`/api/pedidos/${id}`), get(`/api/pedidos/${id}/fontes`)]);
    const p = d.pedido, c = d.cliente;
    const ch = f.ultimaChecagem;
    const STATUS = { encontrada: ["ok", "encontrada"], divergente: ["alerta", "divergente"], nao_encontrada: ["erro", "não encontrada"], nao_consultada: ["", "não consultada"] };
    const prompt = `No pedido #${p.id}, use checar_referencias no arquivo mais recente da pasta trabalho (ou cliente) e me mostre as referências divergentes e não encontradas. Depois pesquise fontes confiáveis sobre o tema com pesquisar_fontes e me sugira até 5, sem separar nada antes do meu ok. Siga a skill checagem-fontes.`;
    const filtroAtual = sessionStorage.getItem(`fontes-filtro-${id}`) || "todas";
    const refs = ch ? ch.referencias.filter((r) => filtroAtual === "todas" || (filtroAtual === "avisos" ? r.avisos.length : r.status === filtroAtual)) : [];
    return {
      html: html`
        <div class="topo"><div class="linha">${avatar(c.nome, 40)}<div><h1>Fontes · ${c.nome || "Cliente"}</h1>
          <p class="mudo pequeno">Pedido #${p.id} · ${p.titulo || p.tipo_trabalho || "sem título"} · ${c.instituicao || "instituição não informada"}</p></div></div>
          <div class="acoes"><a class="botao" href="#/trabalho/${p.id}">Voltar à área de trabalho</a></div></div>
        <div class="nota info" style="margin-bottom:14px">As referências são conferidas no Crossref, OpenAlex (inclui SciELO e DOAJ) e Open Library. O Google Acadêmico abre no seu navegador pelo link de cada item. Nada aqui é inventado: o que a base não tem fica "não encontrada" para você pedir o comprovante ao cliente.<br>
          <b>Com o Claude Code:</b> <i>"${prompt}"</i> <button class="mini" data-acao="copiar" data-texto="${prompt}">Copiar pedido</button></div>
        <div class="grade g2" style="align-items:start">
          <div class="pilha">
            <div class="cartao"><h2>Checar referências do trabalho</h2>
              <form class="form" id="checar">
                ${f.arquivosLegiveis.length ? html`<label>Ler do arquivo <select name="arquivo"><option value="">(colar a lista abaixo)</option>${f.arquivosLegiveis.map((a) => html`<option value="${a.pasta}|${a.nome}">${a.pasta}\\${a.nome}</option>`)}</select>
                  <span class="mini mudo">Lê a seção REFERÊNCIAS do .docx e cruza com as citações do texto.</span></label>` : html`<p class="mini mudo">Suba o trabalho em .docx na área de trabalho para ler direto do arquivo.</p>`}
                <label>Ou cole a lista (uma referência por parágrafo) <textarea name="texto" rows="6" placeholder="SILVA, João. Título do livro. São Paulo: Atlas, 2019."></textarea></label>
                <details><summary class="mini">Colar também o texto do trabalho (para cruzar citações)</summary><textarea name="corpo" rows="5" placeholder="Texto com as citações (SILVA, 2019)…"></textarea></details>
                <div><button class="primario">Checar</button> <span class="mini mudo">Pode levar um minuto com listas grandes.</span></div>
              </form>
            </div>
            ${ch ? html`<div class="cartao"><h2>Resultado <span class="mini mudo">${ch.origem} · ${dataHora(ch.checadoEm)} · ${ch.autor}</span></h2>
              <div class="linha" style="flex-wrap:wrap;gap:6px;margin-bottom:10px">
                ${[["todas", `todas (${ch.totais.referencias})`, ""], ["encontrada", `encontradas (${ch.totais.encontradas})`, "ok"], ["divergente", `divergentes (${ch.totais.divergentes})`, "alerta"], ["nao_encontrada", `não encontradas (${ch.totais.naoEncontradas})`, "erro"], ["avisos", `com avisos ABNT (${ch.totais.comAvisos})`, "info"]].map(([k, n, cor]) => html`<button class="mini ${filtroAtual === k ? "primario" : ""}" data-acao="filtro" data-filtro="${k}">${filtroAtual === k ? n : html`<span class="etq ${cor}" style="background:none;padding:0">${n}</span>`}</button>`)}
                ${ch.totais.naoConsultadas ? html`<span class="etq alerta">${ch.totais.naoConsultadas} sem consulta: as bases não responderam, cheque de novo</span>` : ""}
                ${ch.totais.retratadas ? html`<span class="etq erro">${ch.totais.retratadas} retratada(s)!</span>` : ""}
              </div>
              ${refs.length ? refs.map((r) => html`<div style="border-top:1px solid var(--linha);padding:10px 0">
                <div class="linha entre" style="align-items:start;gap:8px"><div><span class="mini mudo">${r.ordem}.</span> ${r.texto}</div><span class="etq ${STATUS[r.status][0]}">${STATUS[r.status][1]}</span></div>
                ${r.observacao ? html`<div class="mini" style="color:var(--erro);margin-top:4px">${r.observacao}</div>` : ""}
                ${r.diferencas.length ? html`<ul class="mini" style="margin:4px 0 0 18px;color:var(--alerta)">${r.diferencas.map((x) => html`<li>${x}</li>`)}</ul>` : ""}
                ${r.avisos.length ? html`<ul class="mini" style="margin:4px 0 0 18px">${r.avisos.map((a) => html`<li>ABNT ${a.regra}: ${a.texto}</li>`)}</ul>` : ""}
                ${r.abnt ? html`<div class="mini" style="margin-top:6px;background:var(--rebaixo);padding:6px 8px;border-radius:8px"><span class="mudo">Como a base registra (ABNT):</span><br>${abntHtml(r.abnt)} ${seloConf(r.confiabilidade)}</div>` : ""}
                <div class="mini" style="margin-top:4px">${r.obra?.doi ? html`<a href="https://doi.org/${r.obra.doi}" target="_blank" rel="noreferrer">abrir DOI</a> · ` : r.obra?.url ? html`<a href="${r.obra.url}" target="_blank" rel="noreferrer">abrir</a> · ` : ""}<a href="${r.linkScholar}" target="_blank" rel="noreferrer">Ver no Google Acadêmico ↗</a></div>
              </div>`) : html`<p class="vazio">Nada neste filtro.</p>`}
              ${ch.citacoes ? html`<h3 style="margin-top:14px">Citações × referências <span class="mini mudo">${ch.citacoes.totalCitacoes} citações no texto</span></h3>
                ${ch.citacoes.semReferencia.length ? html`<p class="pequeno"><b>Citadas no texto, mas fora da lista:</b></p><ul class="mini" style="margin-left:18px">${ch.citacoes.semReferencia.map((x) => html`<li>${x.autor}, ${x.ano} <span class="mudo">${x.trecho}</span></li>`)}</ul>` : html`<p class="mini mudo">Toda citação encontrada tem referência.</p>`}
                ${ch.citacoes.naoCitadas.length ? html`<p class="pequeno"><b>Na lista, mas não achei citação no texto:</b></p><ul class="mini" style="margin-left:18px">${ch.citacoes.naoCitadas.map((x) => html`<li>${x}</li>`)}</ul>` : ""}
                ${ch.citacoes.diretasSemPagina.length ? html`<p class="pequeno"><b>Citação direta sem página:</b></p><ul class="mini" style="margin-left:18px">${ch.citacoes.diretasSemPagina.map((x) => html`<li>${x}</li>`)}</ul>` : ""}
                <p class="mini mudo">Conferência automática por sobrenome e ano: confira os casos apontados no texto.</p>` : ""}
            </div>` : ""}
          </div>
          <div class="pilha">
            <div class="cartao"><h2>Pesquisar fontes para sugerir</h2>
              <form class="form" id="pesquisar">
                <label>Tema ou palavras-chave <input name="q" required placeholder="evasão escolar ensino médio" value="${sessionStorage.getItem(`fontes-q-${id}`) ?? (p.titulo || "")}"></label>
                <div class="lado"><label>De (ano) <input name="anoMin" inputmode="numeric" placeholder="${new Date().getFullYear() - 10}"></label><label>Até <input name="anoMax" inputmode="numeric"></label></div>
                <div class="lado"><label>Idioma <select name="idioma"><option value="">qualquer</option><option value="pt">português</option><option value="en">inglês</option><option value="es">espanhol</option></select></label>
                  <label>Tipo <select name="tipo"><option value="">qualquer</option><option value="artigo">artigo</option><option value="livro">livro / capítulo</option><option value="tese">tese / dissertação</option></select></label></div>
                <label class="check"><input type="checkbox" name="aberto" value="1"> Só acesso aberto (o cliente consegue ler de graça)</label>
                <div><button class="primario">Pesquisar</button></div>
              </form>
              <div id="res-pesquisa"></div>
            </div>
            <div class="cartao"><h2>Separadas para o cliente <span class="mini mudo">${f.sugeridas.length}</span></h2>
              ${f.sugeridas.length ? f.sugeridas.map((s) => html`<div style="border-top:1px solid var(--linha);padding:8px 0">
                <div class="mini">${abntHtml(s.abnt)} ${seloConf(s.confiabilidade)}</div>
                <form class="form nota-sugerida linha" data-id="${s.id}" style="margin-top:4px"><input name="nota" value="${s.nota ?? ""}" placeholder="Por que ler (vai para o cliente)" style="flex:1"><button class="mini">Salvar</button><button type="button" class="discreto mini perigo" data-acao="tirar" data-id="${s.id}">✕</button></form>
              </div>`) : html`<p class="vazio">Nenhuma ainda. Pesquise ao lado e clique em "Separar".</p>`}
              ${f.sugeridas.length ? html`<div style="margin-top:10px"><button class="primario" data-acao="gerar-doc">Gerar lista de leituras (.docx)</button> <span class="mini mudo">vai para entregas\\, sem enviar ao cliente</span></div><div id="doc-gerado"></div>` : ""}
            </div>
          </div>
        </div>`,
      montar(el) {
        const r = () => desenhar();
        aoEnviar(el, "#checar", (x) => {
          const [pasta, ...nome] = String(x.arquivo || "").split("|");
          aviso("Checando nas bases… pode levar um minuto.");
          return api("POST", `/api/pedidos/${id}/fontes/checar`, { texto: x.texto, corpo: x.corpo, arquivo: x.texto?.trim() || !x.arquivo ? null : { pasta, nome: nome.join("|") } });
        }, (res) => { aviso(`${res.totais.referencias} referências checadas`); sessionStorage.setItem(`fontes-filtro-${id}`, "todas"); r(); });
        aoEnviar(el, "#pesquisar", async (x) => {
          sessionStorage.setItem(`fontes-q-${id}`, x.q);
          const q = new URLSearchParams(Object.entries(x).filter(([, v]) => v));
          const res = await get(`/api/fontes/pesquisar?${q}`);
          el.querySelector("#res-pesquisa").innerHTML = html`
            <p class="mini" style="margin-top:10px">${res.resultados.length} resultados, dos mais confiáveis para os menos. <a href="${res.linkScholar}" target="_blank" rel="noreferrer">Ver esta busca no Google Acadêmico ↗</a></p>
            ${res.avisos.map((a) => html`<div class="nota mini">${a}</div>`)}
            ${res.resultados.map((o) => html`<div style="border-top:1px solid var(--linha);padding:8px 0">
              <div class="mini">${abntHtml(o.abnt)}</div>
              <div class="mini mudo" style="margin-top:3px">${seloConf(o.confiabilidade)} ${o.confiabilidade.motivos.join(" · ")}</div>
              <div class="mini" style="margin-top:3px">${o.obra.doi ? html`<a href="https://doi.org/${o.obra.doi}" target="_blank" rel="noreferrer">abrir</a> · ` : o.obra.url ? html`<a href="${o.obra.url}" target="_blank" rel="noreferrer">abrir</a> · ` : ""}<a href="${o.linkScholar}" target="_blank" rel="noreferrer">Google Acadêmico ↗</a>
                · <button class="mini" data-acao="separar" data-doi="${o.obra.doi ?? ""}" data-openalex="${o.obra.openalexId ?? ""}" data-isbn="${o.obra.isbn ?? ""}">Separar para o cliente</button></div>
            </div>`)}`.s;
        });
        aoEnviar(el, ".nota-sugerida", (x, form) => api("PATCH", `/api/fontes/sugeridas/${form.dataset.id}`, { nota: x.nota }), () => aviso("Salvo"));
        aoClicar(el, {
          filtro: async (b) => { sessionStorage.setItem(`fontes-filtro-${id}`, b.dataset.filtro); r(); },
          separar: async (b) => { await api("POST", `/api/pedidos/${id}/fontes/sugeridas`, { doi: b.dataset.doi, openalex: b.dataset.openalex, isbn: b.dataset.isbn }); aviso("Fonte separada"); b.textContent = "✓ separada"; setTimeout(r, 600); },
          tirar: async (b) => { await api("DELETE", `/api/fontes/sugeridas/${b.dataset.id}`); r(); },
          "gerar-doc": async () => {
            const g = await api("POST", `/api/pedidos/${id}/fontes/documento`);
            el.querySelector("#doc-gerado").innerHTML = html`<div class="nota" style="margin-top:8px">Lista salva em <a href="/api/pedidos/${id}/arquivos/entregas/${encodeURIComponent(g.nome)}?baixar=1">entregas\\${g.nome}</a> com ${g.fontes} fontes. Confira antes de mandar ao cliente.</div>`.s;
          },
          copiar: async (b) => { await navigator.clipboard.writeText(b.dataset.texto); aviso("Copiado"); },
        });
      },
    };
  },

  // ================================================================ CONEXÕES (triagem, fontes, medidor, Claude Code)
  async conexoes() {
    const c = await get("/api/conexoes");
    const MODOS = [["roteiro", "Roteiro (sem IA)", "Perguntas fixas, uma por vez, dentro das travas. Funciona com o Claude Code fechado."], ["desligado", "Desligado", "O bot só guarda as mensagens; você responde, sozinho ou com rascunhos do Claude Code."]];
    return {
      html: html`
        <div class="topo"><h1>Conexões</h1></div>
        <div class="cartao"><h2>Quem faz a triagem no WhatsApp</h2>
          <div class="grade g2">${MODOS.map(([v, n, d]) => html`<label class="cartao" style="cursor:pointer;${c.atendente === v ? "border-color:var(--acao);background:var(--acao-suave)" : ""}"><span class="check"><input type="radio" name="modo" value="${v}" ${c.atendente === v ? cru("checked") : ""}> <b>${n}</b></span><span class="mini mudo">${d}</span></label>`)}</div>
        </div>
        <form class="cartao form" id="cfg-fontes" style="margin-top:14px"><h2>Bases de fontes (Crossref e OpenAlex)</h2>
          <p class="pequeno fraco" style="margin-top:-6px">Funcionam sem cadastro. Com um e-mail de contato, o Crossref e o OpenAlex põem as consultas numa fila mais rápida. O Google Acadêmico não tem API: ele abre no navegador pelos links da tela Fontes.</p>
          <div class="lado"><label>E-mail de contato (opcional) <input name="email" type="email" value="${c.fontes?.email ?? ""}" placeholder="contato@exemplo.com"></label>
            <label>Chave do OpenAlex (opcional) <input name="chaveOpenalex" type="password" autocomplete="off" placeholder="${c.fontes?.chaveOpenalex ? `${c.fontes.chaveOpenalex} (deixe vazio para manter)` : "só se você criou uma em openalex.org"}"></label></div>
          <div><button class="primario mini">Salvar</button></div>
        </form>
        <form class="cartao form" id="cfg-detector" style="margin-top:14px"><h2>Medidor de IA <span class="etq ${c.detector.status === "pronto" ? "ok" : c.detector.status === "erro" ? "erro" : ""}">${c.detector.status}</span></h2>
          <p class="pequeno fraco" style="margin-top:-6px">O medidor de IA roda no seu computador com Python (Binoculars). Na primeira vez: instale o Python 3.10+ e rode <code>pip install -r detector-ia/requirements.txt</code>; na primeira medição ele baixa uns 6 GB de modelos. Depois de 15 minutos parado ele fecha sozinho.</p>
          ${c.detector.status === "erro" ? html`<div class="nota erro mini">${c.detector.mensagem}</div>` : ""}
          <label>Comando do Python <input name="python" value="${c.detector.python}" placeholder="python, py ou C:\\...\\python.exe"></label>
          <div class="linha"><button class="primario mini">Salvar</button>${c.detector.status === "pronto" ? html`<button type="button" class="mini" data-acao="parar-detector">Fechar o detector agora</button>` : ""}</div>
        </form>
        <div class="cartao" style="margin-top:14px"><h2>Claude Code</h2>
          <p class="pequeno">O Claude Code conversa com o painel pelo conector MCP (já configurado no <code>.mcp.json</code> do repositório). Ele precisa de uma chave: crie abaixo e ela é salva em <code>${c.arquivoChave}</code>, onde o conector lê sozinho.</p>
          <div class="nota mini">Use o Claude Code com você presente: peça "veja as conversas sem resposta e me sugira respostas" ou "faça a auditoria do pedido 12". Deixar a assinatura do Claude respondendo clientes sozinha 24 h não é permitido pelos termos da Anthropic; com ele fechado, quem responde é o roteiro acima.</div>
          ${c.chaves.length ? html`<table style="margin-top:8px">${c.chaves.map((k) => html`<tr><td>${k.nome}</td><td><code>${k.prefixo}…</code></td><td class="mini mudo">${k.ativa ? `${k.chamadas} chamadas${k.ultimo_uso_em ? ` · último uso ${relativo(k.ultimo_uso_em)}` : ""}` : "revogada"}</td><td>${k.ativa ? html`<button class="discreto mini perigo" data-acao="revogar" data-id="${k.id}" data-confirmar="Revogar esta chave?">Revogar</button>` : ""}</td></tr>`)}</table>` : ""}
          <div style="margin-top:10px"><button class="primario" data-acao="nova-chave">Criar chave para o Claude Code</button></div>
          <div id="chave-nova"></div>
        </div>`,
      montar(el) {
        el.querySelectorAll('input[name="modo"]').forEach((r) => r.addEventListener("change", async () => { try { await api("PUT", "/api/conexoes/atendente", { modo: r.value }); aviso("Triagem atualizada"); } catch (e) { aviso(e.message, true); } desenhar(); }));
        aoEnviar(el, "#cfg-fontes", (x) => api("PUT", "/api/conexoes/fontes", x), () => { aviso("Salvo"); desenhar(); });
        aoEnviar(el, "#cfg-detector", (x) => api("PUT", "/api/ia/detector", x), () => { aviso("Salvo"); desenhar(); });
        aoClicar(el, {
          "parar-detector": async () => { await api("POST", "/api/ia/detector/parar"); desenhar(); },
          revogar: async (b) => { await api("DELETE", `/api/conexoes/chaves/${b.dataset.id}`); desenhar(); },
          "nova-chave": async () => {
            const r = await api("POST", "/api/conexoes/chaves", { nome: "Claude Code" });
            el.querySelector("#chave-nova").innerHTML = html`<div class="nota" style="margin-top:10px">Chave criada e salva em <code>${r.arquivo}</code>. Reinicie o Claude Code para o conector pegar. Ela não aparece de novo aqui.</div>`.s;
          },
        });
      },
    };
  },

  // ================================================================ AGENDA DE POSTS
  async agenda() {
    const [posts, redes] = await Promise.all([get("/api/posts"), get("/api/redes")]);
    const conectadas = new Set(redes.contas.map((c) => c.plataforma));
    const NOME = { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube Shorts" };
    const STATUS = { rascunho: ["", "rascunho"], agendado: ["info", "agendado"], publicando: ["info", "publicando…"], processando: ["info", "processando"], publicado: ["ok", "publicado"], parcial: ["alerta", "parcial"], pendente_manual: ["alerta", "publicar à mão"] };
    const midia = (p) => {
      if (!p.midia_caminho) return p.midia_url ? html`<a class="mini" href="${p.midia_url}" target="_blank" rel="noreferrer">mídia (URL)</a>` : "";
      const u = `/midia/${encodeURIComponent(p.midia_caminho)}`;
      return /\.(mp4|mov|m4v|webm)$/i.test(p.midia_caminho) ? html`<video class="miniatura" src="${u}" controls preload="metadata"></video>` : html`<img class="miniatura" src="${u}" alt="">`;
    };
    return {
      html: html`
        <div class="topo"><h1>Agenda de posts</h1></div>
        <div class="grade g2" style="align-items:start">
          <form class="cartao form" id="novo-post"><h2>Novo post</h2>
            <label>Título (só para você; no YouTube vira o título do vídeo) <input name="titulo" required placeholder="Reel B · página em branco"></label>
            <label>Legenda <textarea name="legenda" placeholder="Travou na página em branco? Você escreve, a gente orienta. Chama no WhatsApp: link na bio."></textarea></label>
            <div><span class="pequeno fraco">Redes</span><div class="linha" style="margin-top:4px">${["instagram", "tiktok", "youtube"].map((p) => html`<label class="check"><input type="checkbox" name="plataformas[]" value="${p}" ${p === "instagram" ? cru("checked") : ""}> ${NOME[p]} ${conectadas.has(p) ? "" : html`<span class="mini mudo">(à mão)</span>`}</label>`)}</div></div>
            <label>Arquivo (vídeo MP4/MOV ou imagem JPEG) <input type="file" name="arquivo" accept="video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp"></label>
            <details><summary>URL pública da mídia (opcional)</summary><label>Necessária para imagens no Instagram <input name="midia_url" placeholder="https://…/imagem.jpg"></label></details>
            <label>Publicar em <input type="datetime-local" name="agendado_para"></label>
            <p class="mini mudo">Sem data, fica como rascunho. Na hora marcada o painel publica nas redes conectadas; nas outras, você recebe um lembrete${redes.contas.length ? "" : " (nenhuma rede conectada ainda: tudo vira lembrete)"}.</p>
            <div><button class="primario">Salvar post</button></div>
          </form>
          <div class="cartao"><h2>Como funciona</h2><ul class="pequeno" style="margin:0;padding-left:18px;display:grid;gap:6px">
            <li><b>Instagram</b>: Reels sobem direto do computador. Imagem só por URL pública (regra da Meta).</li>
            <li><b>TikTok</b>: ${redes.tiktokModo === "rascunho" ? "o vídeo vai para a caixa de entrada do app do TikTok e você finaliza lá (som, capa) e publica." : "publica direto; enquanto o app não for auditado pelo TikTok, o vídeo fica privado."}</li>
            <li><b>YouTube Shorts</b>: vídeo vertical de até 3 min. Enquanto o projeto não for auditado pelo Google, o vídeo fica privado e você troca para público no YouTube Studio.</li>
            <li>Rede não conectada ou com erro: o post fica em "publicar à mão", com a legenda para copiar e o arquivo para baixar.</li>
            <li>Leva o painel aberto: a agenda só roda com ele ligado.</li></ul></div>
        </div>
        <div class="pilha" style="margin-top:14px">${posts.length ? posts.map((p) => {
          const [cls, rot] = STATUS[p.status] ?? ["", p.status];
          const m = p.metricas_manuais || {};
          return html`<div class="cartao"><div class="grade" style="grid-template-columns:${p.midia_caminho || p.midia_url ? "minmax(0,220px) 1fr" : "1fr"};gap:16px">
            ${p.midia_caminho || p.midia_url ? html`<div>${midia(p)}</div>` : ""}
            <div class="pilha">
              <div class="linha entre"><h2>${p.titulo}</h2><span class="linha"><span class="etq ${cls}">${rot}</span><span class="mini mudo">${p.agendado_para ? dataHora(p.agendado_para) : "sem data"}</span></span></div>
              ${p.legenda ? html`<p class="pequeno fraco" style="white-space:pre-wrap;margin:0">${p.legenda}</p>` : ""}
              <table>${p.plataformas.map((pl) => {
                const r = p.resultados[pl];
                return html`<tr><td style="width:130px"><b>${NOME[pl]}</b></td><td>${r ? html`<span class="etq ${r.status === "publicado" || r.status === "enviado_rascunho" ? "ok" : r.status === "erro" ? "erro" : r.status === "manual" ? "alerta" : "info"}">${{ publicado: "publicado", enviado_rascunho: "no rascunho do app", erro: "erro", manual: "publicar à mão", processando: "processando" }[r.status] ?? r.status}</span>
                  ${r.url ? html` <a class="mini" href="${r.url}" target="_blank" rel="noreferrer">abrir</a>` : ""}<div class="mini mudo">${r.erro ?? ""} ${r.detalhe ?? ""}</div>` : html`<span class="mini mudo">ainda não</span>`}</td>
                  <td style="text-align:right">${!r || r.status === "manual" || r.status === "erro" ? html`<button class="discreto mini" data-acao="feito" data-id="${p.id}" data-plat="${pl}">marcar publicado</button>` : ""}</td></tr>`;
              })}</table>
              <div class="linha">
                ${["rascunho", "agendado", "pendente_manual", "parcial"].includes(p.status) ? html`<button class="mini" data-acao="publicar" data-id="${p.id}">Publicar agora</button>` : ""}
                ${p.legenda ? html`<button class="mini" data-acao="copiar" data-texto="${p.legenda}">Copiar legenda</button>` : ""}
                ${p.midia_caminho ? html`<a class="botao mini" href="/midia/${encodeURIComponent(p.midia_caminho)}?baixar=1">Baixar arquivo</a>` : ""}
                <button class="discreto mini perigo" data-acao="apagar" data-id="${p.id}" data-confirmar="Apagar este post da agenda? (não apaga das redes)">Apagar</button>
              </div>
              <details><summary class="mini">Resultado (preencha à mão para o teste A/B)</summary>
                <form class="form metricas" data-id="${p.id}"><div class="lado">${[["visualizacoes", "Visualizações"], ["retencao_3s", "Retenção 3 s (%)"], ["curtidas", "Curtidas"], ["salvamentos", "Salvamentos"], ["compartilhamentos", "Compart."], ["conversas", "Conversas no WhatsApp"], ["custo", "Custo (R$)"]].map(([k, n]) => html`<label>${n}<input name="${k}" inputmode="decimal" value="${m[k] ?? ""}"></label>`)}</div><div><button class="mini">Salvar resultado</button></div></form></details>
            </div></div></div>`;
        }) : html`<div class="cartao"><p class="vazio">Nenhum post ainda. Os 5 Reels do teste A/B estão em <code>materiais/reels-teste-ab</code>.</p></div>`}</div>`,
      montar(el) {
        aoEnviar(el, "#novo-post", async (d, form) => {
          const arq = form.querySelector('input[type="file"]').files[0];
          if (arq) {
            aviso(`Enviando ${arq.name}…`);
            const r = await api("POST", `/api/midia?nome=${encodeURIComponent(arq.name)}`, arq, { "content-type": "application/octet-stream" });
            d.midia = r.arquivo;
          }
          if (d.agendado_para) d.agendado_para = new Date(d.agendado_para).toISOString();
          return api("POST", "/api/posts", d);
        }, () => { aviso("Post salvo"); desenhar(); });
        aoEnviar(el, ".metricas", (d, f) => api("PATCH", `/api/posts/${f.dataset.id}`, { metricas_manuais: d }), () => aviso("Resultado salvo"));
        aoClicar(el, {
          publicar: async (b) => { aviso("Publicando… vídeos grandes podem levar alguns minutos."); await api("POST", `/api/posts/${b.dataset.id}/publicar`); desenhar(); },
          feito: async (b) => { const url = prompt("Link do post (opcional):") ?? ""; await api("POST", `/api/posts/${b.dataset.id}/manual`, { plataforma: b.dataset.plat, url }); desenhar(); },
          copiar: async (b) => { await navigator.clipboard.writeText(b.dataset.texto); aviso("Legenda copiada"); },
          apagar: async (b) => { await api("DELETE", `/api/posts/${b.dataset.id}`); desenhar(); },
        });
      },
    };
  },

  // ================================================================ REDES E MÉTRICAS
  async redes() {
    const [r, m] = await Promise.all([get("/api/redes"), get("/api/metricas")]);
    const conta = (p) => r.contas.find((c) => c.plataforma === p);
    const cartaoConta = (p, nome, conteudo) => {
      const c = conta(p);
      return html`<div class="cartao"><h2>${nome} ${c ? html`<span class="etq ok">conectado${c.conta_nome ? ` · @${c.conta_nome}` : ""}</span>` : html`<span class="etq">não conectado</span>`}</h2>
        ${c ? html`<p class="mini mudo">Desde ${data(c.conectado_em)}${c.expira_em ? ` · token renova sozinho (vence ${data(c.expira_em)})` : ""}</p>
          <div class="linha"><button data-acao="metricas" data-plat="${p}">Atualizar métricas</button><button class="discreto perigo" data-acao="desconectar" data-plat="${p}" data-confirmar="Desconectar ${nome} do painel?">Desconectar</button></div>` : conteudo}</div>`;
    };
    const tabelaMetricas = (p, nome) => {
      const d = m[p];
      if (!d) return "";
      const temCol = (k) => d.itens.some((i) => i[k] != null);
      const cols = [["visualizacoes", "Visualiz."], ["alcance", "Alcance"], ["curtidas", "Curtidas"], ["comentarios", "Coment."], ["salvamentos", "Salvos"], ["compartilhamentos", "Compart."]].filter(([k]) => temCol(k));
      return html`<div class="cartao tabela"><h2>${nome} <span class="mini mudo">atualizado ${relativo(d.coletado_em)}</span></h2>
        <div class="linha" style="margin-bottom:10px">${Object.entries(d.conta || {}).filter(([k, v]) => k !== "nome" && v != null).map(([k, v]) => html`<span class="etq" style="font-size:13px">${k}: <b class="num">${Number(v).toLocaleString("pt-BR")}</b></span>`)}</div>
        ${d.itens.length ? html`<table><tr><th>Post</th><th>Data</th>${cols.map(([, n]) => html`<th>${n}</th>`)}</tr>${d.itens.map((i) => html`<tr><td>${i.url ? html`<a href="${i.url}" target="_blank" rel="noreferrer">${i.titulo || "(sem legenda)"}</a>` : i.titulo}</td><td class="mudo pequeno">${data(i.em)}</td>${cols.map(([k]) => html`<td class="num">${i[k] == null ? "–" : Number(i[k]).toLocaleString("pt-BR")}</td>`)}</tr>`)}</table>` : html`<p class="vazio">Sem posts.</p>`}</div>`;
    };
    return {
      html: html`
        <div class="topo"><h1>Redes e métricas</h1><div class="acoes">${r.contas.length ? html`<button class="primario" data-acao="metricas">Atualizar todas as métricas</button>` : ""}</div></div>
        <div class="nota info" style="margin-bottom:14px">As redes só liberam publicação e métricas pela API para <b>contas profissionais</b> (Empresa ou Criador) e por meio de um app de desenvolvedor seu em cada plataforma. O passo a passo completo está em <code>painel/README.md</code>. Nada aqui é obrigatório: sem conectar, a agenda vira lembrete.</div>
        <div class="grade g3" style="align-items:start">
          ${cartaoConta("instagram", "Instagram", html`
            <ol class="passos"><li>Conta do Instagram como <b>profissional</b> (Empresa ou Criador).</li><li>Em developers.facebook.com, crie um app → produto <b>Instagram</b> → "API setup with Instagram login".</li><li>Adicione sua conta como testadora do app e aceite o convite no Instagram.</li><li>Em "Generate access tokens", gere o token da sua conta e cole abaixo.</li></ol>
            <form class="form" id="ig" style="margin-top:10px"><input name="token" placeholder="Cole o token (começa com IG…)" autocomplete="off" required><div><button class="primario">Conectar Instagram</button></div></form>
            <p class="mini mudo">O token fica só no banco local (painel/dados) e renova sozinho a cada ~50 dias com o painel aberto.</p>`)}
          ${cartaoConta("tiktok", "TikTok", r.configurado.tiktok ? html`<p class="pequeno">Modo: <b>${r.tiktokModo === "rascunho" ? "rascunho (você finaliza no app)" : "publicação direta"}</b></p><a class="botao primario" href="/oauth/tiktok/iniciar">Conectar TikTok</a>` : html`
            <ol class="passos"><li>Crie um app em developers.tiktok.com com <b>Login Kit</b> (plataforma Desktop) e <b>Content Posting API</b>.</li><li>URL de retorno: <code>${r.retornos.tiktok}</code></li><li>Escopos: user.info.basic, user.info.stats, video.list, video.upload.</li><li>Ponha <code>TIKTOK_CLIENT_KEY</code> e <code>TIKTOK_CLIENT_SECRET</code> em <code>painel/.env</code> e reinicie.</li></ol>
            <p class="mini mudo">Sem auditoria do TikTok, posts diretos ficam privados; por isso o padrão é mandar para o rascunho do app.</p>`)}
          ${cartaoConta("youtube", "YouTube Shorts", r.configurado.youtube ? html`<a class="botao primario" href="/oauth/youtube/iniciar">Conectar YouTube</a><p class="mini mudo">Abre o login do Google. Se aparecer "app não verificado", clique em Avançado → continuar (o app é seu).</p>` : html`
            <ol class="passos"><li>No console.cloud.google.com, crie um projeto e ative a <b>YouTube Data API v3</b>.</li><li>Tela de consentimento OAuth: Externo, em teste, com o seu e-mail como usuário de teste.</li><li>Credenciais → ID do cliente OAuth → <b>App para computador</b>.</li><li>Ponha <code>YOUTUBE_CLIENT_ID</code> e <code>YOUTUBE_CLIENT_SECRET</code> em <code>painel/.env</code> e reinicie.</li></ol>
            <p class="mini mudo">Projetos não auditados pelo Google enviam vídeos como privados; você troca para público no YouTube Studio.</p>`)}
        </div>
        <div class="pilha" style="margin-top:14px">${tabelaMetricas("instagram", "Instagram")}${tabelaMetricas("tiktok", "TikTok")}${tabelaMetricas("youtube", "YouTube")}</div>`,
      montar(el) {
        aoEnviar(el, "#ig", (d) => api("POST", "/api/redes/instagram/token", d), (x) => { aviso(`Instagram conectado: @${x.usuario}`); desenhar(); });
        aoClicar(el, {
          desconectar: async (b) => { await api("DELETE", `/api/redes/${b.dataset.plat}`); desenhar(); },
          metricas: async (b) => {
            aviso("Buscando métricas…");
            const res = await api("POST", "/api/metricas/atualizar", b.dataset.plat ? { plataforma: b.dataset.plat } : {});
            for (const [p, v] of Object.entries(res)) if (v?.erro) aviso(`${p}: ${v.erro}`, true);
            desenhar();
          },
        });
      },
    };
  },
};

function saudacao() {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: FUSO, hour: "numeric", hourCycle: "h23" }));
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

function rotuloConexao(w) {
  if (w.erro && !w.ativo) return "com problema";
  return { conectado: "conectado", aguardando_qr: "esperando o QR", conectando: "conectando…", caiu: "reconectando…", deslogado: "desconectado", desligado: "desligado" }[w.conexao] ?? w.conexao;
}

function tabelaPedidos(lista, mostrarCriado = false) {
  return html`<table>${lista.map((p) => html`<tr class="clicavel" data-ir="#/pedido/${p.id}"><td>${avatar(p.cliente_nome, 24)}</td><td><b>${p.cliente_nome || telefone(p.cliente_telefone)}</b><div class="mini mudo">${p.titulo || p.tipo_trabalho || ""}</div></td><td>${mostrarCriado ? html`<span class="mini mudo">${relativo(p.criado_em)}</span>` : seloPrazo(p)}</td><td>${seloUrg(p.urgencia)}</td></tr>`)}</table>`;
}

// Ferramentas que trabalham sobre um pedido: abertas pelo menu, primeiro escolhe o pedido.
async function escolherPedido(titulo, destino, descricao) {
  const todos = await get("/api/pedidos");
  const abertos = todos.filter((p) => !["concluido", "perdido"].includes(p.etapa));
  const outros = todos.filter((p) => ["concluido", "perdido"].includes(p.etapa));
  const linha = (p) => html`<tr class="clicavel" data-ir="#/${destino}/${p.id}"><td>${avatar(p.cliente_nome, 24)}</td><td><b>${p.cliente_nome || telefone(p.cliente_telefone)}</b><div class="mini mudo">#${p.id} · ${p.titulo || p.tipo_trabalho || "sem título"}</div></td><td>${seloEtapa(p.etapa)}</td><td>${seloPrazo(p)}</td></tr>`;
  return { montar: (el) => el.addEventListener("click", (e) => { const tr = e.target.closest("[data-ir]"); if (tr) location.hash = tr.dataset.ir; }), html: html`
    <div class="topo"><div><h1>${titulo}</h1><p class="mudo pequeno">${descricao} Escolha o pedido.</p></div></div>
    <div class="cartao tabela"><h2>Em aberto</h2>${abertos.length ? html`<table>${abertos.map(linha)}</table>` : html`<p class="vazio">Nenhum pedido em aberto. <a href="#/pedidos/novo">Criar pedido</a></p>`}</div>
    ${outros.length ? html`<details class="cartao" style="margin-top:14px"><summary>Concluídos e perdidos (${outros.length})</summary><table>${outros.map(linha)}</table></details>` : ""}` };
}

// ------------------------------------------------------------------ roteador
let desenhando = 0;
async function desenhar() {
  const [caminho, busca = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const partes = (caminho || "inicio").split("/");
  let nome = partes[0], arg = partes[1];
  if (nome === "pedidos" && arg === "novo") { nome = "pedidos/novo"; arg = undefined; }
  const f = TELAS[nome] ?? TELAS.inicio;
  const minha = ++desenhando;
  const noMenu = { pedido: "pedidos", "pedidos/novo": "pedidos", cliente: "clientes" }[nome] ?? nome;
  document.querySelectorAll(".menu a[data-rota]").forEach((a) => a.classList.toggle("atual", a.dataset.rota === noMenu));
  try {
    const r = await f(arg, new URLSearchParams(busca));
    if (minha !== desenhando) return;
    const { html: h, montar } = r instanceof Cru ? { html: r } : r;
    const rolagem = window.scrollY;
    const mesmaTela = tela.dataset.tela === location.hash;
    const novo = tela.cloneNode(false); // troca o nó para limpar os ouvintes da tela anterior
    novo.innerHTML = h.s;
    novo.dataset.tela = location.hash;
    novo.addEventListener("input", () => (novo.dataset.sujo = "1"));
    tela.replaceWith(novo);
    tela = novo;
    montar?.(novo);
    novo.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-ir]"); if (tr && !e.target.closest("a,button,select,input") && tr.dataset.ir) location.hash = tr.dataset.ir; });
    if (mesmaTela) window.scrollTo(0, rolagem);
  } catch (e) {
    if (minha !== desenhando) return;
    tela.innerHTML = html`<div class="cartao"><h1>Algo deu errado</h1><p>${e.message}</p><p><a href="#/inicio">Voltar ao início</a></p></div>`.s;
  }
}

// Atualiza sozinho quando chega algo novo, mas nunca no meio de uma digitação.
let pendente = null;
function atualizarSeLivre(telas) {
  const nome = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] || "inicio";
  if (!telas.includes(nome)) return;
  clearTimeout(pendente);
  pendente = setTimeout(() => {
    const ativo = document.activeElement;
    if (tela.dataset.sujo || (ativo && tela.contains(ativo) && /INPUT|TEXTAREA|SELECT/.test(ativo.tagName))) return;
    if (document.querySelector("details[open] form")) return;
    desenhar();
  }, 400);
}

function ligarEventos() {
  const fonte = new EventSource("/api/eventos");
  fonte.addEventListener("whatsapp", (e) => {
    const w = JSON.parse(e.data);
    document.getElementById("selo-whats").innerHTML = w.conexao === "conectado" ? '<span class="ponto" style="background:var(--ok)"></span>' : '<span class="ponto" style="background:var(--alerta)"></span>';
    atualizarSeLivre(["whatsapp", "inicio"]);
  });
  fonte.addEventListener("lead", (e) => {
    const d = JSON.parse(e.data);
    if (d.tipo === "triagem") aviso("🟢 Nova triagem concluída no WhatsApp");
    if (d.tipo === "encaminhado") aviso("🙋 Um cliente pediu para falar com você");
    if (d.tipo === "novo") aviso("💬 Novo contato no WhatsApp");
    atualizarSeLivre(["inicio", "pedidos", "clientes"]);
  });
  fonte.addEventListener("pedido", () => atualizarSeLivre(["inicio", "pedidos", "pedido"]));
  fonte.addEventListener("mensagem", () => atualizarSeLivre(["cliente", "whatsapp"]));
  for (const tipo of ["mensagem", "rascunho", "lead", "whatsapp"]) fonte.addEventListener(tipo, () => window.dispatchEvent(new CustomEvent("conversa-mudou")));
  fonte.addEventListener("rascunho", () => { aviso("📝 O Claude Code deixou um rascunho para você aprovar"); atualizarSeLivre(["cliente", "whatsapp"]); });
  fonte.addEventListener("revisao", (e) => window.dispatchEvent(new CustomEvent("revisao-pronta", { detail: JSON.parse(e.data) })));
  fonte.addEventListener("post", () => atualizarSeLivre(["agenda", "inicio"]));
}

document.getElementById("trocar-tema").addEventListener("click", () => {
  const novo = document.documentElement.dataset.tema === "escuro" ? "claro" : "escuro";
  document.documentElement.dataset.tema = novo;
  localStorage.setItem("tema", novo);
});

(async () => {
  ETAPAS = await get("/api/etapas");
  get("/api/whatsapp").then((w) => { document.getElementById("selo-whats").innerHTML = w.conexao === "conectado" ? '<span class="ponto" style="background:var(--ok)"></span>' : '<span class="ponto" style="background:var(--alerta)"></span>'; }).catch(() => {});
  window.addEventListener("hashchange", () => { window.scrollTo(0, 0); desenhar(); });
  ligarEventos();
  desenhar();
})();
