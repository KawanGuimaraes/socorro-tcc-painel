/** Uma mensagem que chegou, já no formato comum a todos os canais. */
export type Recebida = {
  id: string;
  /** Telefone de quem mandou, só dígitos, com 55. */
  telefone: string;
  nome: string | null;
  texto: string;
  em: Date;
  /** Arquivo anexado (o trabalho, o modelo da faculdade, prints do orientador...). */
  arquivo?: { nome: string; mime: string; baixar: () => Promise<Buffer> } | null;
  /** Mensagem de voz: fica guardada em .ogg para o Kawan ouvir. */
  audio?: { nome: string; mime: string; baixar: () => Promise<Buffer> } | null;
};

export type Canal = {
  nome: string;
  enviar(telefone: string, texto: string): Promise<void>;
  /** Só Baileys: o número que existe no WhatsApp (testa com e sem o nono dígito) ou null se nenhum existir. */
  verificar?(telefone: string): Promise<string | null>;
  /** Só Baileys: desconecta este aparelho, apaga a sessão e gera um QR novo. */
  novaSessao?(): Promise<void>;
  /** Só Baileys: situação atual da conexão. */
  estado?(): "conectando" | "conectado" | "caiu" | "deslogado";
};
