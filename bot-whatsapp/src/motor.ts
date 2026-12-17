import type { Lead } from "./armazenamento.js";

/**
 * "Motor" da triagem: recebe o lead e o texto novo da pessoa, devolve o que responder e o que fazer.
 * Há três: o Claude com ferramentas (triagem.ts, padrão quando o bot roda sozinho com ANTHROPIC_API_KEY),
 * qualquer IA que responda JSON (triagem-json.ts, usado pelo painel com Gemini, OpenAI etc.)
 * e o roteiro de perguntas fixas, sem IA nenhuma (roteiro.ts).
 */
export type Acao =
  | { tipo: "encaminhar"; motivo: string }
  | { tipo: "concluir"; resumo: string; urgencia: string };

export type ResultadoTurno = { respostas: string[]; acoes: Acao[] };

export type Motor = { nome: string; responder(lead: Lead, textoNovo: string): Promise<ResultadoTurno> };

export const CAMPOS = [
  "nome", "tipo_trabalho", "curso", "instituicao", "etapa_atual", "prazo_entrega", "data_defesa",
  "normas_exigidas", "exigencias_orientador", "servicos_desejados", "principais_preocupacoes", "email", "observacoes",
] as const;
export type Campo = (typeof CAMPOS)[number];

/** Grava um campo na ficha (servicos_desejados vira lista). */
export function registrar(lead: Lead, campo: string, valor: unknown) {
  const v = String(valor ?? "").trim().slice(0, 1000);
  if (!CAMPOS.includes(campo as Campo) || !v) return false;
  if (campo === "servicos_desejados") lead.ficha.servicos_desejados = v.split(/,|;|\n/).map((s) => s.trim()).filter(Boolean);
  else lead.ficha[campo as Exclude<Campo, "servicos_desejados">] = v;
  return true;
}

/** Pedido explícito de falar com gente (vale para o roteiro e como rede de segurança). */
export const PEDE_HUMANO = /\b(falar|conversar)\s+com\s+(uma?\s+)?(pessoa|humano|atendente|algu[eé]m|o\s+kawan|voc[eê]s?)\b|\b(atendente|humano)\b.*\?|\bquero\s+(um|o)\s+(humano|atendente)\b/i;
