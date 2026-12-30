// Conversas do WhatsApp em duas colunas, como no Garimpo: lista à esquerda, conversa à direita.
// Mensagem nova entra sozinha, sem mexer no que você está escrevendo.

const FILTROS = [["todas", "Todas"], ["sem_resposta", "Sem resposta"], ["com_voce", "Com você"]];
const FUSO = "America/Sao_Paulo";

let filtro = "todas";
let rolagemLista = 0;
const escritos = new Map(); // o que ficou digitado em cada conversa ao trocar para outra

export async function telaConversas(tel, { html, cru, api, get, aviso, aoEnviar, aoClicar, avatar, telefone, textoWhats, hora, dataHora, seloEtapa, rotuloConexao }) {
  tel = String(tel ?? "").replace(/\D/g, "");
  const buscar = () => Promise.all([get("/api/conversas"), tel ? get(`/api/conversas/${tel}`) : null]);
  let [geral, atual] = await buscar();

  const diaDe = (s) => new Date(s).toLocaleDateString("pt-BR", { timeZone: FUSO });
  const quando = (s) => (diaDe(s) === diaDe(Date.now()) ? hora(s) : new Date(s).toLocaleDateString("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit" }));
  const caminho = (c) => `/api/arquivo-cliente?caminho=${encodeURIComponent(c)}`;

  const filtrosHtml = () => FILTROS.map(([id, nome]) => {
    const n = id === "sem_resposta" ? geral.conversas.filter((c) => c.sem_resposta).length : 0;
    return html`<button type="button" class="${filtro === id ? "atual" : ""}" data-acao="filtrar" data-id="${id}" aria-pressed="${filtro === id}">${nome}${n ? ` (${n})` : ""}</button>`;
  });

  const itemHtml = (c) => {
    const nome = c.nome || telefone(c.telefone);
    const previa = c.texto || (c.arquivo ? `📎 ${c.arquivo}` : "");
    return html`<li><a href="#/conversas/${c.telefone}" class="${c.telefone === tel ? "atual" : ""} ${c.sem_resposta ? "nova" : ""}">
      ${avatar(c.nome || "?", 42)}
      <span class="resumo"><span class="nome"><b>${nome}</b><time>${quando(c.em)}</time></span>
        <span class="previa"><span>${c.origem === "cliente" ? "" : c.origem === "bot" ? "🤖 " : "Você: "}${previa}</span>
          ${c.rascunhos ? html`<i title="Rascunho esperando você">📝</i>` : ""}${c.com_voce ? html`<i title="O bot está fora desta conversa">⏸</i>` : ""}${c.sem_resposta ? html`<i class="ponto novo" title="Sem resposta"></i>` : ""}</span></span></a></li>`;
  };
  const listaHtml = () => {
    const l = geral.conversas.filter((c) => filtro === "todas" || c[filtro]);
    return l.length ? l.map(itemHtml) : html`<li class="vazio">${geral.conversas.length ? "Nenhuma conversa aqui." : "Nenhuma conversa ainda. As mensagens que chegarem a partir de agora aparecem aqui."}</li>`;
  };

  function mensagemHtml(m) {
    if (m.origem === "nota") return html`<div class="selo-dia nota-conversa">${m.texto}</div>`;
    const midia = !m.arquivo ? "" : !m.caminho ? html`<div>📎 ${m.arquivo}</div>`
      : /\.(jpe?g|png|webp)$/i.test(m.caminho) ? html`<a href="${caminho(m.caminho)}"><img src="${caminho(m.caminho)}" alt="${m.arquivo}" loading="lazy"></a>`
      : /\.(ogg|mp3|m4a|opus)$/i.test(m.caminho) ? html`<audio controls preload="none" src="${caminho(m.caminho)}"></audio>`
      : html`<div>📎 <a href="${caminho(m.caminho)}">${m.arquivo}</a></div>`;
    const texto = m.texto === "[áudio]" && m.caminho ? "" : m.texto;
    return html`<div class="balao ${m.origem === "cliente" ? "deles" : "nossa"}">${midia}${texto ? textoWhats(texto) : ""}<div class="meta">${m.origem === "bot" ? "🤖 automática" : ""}${m.em ? ` ${hora(m.em)}` : ""}</div></div>`;
  }
  const baloesHtml = () => {
    let dia = "";
    return atual.mensagens.length ? atual.mensagens.map((m) => {
      const d = m.em ? diaDe(m.em) : dia;
      const selo = d !== dia ? html`<div class="selo-dia">${d === diaDe(Date.now()) ? "Hoje" : d}</div>` : "";
      dia = d;
      return html`${selo}${mensagemHtml(m)}`;
    }) : html`<div class="selo-dia" style="margin:auto">Nenhuma mensagem ainda. Mande a primeira.</div>`;
  };
  const conectado = () => geral.conexao === "conectado";
  const rascunhosHtml = () => atual.rascunhos.map((r) => html`<form class="nota info form rascunho" data-id="${r.id}"><div class="mini"><b>Rascunho de ${r.autor}</b> · ${dataHora(r.criado_em)}</div><textarea name="texto" aria-label="Rascunho">${r.texto}</textarea>
    <div class="linha"><button class="primario mini" ${conectado() ? "" : cru("disabled")}>Aprovar e enviar</button><button type="button" class="discreto mini" data-acao="descartar" data-id="${r.id}">Descartar</button></div></form>`);
  const atendeHtml = () => (geral.motor === "desligado" ? "" : atual.estado === "triagem"
    ? html`<button type="button" data-acao="assumir" title="O bot para de responder só esta conversa">⏸ Parar o bot</button>`
    : html`<button type="button" data-acao="devolver" data-confirmar="O bot volta a responder este contato e reabre a triagem. Continuar?">▶ Devolver ao bot</button>`);
  const recadoHtml = () => (!conectado() ? html`<div class="nota mini">O WhatsApp não está conectado. <a href="#/whatsapp">Conectar</a></div>`
    : atual.esperando ? html`<div class="nota mini">O bot ainda não respondeu: ${atual.esperando}. Ele responde sozinho quando puder, ou você responde agora.</div>` : "");

  const nomeAtual = atual ? atual.cliente?.nome || telefone(tel) : "";
  return {
    html: html`
      <div class="topo conversas-topo ${tel ? "com-conversa" : ""}"><h1>Conversas</h1>
        <div class="acoes"><span id="selo-conexao"></span><a class="botao" href="#/whatsapp">⚙️ Conexão e travas</a></div></div>
      <div class="cartao conversas ${tel ? "com-conversa" : ""}">
        <aside><nav aria-label="Filtro" id="filtros">${filtrosHtml()}</nav><ul id="lista">${listaHtml()}</ul></aside>
        ${atual ? html`<section>
          <header><a class="botao discreto voltar" href="#/conversas" aria-label="Voltar para a lista">←</a>${avatar(atual.cliente?.nome || "?", 40)}
            <div class="quem"><b>${nomeAtual}</b><span class="linha mini mudo">${telefone(tel)} ${atual.etapa ? seloEtapa(atual.etapa) : ""}</span></div>
            <span class="linha"><span id="atende">${atendeHtml()}</span>${atual.cliente ? html`<a class="botao" href="#/cliente/${atual.cliente.id}">Ficha</a>` : ""}</span></header>
          <div class="whats" id="baloes" tabindex="0" aria-label="Mensagens">${baloesHtml()}</div>
          <div id="rascunhos">${rascunhosHtml()}</div>
          <form id="escrever"><div id="recado">${recadoHtml()}</div>
            <div class="caixa"><textarea name="texto" rows="1" maxlength="4000" aria-label="Mensagem" placeholder="Escreva uma mensagem">${escritos.get(tel) ?? ""}</textarea><button class="primario" aria-label="Enviar">➤</button></div>
            <p class="mini mudo">Enter envia, Shift+Enter quebra a linha.${geral.motor === "desligado" ? "" : " Quando você escreve, o bot sai da conversa."}</p></form>
        </section>` : html`<section class="escolha"><p style="font-size:34px;margin:0">💬</p><h2>Escolha uma conversa</h2><p class="mudo pequeno">Quem espera resposta aparece com um ponto azul. Para escrever para alguém novo, abra a ficha em <a href="#/clientes">Clientes</a>.</p></section>`}
      </div>`,
    montar(el) {
      const $ = (s) => el.querySelector(s);
      const por = (s, h) => { const n = $(s); if (n) n.innerHTML = html`${h}`.s; };
      const selo = () => por("#selo-conexao", html`<span class="etq ${conectado() ? "ok" : "alerta"}">${rotuloConexao(geral)}</span>`);
      const baloes = $("#baloes"), area = $("#escrever textarea"), lista = $("#lista");
      const descer = () => { if (baloes) baloes.scrollTop = baloes.scrollHeight; };
      const ajustar = () => { if (area) { area.style.height = "0px"; area.style.height = `${Math.min(150, area.scrollHeight)}px`; } };
      selo(); descer(); ajustar();
      baloes?.querySelectorAll("img").forEach((i) => i.addEventListener("load", descer, { once: true }));
      lista.scrollTop = rolagemLista;
      lista.addEventListener("scroll", () => (rolagemLista = lista.scrollTop));

      let vez = 0, desenhados = atual ? html`${baloesHtml()}`.s : "";
      async function atualizar() {
        const minha = ++vez;
        const novo = await buscar();
        if (minha !== vez || !el.isConnected) return;
        const antes = atual && JSON.stringify(atual.rascunhos);
        [geral, atual] = novo;
        por("#filtros", filtrosHtml()); por("#lista", listaHtml()); selo();
        if (!atual) return;
        const noFim = baloes.scrollHeight - baloes.scrollTop - baloes.clientHeight < 80; // quem está lendo acima não é puxado para baixo
        const novos = html`${baloesHtml()}`.s;
        if (novos !== desenhados) baloes.innerHTML = desenhados = novos; // igual: não mexe (um áudio pode estar tocando)
        por("#atende", atendeHtml()); por("#recado", recadoHtml());
        if (noFim) descer();
        if (antes !== JSON.stringify(atual.rascunhos)) {
          const editados = [...el.querySelectorAll(".rascunho")].map((f) => [f.dataset.id, f.texto.value]);
          por("#rascunhos", rascunhosHtml());
          for (const [id, texto] of editados) { const f = $(`.rascunho[data-id="${id}"]`); if (f) f.texto.value = texto; }
          ligarRascunhos();
        }
      }
      let timer = null;
      const chegou = () => {
        if (!el.isConnected) return void window.removeEventListener("conversa-mudou", chegou);
        clearTimeout(timer);
        timer = setTimeout(() => atualizar().catch(() => {}), 250);
      };
      window.addEventListener("conversa-mudou", chegou);

      const ligarRascunhos = () => aoEnviar(el, ".rascunho", (x, f) => api("POST", `/api/rascunhos/${f.dataset.id}/enviar`, x), async () => { aviso("Mensagem enviada"); await atualizar(); });
      ligarRascunhos();
      if (area) {
        area.addEventListener("input", () => { escritos.set(tel, area.value); ajustar(); });
        area.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          if (area.value.trim() && !$("#escrever button").disabled) $("#escrever").requestSubmit();
        });
        if (matchMedia("(min-width: 861px)").matches) area.focus({ preventScroll: true });
        aoEnviar(el, "#escrever", async (x) => ({ texto: x.texto, ...(await api("POST", "/api/whatsapp/enviar", { telefone: tel, texto: x.texto })) }), async (r) => {
          // O envio leva alguns segundos ("digitando…"): só limpa se você não escreveu outra coisa nesse meio-tempo.
          if (area.value === r.texto) { area.value = ""; ajustar(); }
          if (area.value) escritos.set(tel, area.value); else escritos.delete(tel);
          if (r.telefone && r.telefone !== tel && el.isConnected) { location.hash = `#/conversas/${r.telefone}`; return; }
          descer();
          await atualizar();
        });
      }
      const atender = (quem, texto) => async () => { await api("POST", "/api/whatsapp/atendimento", { telefone: tel, quem }); aviso(texto); await atualizar(); };
      aoClicar(el, {
        filtrar: async (b) => { filtro = b.dataset.id; rolagemLista = 0; por("#filtros", filtrosHtml()); por("#lista", listaHtml()); },
        descartar: async (b) => { await api("DELETE", `/api/rascunhos/${b.dataset.id}`); await atualizar(); },
        assumir: atender("humano", "O bot parou de responder este contato"),
        devolver: atender("triagem", "O bot voltou a atender este contato"),
      });
    },
  };
}
