// IA e edital: regras do edital sobre IA, registro do uso de IA, declaração e alerta do detector.
// Tela separada do app.js; recebe dele os utilitários (html, api, aviso…) para não duplicar nada.

const SITUACOES = [["permitido", "Permitido"], ["vedado", "Vedado"], ["nao_diz", "Não diz"]];
const COR = { alerta: "erro", atencao: "alerta", ok: "ok", sem_nota: "" };
const ROTULO = { alerta: "🔴 alerta", atencao: "🟡 atenção", ok: "🟢 sem alerta", sem_nota: "curto demais" };
const num = (n) => (n == null ? "–" : String(Number(n).toFixed(3)).replace(".", ","));

export function telaIa(id, { html, cru, api, get, aviso, aoEnviar, aoClicar, dataHora, desenhar }) {
  return (async () => {
    const a = await get(`/api/pedidos/${id}/ia`);
    const p = a.pedido, r = a.regras, det = a.detector;
    const sel = (atual, v) => (atual === v ? cru("selected") : "");
    const prompt = `No pedido #${p.id}, use a ferramenta ia_e_edital, leia o edital ou manual da instituição que está na pasta modelos e me proponha as regras de IA (usos permitidos e vedados, se exige declaração e onde, se a banca usa detector), citando a página de cada regra. Só salve com salvar_regras_ia depois do meu ok.`;
    const vedados = r ? Object.entries(r.usos).filter(([, s]) => s === "vedado").map(([u]) => a.usos[u]) : [];

    const blocoHtml = (b) => html`<li class="bloco-ia ${b.nivel}">
      <div class="linha entre"><span class="etq ${COR[b.nivel]}">${ROTULO[b.nivel]}</span><span class="mini mudo">${b.palavras} palavras · pontuação ${num(b.pontuacao)}</span></div>
      <div class="mini">${b.inicio}${b.inicio.length >= 220 ? "…" : ""}</div></li>`;
    const alertaHtml = (x) => {
      if (x.status === "rodando") return html`<div class="cartao" data-rodando="${x.id}"><b>${x.origem}</b> <span class="mini mudo">· ${dataHora(x.criado_em)}</span><p class="mudo">Analisando… ${det.status === "carregando" ? "O detector está abrindo (na primeira vez ele baixa os modelos)." : ""}</p></div>`;
      if (x.status === "erro") return html`<div class="cartao"><b>${x.origem}</b> <span class="mini mudo">· ${dataHora(x.criado_em)}</span><div class="nota erro mini">${x.erro}</div></div>`;
      const t = x.resultado.totais;
      const marcados = x.resultado.blocos.filter((b) => b.nivel === "alerta" || b.nivel === "atencao");
      return html`<details class="cartao" ${x === a.alertas[0] ? cru("open") : ""}><summary><b>${x.origem}</b> <span class="mini mudo">· ${dataHora(x.criado_em)}</span> ·
          <span class="etq ${t.alerta ? "erro" : ""}">${t.alerta} em alerta</span> <span class="etq ${t.atencao ? "alerta" : ""}">${t.atencao} em atenção</span> <span class="mini mudo">de ${t.blocos} trechos</span></summary>
        ${marcados.length ? html`<ol class="lista-ia">${marcados.map(blocoHtml)}</ol>` : html`<p class="vazio">Nenhum trecho chamou atenção.</p>`}
        <details><summary class="mini">Ver todos os ${t.blocos} trechos</summary><ol class="lista-ia">${x.resultado.blocos.map(blocoHtml)}</ol></details></details>`;
    };

    return {
      html: html`
        <div class="topo"><div><h1>🛡️ IA e edital · ${p.cliente_nome || "Cliente"}</h1>
          <p class="mudo pequeno">Pedido #${p.id} · ${p.titulo || p.tipo_trabalho || "sem título"} · ${p.instituicao || "instituição não informada"}</p></div>
          <div class="acoes"><a class="botao" href="#/trabalho/${p.id}">Área de trabalho</a><a class="botao" href="#/escrita?pedido=${p.id}">✍️ Auxiliar de escrita</a></div></div>
        <div class="nota info" style="margin-bottom:14px">Os editais quase nunca fixam porcentagem de IA: eles dizem quais usos são permitidos e pedem uma <b>declaração de uso</b>.
          Por isso o centro aqui é o registro do que foi feito com IA. O detector é só um alerta para revisar: nenhum detector é confiável em português para dizer quanto do texto é IA, e a Portaria CAPES 494/2026 proíbe punir alguém só com base nele.<br>
          <b>Com o Claude Code</b>, peça por exemplo: <i>"${prompt}"</i> <button class="mini" data-acao="copiar" data-texto="${prompt}">Copiar pedido</button></div>
        ${vedados.length ? html`<div class="nota erro" style="margin-bottom:14px"><b>O edital veda:</b> ${vedados.join("; ")}. O auxiliar de escrita barra esses modos neste pedido.</div>` : ""}
        <div class="grade g2" style="align-items:start">
          <div class="pilha">
            <form class="cartao form" id="regras"><h2>Regras do edital ${r ? html`<span class="mini mudo">· ${r.autor}, ${dataHora(r.atualizado_em)}</span>` : html`<span class="etq alerta">não preenchidas</span>`}</h2>
              <div class="lado"><label>Documento <input name="documento" maxlength="200" value="${r?.documento ?? ""}" placeholder="Regulamento de TCC 2026, manual da biblioteca…"></label>
                <label>Link (opcional) <input name="link" maxlength="500" value="${r?.link ?? ""}" placeholder="https://"></label></div>
              ${a.manuais.length ? html`<p class="mini mudo">Na pasta modelos: ${a.manuais.map((m) => m.nome).join(", ")}</p>` : html`<p class="mini mudo">Dica: copie o manual da instituição para a pasta modelos pela área de trabalho.</p>`}
              <table class="tabela-usos">${Object.entries(a.usos).map(([u, nome]) => html`<tr><td>${nome}</td>${SITUACOES.map(([v, rot]) => html`<td><label class="check mini"><input type="radio" name="uso_${u}" value="${v}" ${(r?.usos?.[u] ?? "nao_diz") === v ? cru("checked") : ""}> ${rot}</label></td>`)}</tr>`)}</table>
              <div class="lado"><label>Declaração de uso de IA <select name="declaracao"><option value="nao_diz" ${sel(r?.declaracao, "nao_diz")}>Não diz</option><option value="obrigatoria" ${sel(r?.declaracao, "obrigatoria")}>Obrigatória</option><option value="nao_exige" ${sel(r?.declaracao, "nao_exige")}>Não exige</option></select></label>
                <label>Onde declarar <input name="ondeDeclarar" maxlength="300" value="${r?.ondeDeclarar ?? ""}" placeholder="na Metodologia, depois da folha de rosto…"></label></div>
              <label>A banca usa detector de IA? <select name="detector"><option value="nao_diz" ${sel(r?.detector, "nao_diz")}>Não diz</option><option value="usa" ${sel(r?.detector, "usa")}>Usa</option><option value="nao_usa" ${sel(r?.detector, "nao_usa")}>Não usa</option></select></label>
              <label>Observações (artigo, página, o que o orientador disse) <textarea name="observacoes" maxlength="2000">${r?.observacoes ?? ""}</textarea></label>
              <div><button class="primario">Salvar regras</button></div>
            </form>
          </div>
          <div class="pilha">
            <div class="cartao"><h2>Registro do uso de IA <span class="mini mudo">${a.registro.length}</span></h2>
              <p class="mini mudo" style="margin-top:-6px">Cada revisão com IA feita no auxiliar de escrita a partir deste pedido entra aqui sozinha.</p>
              ${a.registro.length ? html`<table>${a.registro.map((x) => html`<tr><td class="mini mudo">${dataHora(x.em)}</td><td><b>${a.usos[x.uso]}</b>${x.fora_da_regra ? html` <span class="etq erro">fora da regra</span>` : ""}<div class="mini mudo">${x.ferramenta} · ${x.origem}${x.descricao ? ` · ${x.descricao}` : ""}</div>${x.trecho ? html`<div class="mini fraco">“${x.trecho}…”</div>` : ""}</td><td><button class="discreto mini" data-acao="apagar-uso" data-id="${x.id}" data-confirmar="Apagar este registro?">✕</button></td></tr>`)}</table>` : html`<p class="vazio">Nenhum uso registrado.</p>`}
              <details><summary>＋ Registrar uso à mão</summary>
                <form class="form" id="uso"><p class="mini mudo">Para o que foi feito fora do auxiliar (Claude Code, slides, o que o aluno contou que usou).</p>
                  <div class="lado"><label>Uso <select name="uso">${Object.entries(a.usos).map(([u, n]) => html`<option value="${u}">${n}</option>`)}</select></label>
                    <label>Ferramenta <input name="ferramenta" required maxlength="120" placeholder="ChatGPT, Gemini, Claude…"></label></div>
                  <label>Descrição (opcional) <input name="descricao" maxlength="600" placeholder="tradução do resumo, roteiro dos slides…"></label>
                  <label class="check mini"><input type="checkbox" name="ignorarRegra" value="1"> Registrar mesmo se o edital vedar (fica marcado como fora da regra)</label>
                  <div><button>Registrar</button></div></form></details>
            </div>
            <div class="cartao"><h2>Declaração de uso de IA</h2>
              <p class="mini mudo" style="margin-top:-6px">${r?.declaracao === "obrigatoria" ? html`O edital exige${r.ondeDeclarar ? `: ${r.ondeDeclarar}` : ""}.` : "Montada a partir do registro. O aluno confere, completa e assina."}</p>
              <div class="linha"><button data-acao="ver-declaracao" ${a.registro.length ? "" : cru("disabled")}>Ver o texto</button><button class="primario" data-acao="gerar-declaracao" ${a.registro.length ? "" : cru("disabled")}>Gerar .docx em entregas\\</button></div>
              <div id="declaracao"></div>
            </div>
            <div class="cartao"><h2>Alerta do detector <span class="etq ${det.status === "pronto" ? "ok" : det.status === "erro" ? "erro" : ""}">${{ desligado: "desligado", carregando: "abrindo…", pronto: "pronto", erro: "com erro" }[det.status]}</span></h2>
              <p class="mini mudo" style="margin-top:-6px">Binoculars, no seu computador (nada sai daqui). Trechos de 120 a 350 palavras; títulos, sumário e referências ficam de fora.
                🔴 alerta: parecido com texto de IA (acontece com cerca de 1 em 100 trechos humanos). 🟡 atenção: zona cinzenta (cerca de 5 em 100). Não mostre como porcentagem nem como prova ao cliente: o caminho é ele reescrever com as próprias palavras ou declarar o uso.</p>
              ${!det.script ? html`<div class="nota erro mini">Não achei <code>detector-ia/detector.py</code>.</div>` : det.status === "erro" ? html`<div class="nota erro mini">${det.mensagem}</div>` : det.status === "desligado" ? html`<p class="mini">Na primeira vez: instale o Python 3.10+ e rode <code>pip install -r detector-ia/requirements.txt</code>. O comando do Python fica em <a href="#/conexoes">Conexões</a> (agora: <code>${det.python}</code>).</p>` : ""}
              <form class="form" id="alerta">
                <label>Arquivo do pedido <select name="arquivo"><option value="">(colar texto abaixo)</option>${a.arquivosLegiveis.map((f) => html`<option value="${f.pasta}|${f.nome}">${f.pasta}\\${f.nome}</option>`)}</select></label>
                <label>ou cole o texto <textarea name="texto" placeholder="Capítulo ou trecho (pelo menos 120 palavras)"></textarea></label>
                <div><button class="primario">Analisar</button></div></form>
            </div>
          </div>
        </div>
        ${a.alertas.length ? html`<h2 style="margin-top:18px">Últimos alertas</h2><div class="pilha">${a.alertas.map(alertaHtml)}</div>` : ""}`,
      montar(el) {
        aoEnviar(el, "#regras", (x) => {
          const usos = {};
          for (const u of Object.keys(a.usos)) usos[u] = x[`uso_${u}`] ?? "nao_diz";
          return api("PUT", `/api/pedidos/${id}/ia/regras`, { documento: x.documento, link: x.link, usos, declaracao: x.declaracao, ondeDeclarar: x.ondeDeclarar, detector: x.detector, observacoes: x.observacoes });
        }, () => { aviso("Regras salvas"); desenhar(); });
        aoEnviar(el, "#uso", (x) => api("POST", `/api/pedidos/${id}/ia/uso`, { uso: x.uso, ferramenta: x.ferramenta, descricao: x.descricao, ignorarRegra: x.ignorarRegra === "1" }), () => { aviso("Uso registrado"); desenhar(); });
        aoEnviar(el, "#alerta", (x) => {
          const [pasta, ...nome] = String(x.arquivo || "").split("|");
          return api("POST", `/api/pedidos/${id}/ia/alerta`, x.texto?.trim() ? { texto: x.texto } : { arquivo: { pasta, nome: nome.join("|") } });
        }, (res) => { aviso(`Analisando ${res.blocos} trecho(s)…`); desenhar(); });
        aoClicar(el, {
          copiar: async (b) => { await navigator.clipboard.writeText(b.dataset.texto); aviso("Copiado"); },
          "apagar-uso": async (b) => { await api("DELETE", `/api/ia/uso/${b.dataset.id}`); desenhar(); },
          "ver-declaracao": async () => {
            const d = await get(`/api/pedidos/${id}/ia/declaracao`);
            el.querySelector("#declaracao").innerHTML = html`<div class="nota" style="margin-top:8px"><b>${d.titulo}</b><p>${d.abertura}</p><ul>${d.itens.map((t) => html`<li>${t}</li>`)}</ul><p>${d.fechamento}</p><p class="mini mudo">${d.orientacao}</p></div>
              ${d.avisos.map((t) => html`<div class="nota alerta mini" style="margin-top:6px">${t}</div>`)}`.s;
          },
          "gerar-declaracao": async () => {
            const g = await api("POST", `/api/pedidos/${id}/ia/declaracao`);
            el.querySelector("#declaracao").innerHTML = html`<div class="nota" style="margin-top:8px">Declaração salva em <a href="/api/pedidos/${id}/arquivos/entregas/${encodeURIComponent(g.nome)}?baixar=1">entregas\\${g.nome}</a>. Confira com o aluno antes de entregar.</div>
              ${g.avisos.map((t) => html`<div class="nota alerta mini" style="margin-top:6px">${t}</div>`)}`.s;
          },
        });
        // Enquanto houver análise rodando, consulta a cada 4 s e redesenha quando terminar.
        const rodando = [...el.querySelectorAll("[data-rodando]")].map((d) => d.dataset.rodando);
        if (rodando.length) {
          const t = setInterval(async () => {
            if (!document.body.contains(el)) return clearInterval(t);
            try {
              const st = await Promise.all(rodando.map((rid) => get(`/api/ia/alerta/${rid}`)));
              if (st.some((s) => s.status !== "rodando")) { clearInterval(t); desenhar(); }
            } catch { clearInterval(t); }
          }, 4000);
        }
      },
    };
  })();
}
