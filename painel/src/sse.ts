import type http from "node:http";

/** Avisos em tempo real para as abas abertas do painel (Server-Sent Events). */
const clientes = new Set<http.ServerResponse>();

export function assinar(res: http.ServerResponse) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  res.write("retry: 3000\n\n");
  clientes.add(res);
  const batida = setInterval(() => res.write(": ok\n\n"), 25_000);
  res.on("close", () => { clearInterval(batida); clientes.delete(res); });
}

export function avisar(tipo: string, dados: unknown) {
  const linha = `event: ${tipo}\ndata: ${JSON.stringify(dados)}\n\n`;
  for (const c of clientes) c.write(linha);
}
