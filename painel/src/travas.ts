/**
 * Travas do WhatsApp, as mesmas do Garimpo (github.com/matheusmongarde/garimpo, MIT, ver bot-whatsapp/NOTICE.md):
 * horário de envio, pausa geral, limite por dia, limite por contato e intervalo sorteado entre as primeiras
 * mensagens para quem nunca escreveu (o que mais faz o WhatsApp banir um número).
 *
 * Valem para o que sai sozinho (o roteiro) e para o que o Claude Code envia.
 * O que o Kawan escreve no painel ou no celular sai na hora.
 */
import { config } from "./config.js";
import { lerConfig, salvarConfig, um } from "./db.js";
import { ErroValidacao } from "./negocio.js";

export type Travas = {
  pausado: boolean;
  inicio: string; // "08:00"
  fim: string;    // "22:00"
  porDia: number;      // mensagens automáticas e do Claude Code, somadas
  porContato: number;  // só as automáticas, para uma pessoa
  primeirasPorDia: number;
  intervaloMin: number; // minutos entre primeiras mensagens
  intervaloMax: number;
};
const PADRAO: Travas = { pausado: false, inicio: "08:00", fim: "22:00", porDia: 300, porContato: 40, primeirasPorDia: 20, intervaloMin: 20, intervaloMax: 45 };

type Uso = { dia: string; claude: number; primeiras: number; proximaPrimeiraEm: string | null };

export const lerTravas = () => lerConfig<Travas>("travas", PADRAO);

export function salvarTravas(d: Record<string, unknown>) {
  const t = { ...lerTravas() };
  if (d.pausado !== undefined) t.pausado = d.pausado === true || d.pausado === "true";
  for (const k of ["inicio", "fim"] as const) if (d[k] !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(d[k]))) throw new ErroValidacao("horário inválido (use HH:MM)");
    t[k] = String(d[k]);
  }
  const limites = { porDia: [1, 1000], porContato: [1, 200], primeirasPorDia: [0, 50], intervaloMin: [5, 600], intervaloMax: [5, 600] } as const;
  for (const [k, [min, max]] of Object.entries(limites) as [keyof typeof limites, readonly [number, number]][]) if (d[k] !== undefined) {
    const n = Number(d[k]);
    if (d[k] === "" || !Number.isInteger(n) || n < min || n > max) throw new ErroValidacao(`valor fora do permitido (${min} a ${max})`);
    t[k] = n;
  }
  if (t.inicio >= t.fim) throw new ErroValidacao("o horário de início precisa ser antes do fim");
  if (t.intervaloMin > t.intervaloMax) throw new ErroValidacao("o intervalo mínimo não pode ser maior que o máximo");
  salvarConfig("travas", t);
}

/** Dia (AAAA-MM-DD) e hora (HH:MM) no fuso do Kawan. */
function relogio(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: config.fusoHorario, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

function lerUso(em: Date): Uso {
  const { dia } = relogio(em);
  const u = lerConfig<Uso>("travas_uso", { dia, claude: 0, primeiras: 0, proximaPrimeiraEm: null });
  return u.dia === dia ? u : { dia, claude: 0, primeiras: 0, proximaPrimeiraEm: u.proximaPrimeiraEm };
}

/** Primeiro instante do dia de hoje no fuso do Kawan, em ISO (para contar mensagens). */
function inicioDoDia(em: Date) {
  const { hora } = relogio(em);
  const [h, m] = hora.split(":").map(Number);
  return new Date(Math.floor(em.getTime() / 60_000) * 60_000 - (h! * 60 + m!) * 60_000).toISOString();
}

const contar = (sql: string, ...p: string[]) => um<{ n: number }>(sql, ...p)!.n;

/** Por que uma mensagem automática (ou do Claude Code) não pode sair agora. `null` = pode. */
export function bloqueio(telefone: string, em = new Date()): string | null {
  const t = lerTravas();
  if (t.pausado) return "envios pausados no painel";
  const { hora } = relogio(em);
  if (hora < t.inicio || hora >= t.fim) return `fora do horário de envio (${t.inicio} às ${t.fim})`;
  const desde = inicioDoDia(em);
  if (contar("SELECT COUNT(*) AS n FROM mensagens WHERE origem = 'bot' AND em >= ?", desde) + lerUso(em).claude >= t.porDia) return `limite de ${t.porDia} mensagens por dia atingido`;
  if (contar("SELECT COUNT(*) AS n FROM mensagens WHERE origem = 'bot' AND telefone = ? AND em >= ?", telefone, desde) >= t.porContato) return `limite de ${t.porContato} mensagens por dia para este contato atingido`;
  return null;
}

/** Trava só da primeira mensagem para quem nunca escreveu. */
export function bloqueioPrimeira(em = new Date()): string | null {
  const t = lerTravas(), u = lerUso(em);
  if (u.primeiras >= t.primeirasPorDia) return `limite de ${t.primeirasPorDia} primeiras mensagens por dia atingido`;
  if (u.proximaPrimeiraEm && u.proximaPrimeiraEm > em.toISOString()) return `a próxima primeira mensagem só pode sair às ${relogio(new Date(u.proximaPrimeiraEm)).hora} (pausa de ${t.intervaloMin} a ${t.intervaloMax} min)`;
  return null;
}

/** Reserva a vaga ANTES de enviar, para dois pedidos juntos não furarem a pausa. Devolve como desfazer, se o envio falhar. */
export function reservar(o: { claude: boolean; primeira: boolean }, em = new Date()) {
  const antes = lerUso(em), t = lerTravas();
  const u = { ...antes };
  if (o.claude) u.claude++;
  if (o.primeira) {
    u.primeiras++;
    const min = t.intervaloMin + Math.random() * (t.intervaloMax - t.intervaloMin);
    u.proximaPrimeiraEm = new Date(em.getTime() + min * 60_000).toISOString();
  }
  salvarConfig("travas_uso", u);
  return () => {
    const agora = lerUso(em);
    salvarConfig("travas_uso", {
      ...agora,
      claude: Math.max(0, agora.claude - (o.claude ? 1 : 0)),
      primeiras: Math.max(0, agora.primeiras - (o.primeira ? 1 : 0)),
      proximaPrimeiraEm: o.primeira && agora.proximaPrimeiraEm === u.proximaPrimeiraEm ? antes.proximaPrimeiraEm : agora.proximaPrimeiraEm,
    } satisfies Uso);
  };
}

/** Situação para a tela e para o Claude Code. */
export function resumoTravas(em = new Date()) {
  const t = lerTravas(), u = lerUso(em);
  const enviadas = contar("SELECT COUNT(*) AS n FROM mensagens WHERE origem = 'bot' AND em >= ?", inicioDoDia(em)) + u.claude;
  return { ...t, bloqueio: bloqueio("", em), bloqueioPrimeira: bloqueioPrimeira(em), enviadasHoje: enviadas, primeirasHoje: u.primeiras };
}

// ------------------------------------------------------------------ quem faz a triagem

export type ModoAtendente = "roteiro" | "desligado";
/** Um modo "ia" salvo antes da retirada das outras IAs vale como roteiro. */
export const lerAtendente = (): { modo: ModoAtendente } => ({ modo: lerConfig<{ modo: string }>("atendente", { modo: "roteiro" }).modo === "desligado" ? "desligado" : "roteiro" });
export function salvarAtendente(modo: unknown) {
  if (modo !== "roteiro" && modo !== "desligado") throw new ErroValidacao("modo inválido");
  salvarConfig("atendente", { modo });
}
