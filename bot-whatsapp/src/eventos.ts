import { EventEmitter } from "node:events";

import type { Lead } from "./armazenamento.js";

/**
 * Avisos que o bot emite para quem quiser ouvir (o painel local, por exemplo).
 * Rodando sozinho (`npm start`), ninguém escuta e nada muda no comportamento do bot.
 */
export type EventosBot = {
  /** Novo QR code para conectar o WhatsApp (texto bruto; o painel desenha a imagem). */
  qr: [qr: string];
  conexao: [estado: "conectando" | "conectado" | "caiu" | "deslogado", detalhe?: string];
  /** A ficha do lead foi salva (cada mensagem processada salva de novo). */
  lead: [lead: Lead];
  triagem: [dados: { lead: Lead; resumo: string; urgencia: string; caminho: string }];
  encaminhado: [dados: { lead: Lead; motivo: string }];
  /** Toda mensagem individual que passa pelo bot, nos dois sentidos. `origem`: cliente, bot ou kawan. */
  mensagem: [dados: { telefone: string; nome: string | null; texto: string; arquivo?: string; origem: "cliente" | "bot" | "kawan"; em: Date }];
};

export const eventos = new EventEmitter<EventosBot>();
