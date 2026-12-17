import Anthropic from "@anthropic-ai/sdk";

import type { Ficha, Lead } from "./armazenamento.js";
import { config } from "./config.js";
import { CAMPOS, type Acao, type ResultadoTurno } from "./motor.js";
import { SISTEMA } from "./prompt.js";

export type { Acao, ResultadoTurno } from "./motor.js";

// Criado só na primeira conversa: sem chave (modo roteiro ou outra IA pelo painel) o bot nem toca no SDK.
let client: Anthropic | null = null;
type ToolUse = Anthropic.Beta.Messages.BetaToolUseBlock;


const FERRAMENTAS: Anthropic.Beta.Messages.BetaTool[] = [
  {
    name: "registrar_dados",
    description:
      "Grava na ficha do cliente uma informação que ele acabou de dar. Chame uma vez por campo (pode chamar várias em paralelo). " +
      "Datas no formato que a pessoa disse, mais a data absoluta se der para deduzir. servicos_desejados: lista separada por vírgula.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        campo: { type: "string", enum: [...CAMPOS] },
        valor: { type: "string", description: "O valor, em texto curto e fiel ao que a pessoa disse." },
      },
      required: ["campo", "valor"],
      additionalProperties: false,
    },
  },
  {
    name: "encaminhar_para_kawan",
    description: "Para o atendimento automático e avisa o Kawan para assumir: pedido de falar com uma pessoa, irritação, caso fora do escopo ou dúvida que você não pode responder.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { motivo: { type: "string" } },
      required: ["motivo"],
      additionalProperties: false,
    },
  },
  {
    name: "concluir_triagem",
    description: "Encerra a triagem quando os dados essenciais foram coletados e envia o resumo ao Kawan. Depois disso o Kawan segue a conversa.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        resumo_para_kawan: { type: "string", description: "3 a 6 linhas: quem é, o que precisa, urgência, pontos de atenção e o que ainda falta (ex.: arquivo)." },
        urgencia: { type: "string", enum: ["baixa", "media", "alta"] },
      },
      required: ["resumo_para_kawan", "urgencia"],
      additionalProperties: false,
    },
  },
];


/** Estado da ficha, dado ao Claude a cada turno (mensagem de sistema no fim: não quebra o cache do histórico). */
function contexto(lead: Lead) {
  const faltando = (["nome", "tipo_trabalho", "curso", "instituicao", "prazo_entrega", "servicos_desejados"] as (keyof Ficha)[])
    .filter((c) => !lead.ficha[c]);
  return [
    `Hoje é ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full" })}.`,
    `Nome no WhatsApp: ${lead.nomeWhatsapp ?? "(não informado)"}.`,
    `Ficha até agora: ${JSON.stringify(lead.ficha)}`,
    `Arquivos recebidos: ${lead.arquivos.length ? lead.arquivos.map((a) => a.nome).join(", ") : "nenhum"}.`,
    faltando.length ? `Ainda falta: ${faltando.join(", ")}.` : "Os dados essenciais já estão na ficha.",
  ].join("\n");
}

/**
 * Um turno de conversa: junta as mensagens novas da pessoa, deixa o Claude registrar dados e responder.
 * O histórico (com as chamadas de ferramenta) fica no lead, para a próxima mensagem continuar de onde parou.
 */
export async function responder(lead: Lead, textoNovo: string): Promise<ResultadoTurno> {
  const respostas: string[] = [];
  const acoes: Acao[] = [];

  lead.historico.push({ role: "user", content: textoNovo });
  lead.historico.push({ role: "system", content: contexto(lead) });

  for (let rodada = 0; rodada < 6; rodada++) {
    client ??= new Anthropic();
    const r = await client.beta.messages.create({
      model: config.modelo,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: SISTEMA, cache_control: { type: "ephemeral" } }],
      tools: FERRAMENTAS,
      tool_choice: { type: "auto" },
      cache_control: { type: "ephemeral" },
      messages: lead.historico,
    });

    if (r.stop_reason === "refusal") {
      // Não grava a resposta recusada no histórico; passa a conversa para o Kawan.
      lead.historico.push({ role: "assistant", content: "Vou pedir para o Kawan continuar com você por aqui." });
      respostas.push("Vou pedir para o Kawan continuar com você por aqui, tá? Ele responde em breve.");
      acoes.push({ tipo: "encaminhar", motivo: "O modelo recusou responder a esta conversa." });
      break;
    }

    lead.historico.push({ role: "assistant", content: r.content });
    for (const b of r.content) if (b.type === "text" && b.text.trim()) respostas.push(b.text.trim());

    const chamadas = r.content.filter((b): b is ToolUse => b.type === "tool_use");
    if (r.stop_reason !== "tool_use" || chamadas.length === 0) break;

    const resultados = chamadas.map((c) => executar(lead, c, acoes));
    lead.historico.push({ role: "user", content: resultados });
  }
  return { respostas, acoes };
}

function executar(lead: Lead, c: ToolUse, acoes: Acao[]): Anthropic.Beta.Messages.BetaToolResultBlockParam {
  const ok = (content: string) => ({ type: "tool_result" as const, tool_use_id: c.id, content });
  const erro = (content: string) => ({ ...ok(content), is_error: true });
  const input = (c.input ?? {}) as Record<string, unknown>;
  switch (c.name) {
    case "registrar_dados": {
      const campo = input.campo as (typeof CAMPOS)[number];
      const valor = String(input.valor ?? "").trim().slice(0, 1000);
      if (!CAMPOS.includes(campo) || !valor) return erro("campo ou valor inválido");
      if (campo === "servicos_desejados") lead.ficha.servicos_desejados = valor.split(",").map((s) => s.trim()).filter(Boolean);
      else lead.ficha[campo] = valor;
      return ok(`ok: ${campo} registrado`);
    }
    case "encaminhar_para_kawan":
      acoes.push({ tipo: "encaminhar", motivo: String(input.motivo ?? "") });
      return ok("Kawan avisado. Diga à pessoa que ele vai responder por aqui.");
    case "concluir_triagem":
      acoes.push({ tipo: "concluir", resumo: String(input.resumo_para_kawan ?? ""), urgencia: String(input.urgencia ?? "media") });
      return ok("Resumo enviado ao Kawan. Agradeça e diga que ele responde com o orçamento.");
    default:
      return erro(`ferramenta desconhecida: ${c.name}`);
  }
}
