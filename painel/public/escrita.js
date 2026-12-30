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
    const salvo = JSON.parse(sessionStorage.getItem(CHAVE) || "{}");
    return {
      html: html`
        <div class="topo"><div><h1>✍️ Auxiliar de escrita</h1>
          <p class="mudo pequeno">Cole um trecho, escolha até onde a revisão pode ir e aceite ou descarte cada mudança. Nada muda sem você aceitar.</p></div>
          <div class="acoes">${pedido ? html`<a class="botao" href="#/trabalho/${pedido}">Voltar à área de trabalho</a>` : ""}</div></div>
        <div class="nota info" style="margin-bottom:14px">O texto é do aluno: a revisão não acrescenta ideia, dado, citação nem referência, e citação direta fica como está.
          A checagem rápida roda aqui no painel; os outros modos são feitos pelo Claude Code, com ele aberto.</div>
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
              <div class="linha">
                <button type="button" data-acao="checar">⚡ Checagem rápida</button>
                <button class="primario">✨ Pedir ao Claude Code</button>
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
        let info = null;     // { observacoes, descartadas, origem }

        const guardar = () => sessionStorage.setItem(CHAVE, JSON.stringify({ texto: caixa.value, modo: modoSel.value }));
        const contar = () => {
          const lim = modoSel.value === "reescrita" ? est.limites.reescrita : est.limites.forma;
          const n = caixa.value.length;
          el.querySelector("#contagem").textContent = `${n.toLocaleString("pt-BR")} / ${lim.toLocaleString("pt-BR")} caracteres`;
          el.querySelector("#contagem").style.color = n > lim ? "var(--erro, #c0262d)" : "";
          el.querySelector("#dica-modo").textContent = MODOS[modoSel.value].dica;
        };
        caixa.addEventListener("input", () => { guardar(); contar(); });
        modoSel.addEventListener("change", () => { guardar(); contar(); });
        contar();

        const final = () => {
          let s = base;
          for (const x of [...sugs].filter((x) => x.estado === "aceita").sort((a, b) => b.inicio - a.inicio)) s = s.slice(0, x.inicio) + x.sugestao + s.slice(x.fim);
          return s;
        };
        const visivel = (s) => (s === "" ? "(remover)" : s.replace(/\n/g, "↵\n"));

        function desenharResultado() {
          if (!sugs.length) {
            res.innerHTML = html`<h2>Correções</h2>${info?.observacoes ? html`<p class="mini">${info.observacoes}</p>` : ""}
              <p class="vazio">Nada para corrigir${info?.origem === "regra" ? " na checagem rápida. Experimente pedir ao Claude Code" : ""}.</p>
              ${info?.descartadas ? html`<p class="mini mudo">${info.descartadas} sugestão(ões) citavam trechos que não estão no texto e foram descartadas.</p>` : ""}`.s;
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
            <h2>Correções <span class="mini mudo">${sugs.length} · ${aceitas} aceita(s) · ${pend} pendente(s)</span></h2>
            ${info?.observacoes ? html`<p class="mini">${info.observacoes}</p>` : ""}
            ${info?.descartadas ? html`<p class="mini mudo">${info.descartadas} sugestão(ões) citavam trechos que não estão no texto e foram descartadas.</p>` : ""}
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

        function mostrar(r, origem, texto = caixa.value) {
          base = texto.replace(/\r\n?/g, "\n");
          sugs = r.sugestoes.map((x) => ({ ...x, estado: "pendente" }));
          info = { observacoes: r.observacoes, descartadas: r.descartadas, origem };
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
          b.disabled = true;
          try {
            if (revisao()) await api("DELETE", `/api/escrita/revisoes/${revisao()}`);
            const r = await api("POST", "/api/escrita/revisoes", { texto: d.get("texto"), modo: d.get("modo"), instrucao: d.get("instrucao"), pedido });
            sessionStorage.setItem(REVISAO, r.id);
            await verRevisao();
          } catch (err) { aviso(err.message, true); }
          finally { b.disabled = false; }
        });

        // O pedido fica guardado no painel; a tela pega o resultado quando o Claude Code devolver.
        const REVISAO = "escrita-revisao";
        const revisao = () => Number(sessionStorage.getItem(REVISAO)) || null;
        async function verRevisao() {
          const n = revisao();
          if (!n) return;
          let r;
          try { r = await get(`/api/escrita/revisoes/${n}`); } catch { sessionStorage.removeItem(REVISAO); return; }
          if (r.resultado) { mostrar(r.resultado, "claude", r.texto); return; }
          const frase = `revise o texto ${n} do auxiliar de escrita`;
          base = ""; sugs = []; info = null;
          res.innerHTML = html`<h2>Correções <span class="etq info">esperando o Claude Code</span></h2>
            <p>Abra o Claude Code na pasta do projeto e peça:</p>
            <div class="nota"><code>${frase}</code></div>
            <div class="linha" style="margin-top:8px"><button class="mini" data-acao="copiar-frase" data-frase="${frase}">📋 Copiar</button><button class="discreto mini" data-acao="cancelar-revisao">Cancelar pedido</button></div>
            <p class="mini mudo">As correções aparecem aqui sozinhas quando ele terminar.</p>`.s;
        }
        const chegou = (e) => {
          if (!el.isConnected || !caixa.isConnected) { window.removeEventListener("revisao-pronta", chegou); return; }
          if (e.detail.id === revisao()) { aviso("✍️ O Claude Code terminou a revisão"); void verRevisao(); }
        };
        window.addEventListener("revisao-pronta", chegou);
        void verRevisao();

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
            if (acao === "checar") { sessionStorage.removeItem(REVISAO); mostrar(await api("POST", "/api/escrita/checar", { texto: caixa.value }), "regra"); }
            else if (acao === "copiar-frase") { await navigator.clipboard.writeText(b.dataset.frase); aviso("Copiado"); }
            else if (acao === "cancelar-revisao") { await api("DELETE", `/api/escrita/revisoes/${revisao()}`); sessionStorage.removeItem(REVISAO); res.innerHTML = html`<h2>Correções</h2><p class="vazio">Pedido cancelado.</p>`.s; }
            else if (acao === "limpar") { sessionStorage.removeItem(REVISAO); caixa.value = ""; base = ""; sugs = []; info = null; guardar(); contar(); res.innerHTML = html`<h2>Correções</h2><p class="vazio">As sugestões aparecem aqui, marcadas no texto.</p>`.s; }
            else if (acao === "aceitar") marcar(Number(b.dataset.i), "aceita");
            else if (acao === "descartar") marcar(Number(b.dataset.i), "descartada");
            else if (acao === "todas-aceitar" || acao === "todas-descartar") { if (!mudou()) { sugs.forEach((x) => (x.estado = acao === "todas-aceitar" ? "aceita" : "descartada")); desenharResultado(); } }
            else if (acao === "copiar-final") { await navigator.clipboard.writeText(final()); aviso("Texto final copiado"); }
            else if (acao === "para-editor") { sessionStorage.removeItem(REVISAO); caixa.value = final(); guardar(); contar(); base = ""; sugs = []; info = null; res.innerHTML = html`<h2>Correções</h2><p class="vazio">Texto final no editor. Revise de novo se quiser.</p>`.s; caixa.focus(); }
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
