/**
 * Triagem com qualquer IA de texto (Gemini, OpenAI, OpenRouter, Claude pela chave do painel, Ollama…).
 * Em vez de ferramentas, a IA devolve um JSON com as respostas, os dados da ficha e a ação.
 * Quem chama a IA é o painel (Conexões → IA): aqui só entra a função `chamar`.
 */
import type { Lead } from "./armazenamento.js";
import { CAMPOS, PEDE_HUMANO, registrar, type Motor, type ResultadoTurno } from "./motor.js";
import { SISTEMA } from "./prompt.js";

export type MensagemIa = { papel: "usuario" | "assistente"; texto: string };
export type ChamarIa = (p: { sistema: string; mensagens: MensagemIa[]; json: boolean }) => Promise<string>;

const FORMATO = `

## Formato da sua resposta (obrigatório)
Aqui você não tem ferramentas. As ferramentas citadas acima viram campos de um JSON. Responda SEMPRE e SOMENTE com um objeto JSON, sem texto fora dele:
{
  "respostas": ["mensagem 1 para a pessoa", "mensagem 2 (opcional)"],
  "dados": { "campo": "valor" },
  "acao": "continuar" | "encaminhar" | "concluir",
  "motivo": "só quando acao = encaminhar",
  "resumo_para_kawan": "só quando acao = concluir: 3 a 6 linhas",
  "urgencia": "baixa" | "media" | "alta"
}
- "dados" = registrar_dados: só o que a pessoa acabou de informar. Campos válidos: ${CAMPOS.join(", ")}. servicos_desejados separado por vírgula.
- "encaminhar" = encaminhar_para_kawan. "concluir" = concluir_triagem.
- "respostas" pode ter 1 ou 2 mensagens curtas de WhatsApp.`;

function contexto(lead: Lead) {
  const faltando = (["nome", "tipo_trabalho", "curso", "instituicao", "prazo_entrega", "servicos_desejados"] as const).filter((c) => !lead.ficha[c]);
  return [
    `\n\n## Situação desta conversa`,
    `Hoje é ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full" })}.`,
    `Nome no WhatsApp: ${lead.nomeWhatsapp ?? "(não informado)"}.`,
    `Ficha até agora: ${JSON.stringify(lead.ficha)}`,
    `Arquivos recebidos: ${lead.arquivos.length ? lead.arquivos.map((a) => a.nome).join(", ") : "nenhum"}.`,
    faltando.length ? `Ainda falta: ${faltando.join(", ")}.` : "Os dados essenciais já estão na ficha: pode concluir.",
  ].join("\n");
}

/** Converte o histórico (formato da API do Claude) em mensagens simples, só com texto. */
export function historicoSimples(lead: Lead): MensagemIa[] {
  const out: MensagemIa[] = [];
  for (const m of lead.historico) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const texto = typeof m.content === "string"
      ? m.content
      : (m.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
    if (!texto.trim()) continue;
    const papel = m.role === "user" ? "usuario" : "assistente";
    const ultima = out[out.length - 1];
    if (ultima?.papel === papel) ultima.texto += `\n${texto}`; // as APIs pedem alternância
    else out.push({ papel, texto });
  }
  return out;
}

/** Tira o JSON de dentro da resposta (algumas IAs cercam com ```json). */
export function lerJson(bruto: string): Record<string, unknown> | null {
  const limpo = bruto.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  for (const tentativa of [limpo, limpo.slice(limpo.indexOf("{"), limpo.lastIndexOf("}") + 1)]) {
    try {
      const v = JSON.parse(tentativa);
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch { /* tenta o próximo */ }
  }
  return null;
}

export function criarMotorJson(chamar: ChamarIa, nome = "ia"): Motor {
  return {
    nome,
    async responder(lead, textoNovo): Promise<ResultadoTurno> {
      lead.historico.push({ role: "user", content: textoNovo });
      const r: ResultadoTurno = { respostas: [], acoes: [] };
      let bruto: string;
      try {
        bruto = await chamar({ sistema: SISTEMA + FORMATO + contexto(lead), mensagens: historicoSimples(lead), json: true });
      } catch (e) {
        // IA fora do ar, sem crédito ou chave errada: a pessoa não fica sem resposta e o Kawan é avisado.
        const t = "Recebi sua mensagem! O Kawan vai continuar com você por aqui em breve. 🙂";
        r.respostas.push(t);
        lead.historico.push({ role: "assistant", content: t });
        r.acoes.push({ tipo: "encaminhar", motivo: `A IA da triagem falhou (${e instanceof Error ? e.message : e}). Responda você.` });
        return r;
      }
      const j = lerJson(bruto);
      const respostas = Array.isArray(j?.respostas) ? (j!.respostas as unknown[]).map((x) => String(x).trim()).filter(Boolean).slice(0, 3) : j ? [] : [bruto.trim()].filter(Boolean);
      if (j?.dados && typeof j.dados === "object") for (const [k, v] of Object.entries(j.dados as Record<string, unknown>)) registrar(lead, k, Array.isArray(v) ? v.join(", ") : v);
      r.respostas.push(...respostas);
      if (respostas.length) lead.historico.push({ role: "assistant", content: respostas.join("\n\n") });

      const acao = j?.acao;
      if (acao === "encaminhar" || (PEDE_HUMANO.test(textoNovo) && acao !== "concluir")) {
        r.acoes.push({ tipo: "encaminhar", motivo: String(j?.motivo ?? "A pessoa pediu para falar com você.") });
      } else if (acao === "concluir") {
        const u = String(j?.urgencia ?? "media");
        r.acoes.push({ tipo: "concluir", resumo: String(j?.resumo_para_kawan ?? "(a IA não escreveu o resumo; veja a ficha)"), urgencia: ["baixa", "media", "alta"].includes(u) ? u : "media" });
      }
      if (!r.respostas.length && !r.acoes.length) {
        r.respostas.push("Desculpa, pode repetir?");
      }
      return r;
    },
  };
}
