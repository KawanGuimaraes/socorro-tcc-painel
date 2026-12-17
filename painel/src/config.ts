/**
 * Configuração do painel. Lê `painel/.env` e, para o WhatsApp e o Claude, `bot-whatsapp/.env`.
 * Nada de segredo fica no código: chaves e senhas ficam só nesses .env (fora do git) e
 * os tokens das redes ficam no banco local (dados/painel.db, também fora do git).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ_PAINEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RAIZ_BOT = path.resolve(RAIZ_PAINEL, "..", "bot-whatsapp");

// process.loadEnvFile não sobrescreve o que já existe? Para não depender disso, aplicamos à mão:
// o que vier primeiro vale (ambiente do processo > painel/.env > bot-whatsapp/.env).
function carregarEnv(arquivo: string) {
  if (!fs.existsSync(arquivo)) return;
  const conteudo = fs.readFileSync(arquivo, "utf8");
  for (const linha of conteudo.split(/\r?\n/)) {
    const m = linha.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let valor = m[2]!;
    const aspas = valor.match(/^(["'])(.*)\1(?:\s+#.*)?$/);
    if (aspas) valor = aspas[2]!;
    else valor = valor.replace(/\s+#.*$/, "");
    if (process.env[m[1]!] === undefined) process.env[m[1]!] = valor;
  }
}
carregarEnv(path.join(RAIZ_PAINEL, ".env"));
carregarEnv(path.join(RAIZ_BOT, ".env"));

const num = (v: string | undefined, padrao: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : padrao);

export const PASTA_DADOS = path.resolve(RAIZ_PAINEL, process.env.PAINEL_PASTA_DADOS || "dados");

export const config = {
  porta: num(process.env.PAINEL_PORTA, 4500),
  semWhatsapp: process.argv.includes("--sem-whatsapp") || process.env.PAINEL_WHATSAPP === "desligado",
  fusoHorario: process.env.PAINEL_FUSO || "America/Sao_Paulo",
  dono: (process.env.DONO_WHATSAPP || "").replace(/\D/g, ""),
  /** Lembrete no seu WhatsApp quando um post agendado precisa ser publicado à mão. */
  lembreteWhatsapp: (process.env.PAINEL_LEMBRETE_WHATSAPP || "sim") !== "nao",
  /** Endereço público onde a mídia pode ser lida (opcional; o Instagram exige URL pública para imagens). */
  urlPublicaMidia: (process.env.PAINEL_URL_PUBLICA_MIDIA || "").replace(/\/+$/, ""),
  instagram: {
    versao: process.env.INSTAGRAM_GRAPH_VERSAO || "v25.0",
  },
  tiktok: {
    clientKey: process.env.TIKTOK_CLIENT_KEY || "",
    clientSecret: process.env.TIKTOK_CLIENT_SECRET || "",
    /** "rascunho": vai para a caixa de entrada do TikTok e você finaliza no app. "direto": publica (privado até o app ser auditado). */
    modo: (process.env.TIKTOK_MODO || "rascunho") as "rascunho" | "direto",
  },
  youtube: {
    clientId: process.env.YOUTUBE_CLIENT_ID || "",
    clientSecret: process.env.YOUTUBE_CLIENT_SECRET || "",
    privacidade: (process.env.YOUTUBE_PRIVACIDADE || "public") as "public" | "unlisted" | "private",
  },
};

export const urlBase = () => `http://localhost:${config.porta}`;
