/**
 * Banco local (SQLite que já vem no Node 22, sem instalar nada). Arquivo: painel/dados/painel.db.
 * Faça backup copiando esse arquivo (com o painel fechado) ou pelo botão "Baixar backup".
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { PASTA_DADOS } from "./config.js";

export const ETAPAS = [
  { id: "lead", nome: "Lead" },
  { id: "orcamento", nome: "Orçamento enviado" },
  { id: "pago", nome: "Pagamento registrado" },
  { id: "em_andamento", nome: "Em andamento" },
  { id: "entregue", nome: "Entregue" },
  { id: "revisao", nome: "Em revisão" },
  { id: "concluido", nome: "Concluído" },
  { id: "perdido", nome: "Perdido / cancelado" },
] as const;
export type Etapa = (typeof ETAPAS)[number]["id"];
export const nomeEtapa = (id: string) => ETAPAS.find((e) => e.id === id)?.nome ?? id;

const MIGRACOES: string[] = [
  // 1: estrutura inicial
  `
  CREATE TABLE clientes (
    id INTEGER PRIMARY KEY,
    nome TEXT,
    telefone TEXT UNIQUE,
    email TEXT,
    curso TEXT,
    instituicao TEXT,
    origem TEXT,
    observacoes TEXT,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE pedidos (
    id INTEGER PRIMARY KEY,
    cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
    titulo TEXT,
    tipo_trabalho TEXT,
    servicos TEXT,
    etapa TEXT NOT NULL DEFAULT 'lead',
    etapa_desde TEXT NOT NULL,
    urgencia TEXT,
    valor_centavos INTEGER,
    prazo_entrega TEXT,
    data_defesa TEXT,
    resumo_triagem TEXT,
    ficha_json TEXT,
    origem TEXT,
    motivo_perda TEXT,
    observacoes TEXT,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX pedidos_cliente ON pedidos(cliente_id);
  CREATE INDEX pedidos_etapa ON pedidos(etapa);
  CREATE TABLE pagamentos (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    valor_centavos INTEGER NOT NULL,
    tipo TEXT NOT NULL DEFAULT 'integral',
    metodo TEXT NOT NULL DEFAULT 'pix',
    pago_em TEXT NOT NULL,
    observacao TEXT,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE entregas (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    descricao TEXT NOT NULL,
    arquivo TEXT,
    entregue_em TEXT NOT NULL,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE revisoes (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    descricao TEXT NOT NULL,
    solicitada_em TEXT NOT NULL,
    prazo TEXT,
    status TEXT NOT NULL DEFAULT 'aberta',
    concluida_em TEXT,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE reclamacoes (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER REFERENCES pedidos(id) ON DELETE CASCADE,
    cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
    descricao TEXT NOT NULL,
    gravidade TEXT NOT NULL DEFAULT 'media',
    status TEXT NOT NULL DEFAULT 'aberta',
    resolucao TEXT,
    aberta_em TEXT NOT NULL,
    resolvida_em TEXT,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE historico (
    id INTEGER PRIMARY KEY,
    cliente_id INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
    pedido_id INTEGER REFERENCES pedidos(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL,
    texto TEXT NOT NULL,
    em TEXT NOT NULL
  );
  CREATE INDEX historico_cliente ON historico(cliente_id, em);
  CREATE TABLE mensagens (
    id INTEGER PRIMARY KEY,
    telefone TEXT NOT NULL,
    origem TEXT NOT NULL,
    texto TEXT,
    arquivo TEXT,
    em TEXT NOT NULL
  );
  CREATE INDEX mensagens_tel ON mensagens(telefone, em);
  CREATE TABLE contas_sociais (
    plataforma TEXT PRIMARY KEY,
    conta_id TEXT,
    conta_nome TEXT,
    token TEXT,
    refresh_token TEXT,
    expira_em TEXT,
    escopos TEXT,
    conectado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE posts (
    id INTEGER PRIMARY KEY,
    titulo TEXT NOT NULL,
    legenda TEXT,
    plataformas TEXT NOT NULL,
    midia_caminho TEXT,
    midia_url TEXT,
    agendado_para TEXT,
    status TEXT NOT NULL DEFAULT 'rascunho',
    resultados_json TEXT NOT NULL DEFAULT '{}',
    metricas_manuais_json TEXT NOT NULL DEFAULT '{}',
    lembrete_enviado INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE metricas (
    id INTEGER PRIMARY KEY,
    plataforma TEXT NOT NULL,
    dados_json TEXT NOT NULL,
    coletado_em TEXT NOT NULL
  );
  CREATE INDEX metricas_plat ON metricas(plataforma, coletado_em);
  `,
  // 2: conexões (IA), chaves da API para o Claude Code e rascunhos de resposta
  `
  CREATE TABLE config (
    chave TEXT PRIMARY KEY,
    valor TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE chaves_api (
    id INTEGER PRIMARY KEY,
    nome TEXT NOT NULL,
    prefixo TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    ativa INTEGER NOT NULL DEFAULT 1,
    chamadas INTEGER NOT NULL DEFAULT 0,
    ultimo_uso_em TEXT,
    criado_em TEXT NOT NULL
  );
  CREATE TABLE rascunhos (
    id INTEGER PRIMARY KEY,
    telefone TEXT NOT NULL,
    texto TEXT NOT NULL,
    autor TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',
    criado_em TEXT NOT NULL,
    resolvido_em TEXT
  );
  CREATE INDEX rascunhos_tel ON rascunhos(telefone, status);
  `,
  // 3: área de trabalho do pedido (checklist e pareceres no formato de banca)
  `
  CREATE TABLE checklist (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    grupo TEXT NOT NULL,
    texto TEXT NOT NULL,
    feito INTEGER NOT NULL DEFAULT 0,
    observacao TEXT,
    ordem INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX checklist_pedido ON checklist(pedido_id, ordem);
  CREATE TABLE pareceres (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    versao INTEGER NOT NULL,
    arquivo_avaliado TEXT,
    nota_final REAL,
    criterios_json TEXT NOT NULL DEFAULT '[]',
    correcoes_json TEXT NOT NULL DEFAULT '[]',
    resumo TEXT,
    autor TEXT NOT NULL,
    criado_em TEXT NOT NULL
  );
  `,
  // 4: checagem e pesquisa de fontes
  `
  CREATE TABLE checagens_fontes (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    origem TEXT,
    resultado_json TEXT NOT NULL,
    autor TEXT NOT NULL,
    criado_em TEXT NOT NULL
  );
  CREATE INDEX checagens_fontes_pedido ON checagens_fontes(pedido_id, criado_em);
  CREATE TABLE fontes_sugeridas (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    chave TEXT NOT NULL,
    obra_json TEXT NOT NULL,
    nota TEXT,
    autor TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    UNIQUE (pedido_id, chave)
  );
  CREATE TABLE fontes_cache (
    url TEXT PRIMARY KEY,
    corpo TEXT NOT NULL,
    em TEXT NOT NULL
  );
  `,
  // 5: IA e edital (regras do edital, registro do uso de IA e alertas do detector)
  `
  CREATE TABLE regras_ia (
    pedido_id INTEGER PRIMARY KEY REFERENCES pedidos(id) ON DELETE CASCADE,
    regras_json TEXT NOT NULL,
    autor TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE uso_ia (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    uso TEXT NOT NULL,
    ferramenta TEXT NOT NULL,
    origem TEXT NOT NULL,
    descricao TEXT,
    trecho TEXT,
    caracteres INTEGER,
    fora_da_regra INTEGER NOT NULL DEFAULT 0,
    autor TEXT NOT NULL,
    em TEXT NOT NULL
  );
  CREATE INDEX uso_ia_pedido ON uso_ia(pedido_id, em);
  CREATE TABLE alertas_ia (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    origem TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'rodando',
    resultado_json TEXT,
    erro TEXT,
    autor TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    concluido_em TEXT
  );
  CREATE INDEX alertas_ia_pedido ON alertas_ia(pedido_id, criado_em);
  `,
  // 6: o medidor de IA virou ferramenta avulsa, fora dos pedidos e sem guardar nada no banco
  `
  DROP TABLE IF EXISTS alertas_ia;
  DROP TABLE IF EXISTS uso_ia;
  DROP TABLE IF EXISTS regras_ia;
  `,
  // 7: trechos do auxiliar de escrita esperando a revisão do Claude Code
  `
  CREATE TABLE revisoes_texto (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER REFERENCES pedidos(id) ON DELETE CASCADE,
    modo TEXT NOT NULL,
    texto TEXT NOT NULL,
    instrucao TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',
    resultado_json TEXT,
    criado_em TEXT NOT NULL,
    concluido_em TEXT
  );
  `,
];

fs.mkdirSync(PASTA_DADOS, { recursive: true });
export const db = new DatabaseSync(process.env.PAINEL_BANCO || path.join(PASTA_DADOS, "painel.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

const versao = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
for (let i = versao; i < MIGRACOES.length; i++) {
  db.exec("BEGIN");
  try {
    db.exec(MIGRACOES[i]!);
    db.exec(`PRAGMA user_version = ${i + 1}`);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const agora = () => new Date().toISOString();

type Linha = Record<string, SQLInputValue>;
export const todos = <T = Record<string, unknown>>(sql: string, ...p: SQLInputValue[]) => db.prepare(sql).all(...p) as T[];
export const um = <T = Record<string, unknown>>(sql: string, ...p: SQLInputValue[]) => db.prepare(sql).get(...p) as T | undefined;
export const rodar = (sql: string, ...p: SQLInputValue[]) => db.prepare(sql).run(...p);

/** INSERT a partir de um objeto (só colunas conhecidas pelo chamador). Devolve o id. */
export function inserir(tabela: string, dados: Linha) {
  const cols = Object.keys(dados);
  const r = db.prepare(`INSERT INTO ${tabela} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => dados[c]!));
  return Number(r.lastInsertRowid);
}

/** UPDATE parcial a partir de um objeto. */
export function atualizar(tabela: string, id: number | string, dados: Linha, chave = "id") {
  const cols = Object.keys(dados);
  if (!cols.length) return;
  db.prepare(`UPDATE ${tabela} SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE ${chave} = ?`).run(...cols.map((c) => dados[c]!), id);
}

export function transacao<T>(f: () => T): T {
  db.exec("BEGIN");
  try {
    const r = f();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function registrarHistorico(clienteId: number | null, pedidoId: number | null, tipo: string, texto: string, em = agora()) {
  inserir("historico", { cliente_id: clienteId, pedido_id: pedidoId, tipo, texto, em });
}

/** Configurações em JSON na tabela config. */
export function lerConfig<T>(chave: string, padrao: T): T {
  const l = um<{ valor: string }>("SELECT valor FROM config WHERE chave = ?", chave);
  if (!l) return padrao;
  try { return { ...padrao, ...JSON.parse(l.valor) } as T; } catch { return padrao; }
}
export function salvarConfig(chave: string, valor: unknown) {
  rodar("INSERT INTO config (chave, valor, atualizado_em) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em", chave, JSON.stringify(valor), agora());
}
