/**
 * Regras do atendimento que não dependem de IA: resposta automática, pedido para parar e formato do número.
 * Adaptado de src/lib/regras.ts e src/lib/telefone.ts do projeto Garimpo (github.com/matheusmongarde/garimpo),
 * licença MIT, © 2026 Matheus Mongarde. Ver NOTICE.md.
 */

const AUTOMATICAS = [
  /mensagem autom[aá]tica|resposta autom[aá]tica|atendimento autom[aá]tico|assistente virtual/i,
  /\bobrigad[oa] (pelo|por) (seu |sua )?(contato|entrar em contato|mensagem)/i,
  /agradece(mos)?\s+(o\s+|a\s+|pelo\s+|pela\s+)?(seu|sua)\s+(contato|mensagem)/i,
  /(retornaremos|responderemos|entraremos em contato)\b.*\b(breve|assim que poss[ií]vel|hor[aá]rio)/i,
  /\bno momento (n[aã]o (podemos|posso|estamos|estou)|estamos (ausentes|fechados))\b/i,
];

/** A mensagem parece a saudação ou a ausência automática de um WhatsApp Business? */
export const pareceAutomatica = (texto: string) => AUTOMATICAS.some((r) => r.test(texto));

/** Resposta em menos de 10 s à nossa PRIMEIRA mensagem quase sempre é robô. Só vale para quem nunca tinha escrito. */
export const RAPIDA_DEMAIS_MS = 10_000;

const PARAR = /^\s*(?:por favor,?\s*)?(?:pare?|parar|stop|sair|descadastrar|me tir(?:a|e) (?:da|dessa) lista|(?:pare?|parem) de (?:me )?(?:mandar|enviar)(?: mensage(?:m|ns))?|n[aã]o (?:quero|desejo) (?:mais )?receber(?: mais)?(?: mensage(?:m|ns))?|n[aã]o me (?:mand[ea]|envi[ea])m? mais (?:mensage(?:m|ns)|nada))(?:,?\s*por favor)?\s*[.!]*\s*$/i;

/** A pessoa pediu para não receber mais mensagens (a mensagem inteira é o pedido, para não confundir com outra conversa). */
export const pedeParar = (texto: string) => PARAR.test(texto);

/** Só dígitos, com 55 na frente quando for um número brasileiro sem o código do país. */
export function normalizarNumero(numero: string) {
  const d = numero.replace(/\D/g, "").replace(/^0+/, "");
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}

/** O número como veio e, se for celular brasileiro, a outra forma: com ou sem o nono dígito. */
export function variantes(numero: string) {
  const d = normalizarNumero(numero);
  const m = d.match(/^55(\d{2})(9?)([6-9]\d{7})$/);
  if (!m) return [d];
  const outra = m[2] ? `55${m[1]}${m[3]}` : `55${m[1]}9${m[3]}`;
  return [d, outra];
}
