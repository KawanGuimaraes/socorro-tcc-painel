import http from "node:http";

import { motorAtual, receber, usarCanal } from "./atendimento.js";
import { assinaturaValida, canalMeta, lerWebhook, verificarWebhook } from "./canal/meta.js";
import { config } from "./config.js";

const MAX_CORPO = 2_000_000;

async function lerCorpo(req: http.IncomingMessage) {
  const partes: Buffer[] = [];
  let tamanho = 0;
  for await (const p of req) {
    tamanho += (p as Buffer).length;
    if (tamanho > MAX_CORPO) throw new Error("corpo grande demais");
    partes.push(p as Buffer);
  }
  return Buffer.concat(partes).toString("utf8");
}

async function main() {
  if (config.canal === "baileys") {
    console.warn("[aviso] Conexão por QR code (não oficial): use um número só para o Socorro TCC; o WhatsApp pode banir números que usam automação.");
    const { iniciarBaileys } = await import("./canal/baileys.js");
    usarCanal(await iniciarBaileys(receber));
  } else {
    if (!config.meta.token || !config.meta.phoneNumberId) console.warn("[aviso] META_TOKEN ou META_PHONE_NUMBER_ID vazios: o bot não conseguirá responder.");
    if (!config.meta.appSecret) console.warn("[aviso] META_APP_SECRET vazio: o webhook aceita qualquer remetente. Preencha antes de colocar no ar.");
    usarCanal(canalMeta);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/saude") return void res.end("ok");
      if (url.pathname === "/webhook" && config.canal === "meta") {
        if (req.method === "GET") {
          const desafio = verificarWebhook(url.searchParams);
          res.writeHead(desafio ? 200 : 403);
          return void res.end(desafio ?? "proibido");
        }
        if (req.method === "POST") {
          const bruto = await lerCorpo(req);
          if (!assinaturaValida(bruto, req.headers["x-hub-signature-256"] as string | undefined ?? null)) {
            res.writeHead(401);
            return void res.end();
          }
          // Responde 200 na hora (a Meta reenvia se demorar) e processa em segundo plano.
          res.writeHead(200);
          res.end();
          for (const m of lerWebhook(bruto)) receber(m);
          return;
        }
      }
      res.writeHead(404);
      res.end();
    } catch (e) {
      console.error("[http]", e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(config.porta, () => console.log(`[socorro-tcc] atendimento no ar na porta ${config.porta} · canal ${config.canal} · triagem: ${motorAtual()}${motorAtual() === "claude" ? ` (${config.modelo})` : ""}`));
}

void main();
