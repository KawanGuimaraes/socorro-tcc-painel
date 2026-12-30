// Medidor de IA: ferramenta avulsa, fora dos pedidos. Cola um texto ou escolhe um arquivo e mede.
// Nada fica guardado: o painel lembra só as últimas medições até ser fechado.

const COR = { alerta: "erro", atencao: "alerta", ok: "ok", sem_nota: "" };
const ROTULO = { alerta: "🔴 alerta", atencao: "🟡 atenção", ok: "🟢 sem alerta", sem_nota: "curto demais" };
const num = (n) => (n == null ? "–" : String(Number(n).toFixed(3)).replace(".", ","));

export function telaMedidor({ html, cru, api, get, aviso, aoEnviar, dataHora, desenhar }) {
  return (async () => {
    const { detector: det, medicoes } = await get("/api/ia/medicoes");

    const blocoHtml = (b) => html`<li class="bloco-ia ${b.nivel}">
      <div class="linha entre"><span class="etq ${COR[b.nivel]}">${ROTULO[b.nivel]}</span><span class="mini mudo">${b.palavras} palavras · pontuação ${num(b.pontuacao)}</span></div>
      <div class="mini">${b.inicio}${b.inicio.length >= 220 ? "…" : ""}</div></li>`;
    const andamento = (x) => {
      if (!x.total) return "Medindo…";
      if (!x.feitos) return `Medindo… 0 de ${x.total} trechos. Trabalho inteiro demora; deixe o painel aberto.`;
      return `Medindo… ${x.feitos} de ${x.total} trechos.`;
    };
    const medicaoHtml = (x, i) => {
      if (x.status === "rodando") return html`<div class="cartao" data-rodando="${x.id}"><b>${x.origem}</b> <span class="mini mudo">· ${dataHora(x.criado_em)}</span><p class="mudo"><span data-andamento>${andamento(x)}</span> ${det.status !== "pronto" ? "O detector está abrindo (na primeira vez ele baixa os modelos)." : ""}</p></div>`;
      if (x.status === "erro") return html`<div class="cartao"><b>${x.origem}</b> <span class="mini mudo">· ${dataHora(x.criado_em)}</span><div class="nota erro mini">${x.erro}</div></div>`;
      const t = x.resultado.totais;
      const marcados = x.resultado.blocos.filter((b) => b.nivel === "alerta" || b.nivel === "atencao");
      return html`<details class="cartao" ${i === 0 ? cru("open") : ""}><summary><b>${x.origem}</b> <span class="mini mudo">· ${dataHora(x.criado_em)}</span> ·
          <span class="etq ${t.alerta ? "erro" : ""}">${t.alerta} em alerta</span> <span class="etq ${t.atencao ? "alerta" : ""}">${t.atencao} em atenção</span> <span class="mini mudo">de ${t.blocos} trechos</span></summary>
        ${marcados.length ? html`<ol class="lista-ia">${marcados.map(blocoHtml)}</ol>` : html`<p class="vazio">Nenhum trecho chamou atenção.</p>`}
        <details><summary class="mini">Ver todos os ${t.blocos} trechos</summary><ol class="lista-ia">${x.resultado.blocos.map(blocoHtml)}</ol></details></details>`;
    };

    return {
      html: html`
        <div class="topo"><div><h1>🔎 Medidor de IA</h1>
          <p class="mudo pequeno">Ferramenta avulsa: não mexe em pedido nenhum e não guarda nada. Use quando quiser.</p></div></div>
        <div class="grade g2" style="align-items:start">
          <form class="cartao form" id="medir"><h2>Texto <span class="etq ${det.status === "pronto" ? "ok" : det.status === "erro" ? "erro" : ""}">detector ${{ desligado: "desligado", carregando: "abrindo…", pronto: "pronto", erro: "com erro" }[det.status]}</span></h2>
            ${!det.script ? html`<div class="nota erro mini">Não achei <code>detector-ia/detector.py</code>.</div>` : det.status === "erro" ? html`<div class="nota erro mini">${det.mensagem}</div>` : ""}
            <label>Arquivo (.docx, .txt ou .md) <input type="file" name="arquivo" accept=".docx,.txt,.md"></label>
            <label>ou cole o texto <textarea name="texto" placeholder="Capítulo ou trecho (pelo menos 120 palavras)" style="min-height:200px"></textarea></label>
            <div><button class="primario">Medir</button></div>
          </form>
          <div class="cartao"><h2>Como ler</h2>
            <p class="pequeno">O detector (Binoculars) roda no seu computador e pontua trechos de 120 a 350 palavras; títulos, sumário e referências ficam de fora.</p>
            <ul class="pequeno"><li>🔴 <b>alerta</b>: parecido com texto de IA. Acontece com cerca de 1 em 100 trechos escritos por gente.</li>
              <li>🟡 <b>atenção</b>: zona cinzenta. Cerca de 5 em 100 trechos humanos caem aqui.</li></ul>
            <p class="mini mudo">No teste em português, o alerta pegou cerca de metade dos textos de IA. Por isso não é prova nem porcentagem de IA: é só um sinal para olhar com calma.
              ${det.status === "desligado" ? html`Na primeira vez: instale o Python 3.10+ e rode <code>pip install -r detector-ia/requirements.txt</code>; o comando do Python fica em <a href="#/conexoes">Conexões</a>.` : ""}</p>
          </div>
        </div>
        ${medicoes.length ? html`<h2 style="margin-top:18px">Medições desta sessão</h2><div class="pilha">${medicoes.map(medicaoHtml)}</div>` : ""}`,
      montar(el) {
        aoEnviar(el, "#medir", async (x, f) => {
          const arq = f.querySelector('input[type="file"]').files[0];
          if (arq) return api("POST", `/api/ia/medir?nome=${encodeURIComponent(arq.name)}`, arq, { "content-type": "application/octet-stream" });
          return api("POST", "/api/ia/medir", { texto: x.texto });
        }, (r) => { aviso(`Medindo ${r.blocos} trecho(s)…`); desenhar(); });
        // Enquanto houver medição rodando, consulta a cada 4 s e redesenha quando terminar.
        const rodando = [...el.querySelectorAll("[data-rodando]")].map((d) => d.dataset.rodando);
        if (rodando.length) {
          const t = setInterval(async () => {
            if (!document.body.contains(el)) return clearInterval(t);
            try {
              const st = await Promise.all(rodando.map((rid) => get(`/api/ia/medicao/${rid}`)));
              if (st.some((s) => s.status !== "rodando")) { clearInterval(t); desenhar(); return; }
              for (const s of st) { const alvo = el.querySelector(`[data-rodando="${s.id}"] [data-andamento]`); if (alvo) alvo.textContent = andamento(s); }
            } catch { clearInterval(t); }
          }, 4000);
        }
      },
    };
  })();
}
