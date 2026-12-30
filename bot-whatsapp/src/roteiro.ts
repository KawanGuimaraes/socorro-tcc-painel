/**
 * Triagem por roteiro: perguntas fixas, sem IA nenhuma. Funciona sem chave e sem custo.
 * Faz uma pergunta por vez, pula o que a pessoa já respondeu e,
 * no fim, manda o resumo para o Kawan. Se a pessoa pedir para falar com alguém, passa para ele.
 */
import type { Lead } from "./armazenamento.js";
import { PEDE_HUMANO, registrar, type Motor, type ResultadoTurno } from "./motor.js";

const SERVICOS = [
  "Avaliação no formato de banca (nota e parecer)",
  "Revisão de formatação e normas (ABNT ou manual da faculdade)",
  "Folha de rosto, ficha catalográfica e sumário",
  "Apoio na escrita, capítulo a capítulo",
  "Slides e ensaio para a defesa",
];

type Passo = { id: string; pergunta: (l: Lead) => string; guardar: (l: Lead, resposta: string) => void; feito: (l: Lead) => boolean; opcional?: boolean };

const primeiroNome = (l: Lead) => (l.ficha.nome ?? "").split(/\s+/)[0] || "";

const PASSOS: Passo[] = [
  {
    id: "nome",
    pergunta: () => "Pra começar, qual é o seu nome?",
    guardar: (l, r) => registrar(l, "nome", r.replace(/^(meu nome (é|e)|sou (o|a)?|me chamo|aqui (é|e) (o|a)?)\s*/i, "").replace(/[.!]+$/, "")),
    feito: (l) => Boolean(l.ficha.nome),
  },
  {
    id: "tipo_trabalho",
    pergunta: (l) => `Prazer${primeiroNome(l) ? `, ${primeiroNome(l)}` : ""}! Que tipo de trabalho é (TCC, artigo, monografia, dissertação, tese…) e qual o tema, em uma frase?`,
    guardar: (l, r) => registrar(l, "tipo_trabalho", r),
    feito: (l) => Boolean(l.ficha.tipo_trabalho),
  },
  { id: "curso", pergunta: () => "Qual é o seu curso?", guardar: (l, r) => registrar(l, "curso", r), feito: (l) => Boolean(l.ficha.curso) },
  { id: "instituicao", pergunta: () => "E a instituição (faculdade ou universidade)?", guardar: (l, r) => registrar(l, "instituicao", r), feito: (l) => Boolean(l.ficha.instituicao) },
  {
    id: "etapa_atual",
    pergunta: () => "Em que pé está o trabalho? Por exemplo: projeto, escrevendo, versão final ou já entregue esperando a defesa.",
    guardar: (l, r) => registrar(l, "etapa_atual", r),
    feito: (l) => Boolean(l.ficha.etapa_atual),
  },
  {
    id: "prazos",
    pergunta: () => "Quais são os prazos? A data de entrega e, se já tiver, a data da defesa.",
    guardar: (l, r) => {
      registrar(l, "prazo_entrega", r);
      const datas = r.match(/\d{1,2}\/\d{1,2}(\/\d{2,4})?/g);
      if (datas && datas.length > 1) { registrar(l, "prazo_entrega", datas[0]); registrar(l, "data_defesa", datas[1]); }
    },
    feito: (l) => Boolean(l.ficha.prazo_entrega),
  },
  {
    id: "normas_exigidas",
    pergunta: () => "Qual norma a faculdade pede? ABNT, APA, Vancouver ou um manual próprio? Se tiver o modelo da faculdade, pode mandar o arquivo.",
    guardar: (l, r) => registrar(l, "normas_exigidas", r),
    feito: (l) => Boolean(l.ficha.normas_exigidas),
  },
  {
    id: "servicos_desejados",
    pergunta: () => `Do que você precisa? Pode escolher mais de um, é só mandar os números:\n${SERVICOS.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
    guardar: (l, r) => {
      const nums = [...new Set((r.match(/[1-5]/g) ?? []).map(Number))];
      registrar(l, "servicos_desejados", nums.length ? nums.map((n) => SERVICOS[n - 1]).join(", ") : r);
    },
    feito: (l) => Boolean(l.ficha.servicos_desejados?.length),
  },
  {
    id: "principais_preocupacoes",
    pergunta: () => "O que mais te preocupa no trabalho hoje? E se o orientador já pediu alguma coisa, me conta também.",
    guardar: (l, r) => registrar(l, "principais_preocupacoes", r),
    feito: (l) => Boolean(l.ficha.principais_preocupacoes),
  },
  {
    id: "arquivo",
    opcional: true,
    pergunta: () => "Pode me mandar o arquivo do trabalho (PDF ou Word)? Se ainda não der, escreva *depois* que seguimos.",
    guardar: () => {},
    feito: (l) => l.arquivos.length > 0,
  },
];

const ARQUIVO = /^\[a pessoa (enviou|tentou enviar) o arquivo/;
export const AVISO_AUDIO = "[a pessoa mandou um áudio; já está guardado para o Kawan]";

function urgencia(l: Lead) {
  const m = (l.ficha.prazo_entrega ?? "").match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return "media";
  const ano = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : new Date().getFullYear();
  let d = new Date(ano, Number(m[2]) - 1, Number(m[1]));
  if (!m[3] && d.getTime() < Date.now() - 864e5) d = new Date(ano + 1, Number(m[2]) - 1, Number(m[1]));
  const dias = (d.getTime() - Date.now()) / 864e5;
  return dias <= 7 ? "alta" : dias <= 21 ? "media" : "baixa";
}

function resumo(l: Lead) {
  const f = l.ficha;
  return [
    `${f.nome ?? l.nomeWhatsapp ?? "Contato"}: ${f.tipo_trabalho ?? "trabalho"} em ${[f.curso, f.instituicao].filter(Boolean).join(", ") || "curso não informado"}.`,
    `Etapa: ${f.etapa_atual ?? "?"} · Prazos: ${f.prazo_entrega ?? "?"}${f.data_defesa ? ` · defesa ${f.data_defesa}` : ""}.`,
    `Quer: ${f.servicos_desejados?.join("; ") ?? "?"}.`,
    f.principais_preocupacoes ? `Preocupação: ${f.principais_preocupacoes}.` : "",
    l.arquivos.length ? `Arquivo recebido: ${l.arquivos.map((a) => a.nome).join(", ")}.` : "Arquivo ainda não enviado.",
    "(Triagem por roteiro, sem IA.)",
  ].filter(Boolean).join("\n");
}

export const motorRoteiro: Motor = {
  nome: "roteiro",
  async responder(lead, textoNovo): Promise<ResultadoTurno> {
    const linhas = textoNovo.split("\n");
    const texto = linhas.filter((x) => !ARQUIVO.test(x) && x !== AVISO_AUDIO).join("\n").trim();
    const soAudio = !texto && linhas.includes(AVISO_AUDIO);
    const mandouArquivo = linhas.some((x) => ARQUIVO.test(x));
    lead.historico.push({ role: "user", content: textoNovo });
    const r: ResultadoTurno = { respostas: [], acoes: [] };
    const falar = (t: string) => { r.respostas.push(t); lead.historico.push({ role: "assistant", content: t }); };

    if (texto && PEDE_HUMANO.test(texto)) {
      falar("Claro! Vou chamar o Kawan para continuar com você por aqui. Ele responde em breve. 🙂");
      r.acoes.push({ tipo: "encaminhar", motivo: `A pessoa pediu para falar com alguém: "${texto.slice(0, 200)}"` });
      return r;
    }

    const estado = lead;
    if (!estado.roteiroPasso) {
      // Primeira mensagem: apresenta e pergunta o nome (a mensagem dela é só o "oi" da landing page).
      const prox = PASSOS.find((p) => !p.feito(lead))!;
      estado.roteiroPasso = prox.id;
      falar(`Oi! 😊 Aqui é o atendimento do *Socorro TCC*. Vou te fazer umas perguntas rápidas para o Kawan já chegar com o orçamento certo, tá?\n\n${prox.pergunta(lead)}`);
      return r;
    }

    if (soAudio && !mandouArquivo) {
      falar("Recebi o seu áudio e já guardei para o Kawan ouvir. 🎧 Por aqui eu só consigo ler texto: pode me responder por escrito?");
      return r;
    }

    const atual = PASSOS.find((p) => p.id === estado.roteiroPasso);
    if (atual && texto) {
      if (atual.id !== "arquivo") atual.guardar(lead, texto);
    }
    if (mandouArquivo && atual?.id !== "arquivo") falar("Recebi o arquivo, obrigado! 📎");
    const pulouArquivo = atual?.id === "arquivo" && /\b(depois|pular|ainda n[aã]o|n[aã]o tenho|mais tarde)\b/i.test(texto);

    const prox = PASSOS.find((p) => !p.feito(lead) && !(p.id === "arquivo" && (pulouArquivo || estado.roteiroPasso === "arquivo")));
    if (prox) {
      if (prox.id === estado.roteiroPasso && texto && !mandouArquivo) {
        // A resposta não serviu (ex.: mandou só "ok"): pergunta de novo, de outro jeito.
        falar(`Desculpa, não entendi. ${prox.pergunta(lead)}`);
        return r;
      }
      estado.roteiroPasso = prox.id;
      falar(prox.pergunta(lead));
      return r;
    }

    estado.roteiroPasso = "fim";
    falar(`Perfeito${primeiroNome(lead) ? `, ${primeiroNome(lead)}` : ""}! Já passei tudo para o Kawan. Ele vai olhar com calma e te responde por aqui com o orçamento.${lead.arquivos.length ? "" : " Quando puder, manda o arquivo do trabalho aqui mesmo."}`);
    r.acoes.push({ tipo: "concluir", resumo: resumo(lead), urgencia: urgencia(lead) });
    return r;
  },
};
