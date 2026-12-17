/**
 * Cifra as chaves de API guardadas no banco (AES-256-GCM), como no Garimpo.
 * Segredo: PAINEL_SEGREDO no painel/.env ou, se não houver, um arquivo aleatório em
 * painel/dados/.segredo criado na primeira vez. Banco e segredo ficam fora do git.
 * Quem copiar só o painel.db não lê as chaves; quem copiar a pasta dados/ inteira, lê.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { PASTA_DADOS } from "./config.js";

let cache: Buffer | null = null;
function segredo() {
  if (cache) return cache;
  const env = process.env.PAINEL_SEGREDO?.trim();
  if (env && env.length >= 16) return (cache = crypto.createHash("sha256").update(env).digest());
  const arq = path.join(PASTA_DADOS, ".segredo");
  if (!fs.existsSync(arq)) fs.writeFileSync(arq, crypto.randomBytes(32).toString("base64url"), { mode: 0o600 });
  return (cache = crypto.createHash("sha256").update(fs.readFileSync(arq, "utf8").trim()).digest());
}

export function cifrar(texto: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", segredo(), iv);
  const corpo = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${corpo.toString("base64url")}`;
}

export function decifrar(cifrado: string | null | undefined): string | null {
  const [v, iv, tag, corpo] = String(cifrado ?? "").split(".");
  if (v !== "v1" || !iv || !tag || !corpo) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", segredo(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(corpo, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const aleatorio = (bytes = 24) => crypto.randomBytes(bytes).toString("base64url").replace(/[^A-Za-z0-9]/g, "");
export function iguais(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
