// Auxiliar de escrita: cola um trecho, recebe as correções marcadas e aceita ou descarta uma por uma.
// Tela separada do app.js; recebe dele os utilitários (html, api, aviso…) para não duplicar nada.

const MODOS = {
  forma: { nome: "Só a forma", dica: "Ortografia, acentuação, crase, concordância, regência e pontuação. Não troca palavras certas." },
  clareza: { nome: "Forma e clareza", dica: "Também reformula frases confusas, longas ou ambíguas, com as mesmas ideias." },
  reescrita: { nome: "Reescrita acadêmica", dica: "Reescreve o trecho no registro acadêmico. Use em parágrafos, não no capítulo inteiro." },
};
const CHAVE = "escrita-rascunho";

export function telaEscrita(params, { html, cru, api, get, aviso }) {
  const pedido = Number(params.get("pedido")) || null;
  return (async () => {
    const est = await get("/api/escrita");
    const iaPedido = pedido ? await get(`/api/pedidos/${pedido}/ia`).catch(() => null) : null;
    const salvo = JSON.parse(sessionStorage.getItem(CHAVE) || "{}");
    const ia = est.ia;
    return {
      html: html`
        <div class="topo"><div><h1>✍️ Auxiliar de escrita</h1>
          <p class="mudo pequeno">Cole um trecho, escolha até onde a revisão pode ir e aceite ou descarte cada mudança. Nada muda sem você aceitar.</p></div>
          <div class="acoes">${pedido ? html`<a class="botao" href="#/trabalho/${pedido}">Voltar à área de trabalho</a>` : ""}</div></div>
        <div class="nota info" style="margin-bottom:14px">O texto é do aluno: a revisão não acrescenta ideia, dado, citação nem referência, e citação direta fica como está.
          ${ia ? html`IA em uso: <b>${ia.nome}</b> (${ia.modelo}).` : html`<b>Nenhuma IA ligada</b>: a checagem rápida funciona assim mesmo; para os outros modos, ligue uma em <a href="#/conexoes">Conexões</a>.`}</div>
        <div class="grade g2 escrita" style="align-items:start">
          <div class="cartao">
            <h2>Texto <span class="mini mudo" id="contagem"></span></h2>
            <form class="form" id="form-escrita">
              <textarea name="texto" id="texto-escrita" spellcheck="true" lang="pt-BR" placeholder="Cole aqui o parágrafo ou o capítulo">${salvo.texto ?? ""}</textarea>
              <div class="lado">
                <label>Modo <select name="modo" id="modo-escrita">${Object.entries(MODOS).map(([k, m]) => html`<option value="${k}" ${k === (salvo.modo ?? "forma") ? cru("selected") : ""}>${m.nome}</option>`)}</select></label>
                <label>Pedido extra (opcional) <input name="instrucao" maxlength="400" placeholder="ex.: manter a primeira pessoa do plural"></label>
              </div>
              <p class="mini mudo" id="dica-modo"></p>
              ${pedido ? html`<div class="nota mini" id="regra-modo"></div>` : ""}
              <div class="linha">
                <button type="button" data-acao="checar">⚡ Checagem rápida (sem IA)</button>
                <button class="primario" ${ia ? "" : cru("disabled")}>✨ Revisar com IA</button>
                <button type="button" class="discreto" data-acao="limpar">Limpar</button>
              </div>
            </form>
          </div>
          <div class="cartao" id="resultado"><h2>Correções</h2><p class="vazio">As sugestões aparecem aqui, marcadas no texto.</p></div>
        </div>`,
      montar(el) {
        const caixa = el.querySelector("#texto-escrita");
        const modoSel = el.querySelector("#modo-escrita");
        const res = el.querySelector("#resultado");
        let base = "";       // texto exatamente como foi revisado
        let sugs = [];       // { inicio, fim, original, sugestao, motivo, tipo, estado }
        let info = null;     // { ia, observacoes, descartadas, origem }

        const guardar = () => sessionStorage.setItem(CHAVE, JSON.stringify({ texto: caixa.value, modo: modoSel.value }));
        const contar = () => {
          const lim = modoSel.value === "reescrita" ? est.limites.reescrita : est.limites.forma;
          const n = caixa.value.length;
          el.querySelector("#contagem").textContent = `${n.toLocaleString("pt-BR")} / ${lim.toLocaleString("pt-BR")} caracteres`;
          el.querySelector("#contagem").style.color = n > lim ? "var(--erro, #c0262d)" : "";
          el.querySelector("#dica-modo").textContent = MODOS[modoSel.value].dica;
        };
        // Com pedido: mostra o que o edital diz sobre este modo (IA e edital) e se a revisão entra no registro.
        const regra = () => {
          const caixaRegra = el.querySelector("#regra-modo");
          if (caixaRegra) {
            const regras = iaPedido?.regras;
            const s = regras ? regras.usos?.[modoSel.value] ?? "nao_diz" : null;
            const doc = regras?.documento ? ` (${regras.documento})` : "";
            caixaRegra.className = `nota mini${s === "vedado" ? " erro" : s === "permitido" ? " info" : ""}`;
            caixaRegra.innerHTML = html`${s === "vedado" ? html`<b>O edital${doc} veda este modo.</b> <label class="check"><input type="checkbox" id="ignorar-regra"> seguir fora da regra (fica marcado no registro)</label>`
              : s === "permitido" ? html`O edital${doc} permite este modo.`
              : s === "nao_diz" ? html`O edital${doc} não diz nada sobre este modo. Na dúvida, confirme com o orientador.`
              : html`As regras de IA do edital deste pedido ainda não foram preenchidas.`}
              A revisão com IA entra no <a href="#/ia/${pedido}">registro de uso de IA</a> do pedido #${pedido}.`.s;
          }
        };
        caixa.addEventListener("input", () => { guardar(); contar(); });
        modoSel.addEventListener("change", () => { guardar(); contar(); regra(); });
        contar(); regra();

        const final = () => {
          let s = base;
          for (const x of [...sugs].filter((x) => x.estado === "aceita").sort((a, b) => b.inicio - a.inicio)) s = s.slice(0, x.inicio) + x.sugestao + s.slice(x.fim);
          return s;
        };
        const visivel = (s) => (s === "" ? "(remover)" : s.replace(/\n/g, "↵\n"));

        function desenharResultado() {
          if (!sugs.length) {
            res.innerHTML = html`<h2>Correções</h2>${info?.observacoes ? html`<p class="mini">${info.observacoes}</p>` : ""}
              <p class="vazio">Nada para corrigir${info?.origem === "regra" ? " na checagem rápida. Experimente revisar com IA" : ""}.</p>
              ${info?.descartadas ? html`<p class="mini mudo">${info.descartadas} sugestão(ões) da IA citavam trechos que não estão no texto e foram descartadas.</p>` : ""}`.s;
            return;
          }
          const pend = sugs.filter((x) => x.estado === "pendente").length;
          const aceitas = sugs.filter((x) => x.estado === "aceita").length;
          // texto marcado
          const partes = [];
          let p = 0;
          sugs.forEach((x, i) => {
            partes.push(html`${base.slice(p, x.inicio)}`);
            partes.push(x.estado === "aceita" ? html`<span class="ed aceita" data-i="${i}" title="${x.motivo}">${x.sugestao}</span>`
              : x.estado === "descartada" ? html`<span class="ed descartada" data-i="${i}" title="${x.motivo}">${x.original}</span>`
              : html`<span class="ed pendente" data-i="${i}" title="${x.motivo}"><del>${x.original}</del>${x.sugestao ? html`<ins>${x.sugestao}</ins>` : ""}</span>`);
            p = x.fim;
          });
          partes.push(html`${base.slice(p)}`);
          res.innerHTML = html`
            <h2>Correções <span class="mini mudo">${sugs.length} · ${aceitas} aceita(s) · ${pend} pendente(s)${info?.ia ? ` · ${info.ia}` : ""}</span></h2>
            ${info?.observacoes ? html`<p class="mini">${info.observacoes}</p>` : ""}
            ${info?.descartadas ? html`<p class="mini mudo">${info.descartadas} sugestão(ões) da IA citavam trechos que não estão no texto e foram descartadas.</p>` : ""}
            <div class="linha" style="margin-bottom:8px">
              <button class="mini" data-acao="todas-aceitar">✓ Aceitar todas</button>
              <button class="mini" data-acao="todas-descartar">✗ Descartar todas</button>
              <button class="mini" data-acao="copiar-final">📋 Copiar texto final</button>
              <button class="mini" data-acao="para-editor">↩ Levar para o editor</button>
              <button class="mini" data-acao="copiar-lista">📝 Copiar lista de correções</button>
            </div>
            <div class="texto-marcado">${partes}</div>
            <ol class="lista-ed">${sugs.map((x, i) => html`<li class="${x.estado}" data-item="${i}">
              <div><span class="etq">${x.tipo}</span> <del>${visivel(x.original)}</del> → <ins>${visivel(x.sugestao)}</ins></div>
              ${x.motivo && x.tipo !== "reescrita" ? html`<div class="mini mudo">${x.motivo}</div>` : ""}
              <div class="linha"><button class="mini" data-acao="aceitar" data-i="${i}" ${x.estado === "aceita" ? cru("disabled") : ""}>✓ Aceitar</button>
                <button class="mini" data-acao="descartar" data-i="${i}" ${x.estado === "descartada" ? cru("disabled") : ""}>✗ Descartar</button></div></li>`)}</ol>
            ${pedido ? html`<form class="form" id="salvar-pedido" style="margin-top:10px"><div class="linha">
              <input name="nome" placeholder="nome do arquivo (opcional)" style="flex:1"><button>💾 Salvar texto final em trabalho\\</button></div>
              <p class="mini mudo">Vai para a pasta trabalho do pedido #${pedido} como .txt. Os arquivos do cliente não são tocados.</p></form>` : ""}`.s;
          res.querySelector("#salvar-pedido")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
              const r = await api("POST", "/api/escrita/salvar", { pedido, nome: new FormData(e.target).get("nome"), texto: final() });
              aviso(`Salvo em trabalho\\${r.arquivo}`);
            } catch (err) { aviso(err.message, true); }
          });
        }

        function mostrar(r, origem) {
          base = caixa.value.replace(/\r\n?/g, "\n");
          sugs = r.sugestoes.map((x) => ({ ...x, estado: "pendente" }));
          info = { ia: r.ia, observacoes: r.observacoes, descartadas: r.descartadas, origem };
          desenharResultado();
          if (window.innerWidth < 900) res.scrollIntoView({ behavior: "smooth" });
        }
        const mudou = () => {
          if (base && caixa.value.replace(/\r\n?/g, "\n") !== base) { aviso("O texto mudou depois da revisão. Revise de novo para as posições baterem.", true); return true; }
          return false;
        };

        el.querySelector("#form-escrita").addEventListener("submit", async (e) => {
          e.preventDefault();
          const b = e.target.querySelector("button.primario");
          const d = new FormData(e.target);
          b.disabled = true; const rot = b.textContent; b.textContent = "Revisando…";
          res.innerHTML = html`<h2>Correções</h2><p class="mudo">A IA está lendo o texto…</p>`.s;
          const extra = pedido ? { pedido, ignorarRegra: !!el.querySelector("#ignorar-regra")?.checked } : {};
          try { mostrar(await api("POST", "/api/escrita/revisar", { texto: d.get("texto"), modo: d.get("modo"), instrucao: d.get("instrucao"), ...extra }), "ia"); }
          catch (err) { aviso(err.message, true); res.innerHTML = html`<h2>Correções</h2><p class="vazio">${err.message}</p>`.s; }
          finally { b.disabled = false; b.textContent = rot; }
        });

        const marcar = (i, estado) => { if (!mudou() && sugs[i]) { sugs[i].estado = estado; desenharResultado(); } };
        el.addEventListener("click", async (e) => {
          const marca = e.target.closest(".ed[data-i]");
          if (marca) { // clicar na marca alterna aceitar/descartar
            const x = sugs[Number(marca.dataset.i)];
            marcar(Number(marca.dataset.i), x.estado === "aceita" ? "descartada" : "aceita");
            return;
          }
          const b = e.target.closest("[data-acao]");
          if (!b || !el.contains(b)) return;
          const acao = b.dataset.acao;
          try {
            if (acao === "checar") { mostrar(await api("POST", "/api/escrita/checar", { texto: caixa.value }), "regra"); }
            else if (acao === "limpar") { caixa.value = ""; base = ""; sugs = []; info = null; guardar(); contar(); res.innerHTML = html`<h2>Correções</h2><p class="vazio">As sugestões aparecem aqui, marcadas no texto.</p>`.s; }
            else if (acao === "aceitar") marcar(Number(b.dataset.i), "aceita");
            else if (acao === "descartar") marcar(Number(b.dataset.i), "descartada");
            else if (acao === "todas-aceitar" || acao === "todas-descartar") { if (!mudou()) { sugs.forEach((x) => (x.estado = acao === "todas-aceitar" ? "aceita" : "descartada")); desenharResultado(); } }
            else if (acao === "copiar-final") { await navigator.clipboard.writeText(final()); aviso("Texto final copiado"); }
            else if (acao === "para-editor") { caixa.value = final(); guardar(); contar(); base = ""; sugs = []; info = null; res.innerHTML = html`<h2>Correções</h2><p class="vazio">Texto final no editor. Revise de novo se quiser.</p>`.s; caixa.focus(); }
            else if (acao === "copiar-lista") {
              const linhas = sugs.filter((x) => x.estado !== "descartada").map((x, n) => `${n + 1}. "${x.original}" → "${x.sugestao}"${x.motivo && x.tipo !== "reescrita" ? ` (${x.motivo})` : ""}`);
              await navigator.clipboard.writeText(linhas.join("\n"));
              aviso("Lista copiada (serve para o retorno ao aluno)");
            }
          } catch (err) { aviso(err.message, true); }
        });
      },
    };
  })();
}
