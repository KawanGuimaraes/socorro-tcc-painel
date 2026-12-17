/**
 * Conexões → IA, no mesmo esquema do Garimpo (src/lib/ia/modelo.ts e src/lib/catalogo.ts, MIT):
 * cada provedor tem chave e modelo, a chave fica cifrada no banco, um provedor fica "ativo",
 * e uma função só (chamarCom) fala com qualquer um deles.
 *
 * Também guarda o "modo do atendente" do WhatsApp: roteiro (sem IA), ia (o provedor ativo) ou desligado.
 */
import { cifrar, decifrar } from "./cripto.js";
import { lerConfig, salvarConfig } from "./db.js";
import { ErroValidacao } from "./negocio.js";

export type Campo = { id: string; rotulo: string; secreto?: boolean; exemplo?: string; sugestoes?: string[]; dica?: string; opcional?: boolean };
export type Provedor = { id: string; nome: string; resumo: string; gratis?: string; privacidade?: string; ondePegar?: { texto: string; link: string }; campos: Campo[] };

export const PROVEDORES: Provedor[] = [
  {
    id: "google",
    nome: "Gemini (Google)",
    resumo: "Tem cota grátis no Google AI Studio, sem cartão. Bom para testar sem pagar em dólar.",
    gratis: "Grátis dentro da cota diária do Google AI Studio.",
    privacidade: "No plano grátis, o Google usa o que você manda para melhorar os produtos dele. Para conversas de clientes reais, ative o faturamento no AI Studio ou troque de IA (LGPD).",
    ondePegar: { texto: "Google AI Studio → Get API key", link: "https://aistudio.google.com/apikey" },
    campos: [
      { id: "chave", rotulo: "Chave de API", secreto: true, exemplo: "AIza…" },
      { id: "modelo", rotulo: "Modelo", exemplo: "gemini-3.8-flash", sugestoes: ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"], dica: "Os modelos flash e flash-lite têm cota grátis." },
    ],
  },
  {
    id: "anthropic",
    nome: "Claude (Anthropic)",
    resumo: "O que escreve mais como gente e segue melhor as regras do Socorro TCC. Pago por uso (em dólar).",
    ondePegar: { texto: "Console da Anthropic → API keys", link: "https://console.anthropic.com/settings/keys" },
    campos: [
      { id: "chave", rotulo: "Chave de API", secreto: true, exemplo: "sk-ant-…" },
      { id: "modelo", rotulo: "Modelo", exemplo: "claude-haiku-5-5", sugestoes: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"], dica: "Haiku é o mais barato e dá conta da triagem." },
    ],
  },
  {
    id: "openai",
    nome: "ChatGPT (OpenAI)",
    resumo: "Os modelos GPT pela API da OpenAI. Pago por uso.",
    ondePegar: { texto: "OpenAI → API keys", link: "https://platform.openai.com/api-keys" },
    campos: [
      { id: "chave", rotulo: "Chave de API", secreto: true, exemplo: "sk-…" },
      { id: "modelo", rotulo: "Modelo", exemplo: "gpt-5-mini", sugestoes: ["gpt-5-mini", "gpt-5"] },
    ],
  },
  {
    id: "openrouter",
    nome: "OpenRouter",
    resumo: "Uma chave só para Claude, GPT, Gemini, Llama e outros. Alguns modelos terminados em :free são grátis.",
    gratis: "Modelos com :free no nome não cobram (com limite de uso).",
    privacidade: "Modelos grátis podem guardar o que você manda. Veja a política de cada um no OpenRouter.",
    ondePegar: { texto: "OpenRouter → Keys", link: "https://openrouter.ai/settings/keys" },
    campos: [
      { id: "chave", rotulo: "Chave de API", secreto: true, exemplo: "sk-or-…" },
      { id: "modelo", rotulo: "Modelo", exemplo: "anthropic/claude-haiku-5.5", sugestoes: ["anthropic/claude-haiku-5.5", "openai/gpt-5-mini", "google/gemini-3.8-flash"] },
    ],
  },
  {
    id: "compativel",
    nome: "Outra (compatível com OpenAI)",
    resumo: "Qualquer endereço /chat/completions: Groq, Ollama ou LM Studio rodando no seu PC (grátis e sem mandar nada para fora).",
    campos: [
      { id: "url", rotulo: "Endereço base", exemplo: "http://127.0.0.1:11434/v1", dica: "Até o /v1 (sem /chat/completions). Ollama: http://127.0.0.1:11434/v1" },
      { id: "chave", rotulo: "Chave de API", secreto: true, opcional: true, dica: "Ollama e LM Studio não pedem chave." },
      { id: "modelo", rotulo: "Modelo", exemplo: "llama3.3" },
    ],
  },
];

const NOME = Object.fromEntries(PROVEDORES.map((p) => [p.id, p.nome.split(" (")[0]]));
const BASE: Record<string, string> = { openai: "https://api.openai.com/v1", openrouter: "https://openrouter.ai/api/v1" };

// ------------------------------------------------------------------ configuração guardada

type Valores = Record<string, string>;
type ConfigIa = { ativo: string | null; provedores: Record<string, Valores> };
const CONFIG_PADRAO: ConfigIa = { ativo: null, provedores: {} };

export type ModoAtendente = "roteiro" | "ia" | "desligado";
type ConfigAtendente = { modo: ModoAtendente };

export const lerAtendente = () => lerConfig<ConfigAtendente>("atendente", { modo: "roteiro" });
export function salvarAtendente(modo: unknown) {
  if (!["roteiro", "ia", "desligado"].includes(String(modo))) throw new ErroValidacao("modo inválido");
  if (modo === "ia" && !lerConfig<ConfigIa>("ia", CONFIG_PADRAO).ativo) throw new ErroValidacao("Ligue uma IA antes (salve a chave e clique em Usar esta).");
  salvarConfig("atendente", { modo });
}

/** Valores de um provedor com a chave já decifrada (só para uso interno, nunca para a tela). */
function valoresDe(id: string): Valores | null {
  const v = lerConfig<ConfigIa>("ia", CONFIG_PADRAO).provedores[id];
  if (!v) return null;
  return { ...v, chave: v.chave ? decifrar(v.chave) ?? "" : "" };
}

export function salvarProvedor(id: string, d: Record<string, unknown>) {
  const p = PROVEDORES.find((x) => x.id === id);
  if (!p) throw new ErroValidacao("IA desconhecida");
  const cfg = lerConfig<ConfigIa>("ia", CONFIG_PADRAO);
  const atual = cfg.provedores[id] ?? {};
  const novo: Valores = { ...atual };
  for (const c of p.campos) {
    const v = d[c.id];
    if (v === undefined) continue;
    const s = String(v).trim();
    if (c.secreto) { if (s) novo[c.id] = cifrar(s); } // vazio = manter a chave que já estava
    else novo[c.id] = s.slice(0, 300);
  }
  if (!novo.modelo) throw new ErroValidacao("escolha um modelo");
  if (id === "compativel" && !/^https?:\/\/\S+$/.test(novo.url ?? "")) throw new ErroValidacao("endereço base inválido");
  if (id !== "compativel" && !novo.chave) throw new ErroValidacao("cole a chave de API");
  cfg.provedores[id] = novo;
  salvarConfig("ia", cfg);
}

export function ativarProvedor(id: string | null) {
  const cfg = lerConfig<ConfigIa>("ia", CONFIG_PADRAO);
  if (id && !cfg.provedores[id]) throw new ErroValidacao("salve a chave desse provedor antes");
  cfg.ativo = id;
  salvarConfig("ia", cfg);
  if (!id && lerAtendente().modo === "ia") salvarConfig("atendente", { modo: "roteiro" });
}

export function removerProvedor(id: string) {
  const cfg = lerConfig<ConfigIa>("ia", CONFIG_PADRAO);
  delete cfg.provedores[id];
  if (cfg.ativo === id) ativarProvedor(null), (cfg.ativo = null);
  salvarConfig("ia", cfg);
}

/** Para a tela: provedores, o que está salvo (chave só com o final) e qual está ativo. */
export function resumoIa() {
  const cfg = lerConfig<ConfigIa>("ia", CONFIG_PADRAO);
  return {
    ativo: cfg.ativo,
    atendente: lerAtendente().modo,
    provedores: PROVEDORES.map((p) => {
      const v = cfg.provedores[p.id];
      const chave = v?.chave ? decifrar(v.chave) : null;
      return { ...p, salvo: Boolean(v), valores: v ? { modelo: v.modelo ?? "", url: v.url ?? "", chave: chave ? `••••${chave.slice(-4)}` : "" } : null };
    }),
  };
}

// ------------------------------------------------------------------ chamada

export class ErroIa extends Error {}
export type MensagemIa = { papel: "usuario" | "assistente"; texto: string };

const mascarar = (t: string, chave: string) => (chave ? t.split(chave).join("[chave]") : t).replace(/(sk-ant-[\w-]+|sk-[\w-]{4,}|AIza[\w-]{10,}|Bearer\s+\S+)/g, "[chave]");

function erroHttp(p: string, status: number, corpo: string, chave: string) {
  const c = corpo.toLowerCase(), n = NOME[p] ?? p;
  if (status === 402 || /credit balance|insufficient_quota|insufficient balance|exceeded your current quota|billing/.test(c)) return new ErroIa(`${n}: a conta está sem crédito ou a cota grátis do dia acabou.`);
  if (status === 401 || status === 403 || /invalid api key|incorrect api key|invalid x-api-key|api key not valid|authentication_error/.test(c)) return new ErroIa(`${n}: a chave não foi aceita.`);
  if (status === 404 || /model_not_found|not_found_error|is not found|does not exist|invalid model|unknown model/.test(c)) return new ErroIa(`${n}: esse modelo não existe ou a conta não tem acesso a ele.`);
  if (status === 429) return new ErroIa(`${n}: limite de uso atingido (na cota grátis, é por minuto e por dia). Tente daqui a pouco.`);
  if (status >= 500) return new ErroIa(`${n}: fora do ar agora.`);
  return new ErroIa(`${n} respondeu ${status}: ${mascarar(corpo, chave).slice(0, 240)}`);
}

async function buscar(p: string, url: string, init: RequestInit, ms: number) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    const nome = e instanceof Error ? e.name : "";
    throw new ErroIa(nome === "TimeoutError" || nome === "AbortError" ? `${NOME[p] ?? p}: demorou demais para responder.` : `${NOME[p] ?? p}: sem conexão.`);
  }
}

