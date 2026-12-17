try { process.loadEnvFile(); } catch { /* sem .env: usa só o ambiente do processo */ }

const num = (v: string | undefined, padrao: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : padrao);

export const config = {
  canal: (process.env.CANAL || "baileys") as "meta" | "baileys",
  porta: num(process.env.PORTA, 3000),
  esperaMs: num(process.env.ESPERA_SEGUNDOS, 8) * 1000,
  modelo: process.env.CLAUDE_MODELO || "claude-opus-5-5",
  dono: (process.env.DONO_WHATSAPP || "").replace(/\D/g, ""),
  meta: {
    token: process.env.META_TOKEN || "",
    phoneNumberId: process.env.META_PHONE_NUMBER_ID || "",
    verifyToken: process.env.META_VERIFY_TOKEN || "",
    appSecret: process.env.META_APP_SECRET || "",
    graph: process.env.META_GRAPH_URL || `https://graph.facebook.com/${process.env.META_GRAPH_VERSAO || "v26.0"}`,
  },
  pastaDados: process.env.PASTA_DADOS || "dados",
};