export async function chamarCom(p: { provedor: string; valores: Valores; sistema: string; mensagens: MensagemIa[]; json?: boolean; maxTokens?: number; timeoutMs?: number }): Promise<string> {
  const chave = p.valores.chave ?? "";
  const modelo = (p.valores.modelo ?? "").trim();
  const max = p.maxTokens ?? 1500;
  const ms = p.timeoutMs ?? 60_000;
  if (!modelo) throw new ErroIa("Escolha um modelo em Conexões → IA.");

  if (p.provedor === "anthropic") {
    const r = await buscar(p.provedor, "https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": chave, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: modelo, max_tokens: max, system: p.sistema, messages: p.mensagens.map((m) => ({ role: m.papel === "usuario" ? "user" : "assistant", content: m.texto })) }),
    }, ms);
    if (!r.ok) throw erroHttp(p.provedor, r.status, await r.text(), chave);
    const d = (await r.json()) as { content?: { type: string; text?: string }[]; stop_reason?: string };
    if (d.stop_reason === "refusal") throw new ErroIa("Claude se recusou a responder.");
    return (d.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  }

  if (p.provedor === "google") {
    const r = await buscar(p.provedor, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": chave },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: p.sistema }] },
        contents: p.mensagens.map((m) => ({ role: m.papel === "usuario" ? "user" : "model", parts: [{ text: m.texto }] })),
        generationConfig: { maxOutputTokens: max, ...(p.json ? { responseMimeType: "application/json" } : {}) },
      }),
    }, ms);
    if (!r.ok) throw erroHttp(p.provedor, r.status, await r.text(), chave);
    const d = (await r.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] };
    const c = d.candidates?.[0];
    if (c?.finishReason === "SAFETY") throw new ErroIa("Gemini se recusou a responder.");
    return (c?.content?.parts ?? []).filter((x) => !x.thought && x.text).map((x) => x.text).join("").trim();
  }

  const url = p.provedor === "compativel" ? (p.valores.url ?? "").replace(/\/+$/, "") : BASE[p.provedor];
  if (!url) throw new ErroIa(`IA desconhecida: ${p.provedor}`);
  const r = await buscar(p.provedor, `${url}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(chave ? { authorization: `Bearer ${chave}` } : {}),
      ...(p.provedor === "openrouter" ? { "X-Title": "Painel Socorro TCC" } : {}),
    },
    body: JSON.stringify({
      model: modelo,
      messages: [{ role: "system", content: p.sistema }, ...p.mensagens.map((m) => ({ role: m.papel === "usuario" ? "user" : "assistant", content: m.texto }))],
      ...(p.provedor === "openai" ? { max_completion_tokens: max } : { max_tokens: max }),
      ...(p.json && p.provedor === "openai" ? { response_format: { type: "json_object" } } : {}),
    }),
  }, ms);
  if (!r.ok) throw erroHttp(p.provedor, r.status, await r.text(), chave);
  const d = (await r.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] };
  const e = d.choices?.[0];
  if (e?.message?.refusal) throw new ErroIa("A IA se recusou a responder.");
  return (e?.message?.content ?? "").trim();
}

/** Chama a IA ativa em Conexões. Sem nenhuma ligada: ErroIa. */
export async function chamarIa(p: { sistema: string; mensagens: MensagemIa[]; json?: boolean; maxTokens?: number }) {
  const ativo = lerConfig<ConfigIa>("ia", CONFIG_PADRAO).ativo;
  const valores = ativo ? valoresDe(ativo) : null;
  if (!ativo || !valores) throw new ErroIa("Nenhuma IA ligada. Conecte uma em Conexões → IA.");
  return chamarCom({ ...p, provedor: ativo, valores });
}

export const iaAtiva = () => {
  const a = lerConfig<ConfigIa>("ia", CONFIG_PADRAO).ativo;
  return a ? { id: a, nome: NOME[a] ?? a, modelo: lerConfig<ConfigIa>("ia", CONFIG_PADRAO).provedores[a]?.modelo ?? "" } : null;
};

/** Botão "Testar": uma chamada mínima. */
export async function testarIa(id: string) {
  const v = valoresDe(id);
  if (!v) return { ok: false, mensagem: "Salve a chave antes de testar." };
  try {
    const t = await chamarCom({ provedor: id, valores: v, sistema: "Responda só com a palavra OK.", mensagens: [{ papel: "usuario", texto: "Teste de conexão. Responda OK." }], maxTokens: 64, timeoutMs: 30_000 });
    return { ok: true, mensagem: `${NOME[id]} respondeu (${v.modelo}): "${t.slice(0, 40)}"` };
  } catch (e) {
    return { ok: false, mensagem: e instanceof Error ? e.message : String(e) };
  }
}
