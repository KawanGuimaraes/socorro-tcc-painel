/**
 * Regras do fluxo de pedidos: clientes, pedidos, pagamentos, entregas, revisões e reclamações.
 * Toda mudança relevante vira uma linha no histórico do cliente.
 */
import { agora, atualizar, ETAPAS, inserir, nomeEtapa, registrarHistorico, rodar, todos, transacao, um, type Etapa } from "./db.js";

export class ErroValidacao extends Error {}

type Obj = Record<string, unknown>;
const txt = (v: unknown, max = 5000) => (v === undefined ? undefined : v === null || v === "" ? null : String(v).trim().slice(0, max));
const dataOuNull = (v: unknown) => {
  const s = txt(v, 40);
  if (s === undefined || s === null) return s;
  if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) throw new ErroValidacao(`data inválida: ${s}`);
  return s;
};
const centavos = (v: unknown) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  if (!Number.isFinite(n)) throw new ErroValidacao("valor inválido");
  // Números vindos do formulário estão em reais.
  return Math.round(n * 100);
};
const umDe = <T extends string>(v: unknown, opcoes: readonly T[], campo: string): T | undefined => {
  if (v === undefined) return undefined;
  if (!opcoes.includes(v as T)) throw new ErroValidacao(`${campo} inválido`);
  return v as T;
};
const semIndefinidos = (o: Obj) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, string | number | null>;
export const soDigitos = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const reais = (c: number | null | undefined) => (c == null ? "-" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));

// ------------------------------------------------------------------ clientes

export type Cliente = { id: number; nome: string | null; telefone: string | null; email: string | null; curso: string | null; instituicao: string | null; origem: string | null; observacoes: string | null; criado_em: string; atualizado_em: string };

function camposCliente(d: Obj) {
  return semIndefinidos({
    nome: txt(d.nome, 200),
    telefone: d.telefone === undefined ? undefined : soDigitos(d.telefone) || null,
    email: txt(d.email, 200),
    curso: txt(d.curso, 200),
    instituicao: txt(d.instituicao, 200),
    origem: txt(d.origem, 200),
    observacoes: txt(d.observacoes),
  });
}

export function criarCliente(d: Obj) {
  const c = camposCliente(d);
  if (!c.nome && !c.telefone) throw new ErroValidacao("informe ao menos o nome ou o telefone");
  if (c.telefone && um("SELECT id FROM clientes WHERE telefone = ?", c.telefone)) throw new ErroValidacao("já existe um cliente com esse telefone");
  const id = inserir("clientes", { ...c, criado_em: agora(), atualizado_em: agora() });
  registrarHistorico(id, null, "cliente", `Cliente cadastrado${c.origem ? ` (origem: ${c.origem})` : ""}.`);
  return id;
}

export function editarCliente(id: number, d: Obj) {
  if (!um("SELECT id FROM clientes WHERE id = ?", id)) throw new ErroValidacao("cliente não encontrado");
  const c = camposCliente(d);
  if (c.telefone && um("SELECT id FROM clientes WHERE telefone = ? AND id <> ?", c.telefone, id)) throw new ErroValidacao("já existe outro cliente com esse telefone");
  atualizar("clientes", id, { ...c, atualizado_em: agora() });
}

export function listarClientes(q?: string) {
  const filtro = q ? `%${q.toLowerCase()}%` : null;
  return todos(
    `SELECT c.*,
       (SELECT COUNT(*) FROM pedidos p WHERE p.cliente_id = c.id) AS pedidos,
       (SELECT COALESCE(SUM(pg.valor_centavos), 0) FROM pagamentos pg JOIN pedidos p ON p.id = pg.pedido_id WHERE p.cliente_id = c.id) AS pago_centavos,
       (SELECT COUNT(*) FROM reclamacoes r WHERE r.cliente_id = c.id AND r.status = 'aberta') AS reclamacoes_abertas
     FROM clientes c
     WHERE ? IS NULL OR lower(COALESCE(c.nome,'') || ' ' || COALESCE(c.telefone,'') || ' ' || COALESCE(c.email,'') || ' ' || COALESCE(c.instituicao,'') || ' ' || COALESCE(c.curso,'')) LIKE ?
     ORDER BY c.atualizado_em DESC LIMIT 500`,
    filtro, filtro,
  );
}

export function detalheCliente(id: number) {
  const cliente = um<Cliente>("SELECT * FROM clientes WHERE id = ?", id);
  if (!cliente) return null;
  return {
    cliente,
    pedidos: todos("SELECT p.*, (SELECT COALESCE(SUM(valor_centavos),0) FROM pagamentos WHERE pedido_id = p.id) AS pago_centavos FROM pedidos p WHERE cliente_id = ? ORDER BY criado_em DESC", id),
    reclamacoes: todos("SELECT * FROM reclamacoes WHERE cliente_id = ? ORDER BY aberta_em DESC", id),
    historico: todos("SELECT * FROM historico WHERE cliente_id = ? ORDER BY em DESC, id DESC LIMIT 500", id),
    mensagens: cliente.telefone ? todos("SELECT * FROM (SELECT * FROM mensagens WHERE telefone = ? ORDER BY em DESC, id DESC LIMIT 300) ORDER BY em, id", cliente.telefone) : [],
  };
}

export function excluirCliente(id: number) {
  // LGPD: apagar o cliente apaga pedidos, pagamentos, histórico e mensagens dele no painel.
  const c = um<Cliente>("SELECT * FROM clientes WHERE id = ?", id);
  if (!c) throw new ErroValidacao("cliente não encontrado");
  transacao(() => {
    if (c.telefone) rodar("DELETE FROM mensagens WHERE telefone = ?", c.telefone);
    rodar("DELETE FROM clientes WHERE id = ?", id);
  });
  return c;
}

// ------------------------------------------------------------------ pedidos

export type Pedido = { id: number; cliente_id: number; titulo: string | null; etapa: Etapa; valor_centavos: number | null; prazo_entrega: string | null; [k: string]: unknown };
const IDS_ETAPAS = ETAPAS.map((e) => e.id);

function camposPedido(d: Obj) {
  return semIndefinidos({
    titulo: txt(d.titulo, 300),
    tipo_trabalho: txt(d.tipo_trabalho, 200),
    servicos: txt(d.servicos, 1000),
    urgencia: umDe(d.urgencia === "" ? undefined : d.urgencia, ["baixa", "media", "alta"] as const, "urgência"),
    valor_centavos: d.valor !== undefined ? centavos(d.valor) : undefined,
    prazo_entrega: dataOuNull(d.prazo_entrega),
    data_defesa: dataOuNull(d.data_defesa),
    origem: txt(d.origem, 200),
    motivo_perda: txt(d.motivo_perda, 1000),
    observacoes: txt(d.observacoes),
  });
}

export function criarPedido(d: Obj) {
  return transacao(() => {
    let clienteId = Number(d.cliente_id) || 0;
    if (!clienteId) clienteId = criarCliente((d.cliente as Obj) ?? {});
    if (!um("SELECT id FROM clientes WHERE id = ?", clienteId)) throw new ErroValidacao("cliente não encontrado");
    const etapa = umDe(d.etapa ?? "lead", IDS_ETAPAS, "etapa")!;
    const campos = camposPedido(d);
    // Sem origem no pedido, herda a do cliente (indicação, Instagram…), para o relatório "de onde vêm os leads".
    if (!campos.origem) campos.origem = um<{ origem: string | null }>("SELECT origem FROM clientes WHERE id = ?", clienteId)?.origem ?? null;
    const id = inserir("pedidos", { ...campos, cliente_id: clienteId, etapa, etapa_desde: agora(), criado_em: agora(), atualizado_em: agora() });
    registrarHistorico(clienteId, id, "pedido", `Pedido #${id} criado${d.titulo ? `: ${String(d.titulo).slice(0, 200)}` : ""} (etapa: ${nomeEtapa(etapa)}).`);
    tocarCliente(clienteId);
    return id;
  });
}

export function mudarEtapa(id: number, etapa: Etapa, motivo?: string) {
  const p = um<Pedido>("SELECT * FROM pedidos WHERE id = ?", id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  if (!IDS_ETAPAS.includes(etapa)) throw new ErroValidacao("etapa inválida");
  if (p.etapa === etapa) return;
  atualizar("pedidos", id, { etapa, etapa_desde: agora(), atualizado_em: agora(), ...(etapa === "perdido" && motivo ? { motivo_perda: motivo } : {}) });
  registrarHistorico(p.cliente_id, id, "etapa", `Pedido #${id}: ${nomeEtapa(p.etapa)} → ${nomeEtapa(etapa)}${motivo ? ` (${motivo})` : ""}.`);
  // Concluir ou perder o pedido fecha as revisões que ficaram abertas (para não sobrarem pendências fantasmas).
  if (etapa === "concluido" || etapa === "perdido") {
    const abertas = todos<{ id: number }>("SELECT id FROM revisoes WHERE pedido_id = ? AND status <> 'concluida'", id);
    for (const r of abertas) atualizar("revisoes", r.id, { status: "concluida", concluida_em: agora() });
    if (abertas.length) registrarHistorico(p.cliente_id, id, "revisao", `Pedido #${id}: ${abertas.length} revisão(ões) em aberto fechada(s) junto com o pedido.`);
  }
  tocarCliente(p.cliente_id);
}

export function editarPedido(id: number, d: Obj) {
  const p = um<Pedido>("SELECT * FROM pedidos WHERE id = ?", id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  transacao(() => {
    const campos = camposPedido(d);
    if (Object.keys(campos).length) {
      atualizar("pedidos", id, { ...campos, atualizado_em: agora() });
      if (campos.valor_centavos !== undefined && campos.valor_centavos !== p.valor_centavos)
        registrarHistorico(p.cliente_id, id, "orcamento", `Pedido #${id}: valor combinado ${reais(campos.valor_centavos as number | null)}.`);
      if (campos.prazo_entrega !== undefined && campos.prazo_entrega !== p.prazo_entrega)
        registrarHistorico(p.cliente_id, id, "prazo", `Pedido #${id}: prazo de entrega ${campos.prazo_entrega ?? "removido"}.`);
    }
    if (d.etapa !== undefined) mudarEtapa(id, d.etapa as Etapa, txt(d.motivo_perda, 500) ?? undefined);
  });
}

export function excluirPedido(id: number) {
  const p = um<Pedido>("SELECT * FROM pedidos WHERE id = ?", id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  rodar("DELETE FROM pedidos WHERE id = ?", id);
  registrarHistorico(p.cliente_id, null, "pedido", `Pedido #${id} excluído.`);
}

const SQL_PEDIDO_LISTA = `
  SELECT p.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone, c.instituicao AS cliente_instituicao,
    (SELECT COALESCE(SUM(valor_centavos),0) FROM pagamentos WHERE pedido_id = p.id) AS pago_centavos,
    (SELECT COUNT(*) FROM revisoes WHERE pedido_id = p.id AND status <> 'concluida') AS revisoes_abertas,
    (SELECT COUNT(*) FROM reclamacoes WHERE pedido_id = p.id AND status = 'aberta') AS reclamacoes_abertas,
    (SELECT COUNT(*) FROM entregas WHERE pedido_id = p.id) AS entregas
  FROM pedidos p JOIN clientes c ON c.id = p.cliente_id`;

export function listarPedidos(filtro: { etapa?: string; q?: string; cliente_id?: number } = {}) {
  const q = filtro.q ? `%${filtro.q.toLowerCase()}%` : null;
  return todos(
    `${SQL_PEDIDO_LISTA}
     WHERE (? IS NULL OR p.etapa = ?) AND (? IS NULL OR p.cliente_id = ?)
       AND (? IS NULL OR lower(COALESCE(p.titulo,'') || ' ' || COALESCE(c.nome,'') || ' ' || COALESCE(c.telefone,'') || ' ' || COALESCE(p.tipo_trabalho,'') || ' ' || COALESCE(c.instituicao,'')) LIKE ?)
     ORDER BY CASE p.urgencia WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, COALESCE(p.prazo_entrega, '9999'), p.atualizado_em DESC
     LIMIT 1000`,
    filtro.etapa ?? null, filtro.etapa ?? null, filtro.cliente_id ?? null, filtro.cliente_id ?? null, q, q,
  );
}

export function detalhePedido(id: number) {
  const pedido = um(`${SQL_PEDIDO_LISTA} WHERE p.id = ?`, id);
  if (!pedido) return null;
  return {
    pedido,
    cliente: um("SELECT * FROM clientes WHERE id = ?", pedido.cliente_id as number),
    pagamentos: todos("SELECT * FROM pagamentos WHERE pedido_id = ? ORDER BY pago_em DESC, id DESC", id),
    entregas: todos("SELECT * FROM entregas WHERE pedido_id = ? ORDER BY entregue_em DESC, id DESC", id),
    revisoes: todos("SELECT * FROM revisoes WHERE pedido_id = ? ORDER BY solicitada_em DESC, id DESC", id),
    reclamacoes: todos("SELECT * FROM reclamacoes WHERE pedido_id = ? ORDER BY aberta_em DESC, id DESC", id),
    historico: todos("SELECT * FROM historico WHERE pedido_id = ? ORDER BY em DESC, id DESC", id),
  };
}

function tocarCliente(id: number) { rodar("UPDATE clientes SET atualizado_em = ? WHERE id = ?", agora(), id); }
function pedidoOuErro(id: number) {
  const p = um<Pedido>("SELECT * FROM pedidos WHERE id = ?", id);
  if (!p) throw new ErroValidacao("pedido não encontrado");
  return p;
}
const hojeISO = () => new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------------ pagamentos

export const METODOS = ["pix", "cartao", "transferencia", "boleto", "dinheiro", "outro"] as const;
export const TIPOS_PAGAMENTO = ["sinal", "parcela", "integral", "reembolso"] as const;

export function registrarPagamento(pedidoId: number, d: Obj) {
  const p = pedidoOuErro(pedidoId);
  const tipo = umDe(d.tipo ?? "integral", TIPOS_PAGAMENTO, "tipo")!;
  let valor = centavos(d.valor);
  if (!valor || valor <= 0) throw new ErroValidacao("informe o valor pago");
  if (tipo === "reembolso") valor = -Math.abs(valor);
  return transacao(() => {
    const id = inserir("pagamentos", {
      pedido_id: pedidoId, valor_centavos: valor, tipo,
      metodo: umDe(d.metodo ?? "pix", METODOS, "forma de pagamento")!,
      pago_em: dataOuNull(d.pago_em) ?? hojeISO(), observacao: txt(d.observacao, 1000) ?? null, criado_em: agora(),
    });
    registrarHistorico(p.cliente_id, pedidoId, "pagamento", `Pedido #${pedidoId}: ${tipo === "reembolso" ? "reembolso" : `pagamento (${tipo})`} de ${reais(Math.abs(valor))} via ${d.metodo ?? "pix"}.`);
    // Primeiro pagamento de um lead ou orçamento: o pedido anda para "Pagamento registrado".
    if (valor > 0 && (p.etapa === "lead" || p.etapa === "orcamento")) mudarEtapa(pedidoId, "pago");
    return id;
  });
}

export function excluirPagamento(id: number) {
  const pg = um<{ pedido_id: number; valor_centavos: number }>("SELECT * FROM pagamentos WHERE id = ?", id);
  if (!pg) throw new ErroValidacao("pagamento não encontrado");
  const p = pedidoOuErro(pg.pedido_id);
  rodar("DELETE FROM pagamentos WHERE id = ?", id);
  registrarHistorico(p.cliente_id, p.id, "pagamento", `Pedido #${p.id}: registro de pagamento de ${reais(pg.valor_centavos)} apagado.`);
}

// ------------------------------------------------------------------ entregas

export function registrarEntrega(pedidoId: number, d: Obj) {
  const p = pedidoOuErro(pedidoId);
  const descricao = txt(d.descricao, 2000);
  if (!descricao) throw new ErroValidacao("descreva o que foi entregue");
  return transacao(() => {
    const id = inserir("entregas", { pedido_id: pedidoId, descricao, arquivo: txt(d.arquivo, 1000) ?? null, entregue_em: dataOuNull(d.entregue_em) ?? hojeISO(), criado_em: agora() });
    registrarHistorico(p.cliente_id, pedidoId, "entrega", `Pedido #${pedidoId}: entrega registrada: ${descricao}`);
    // Entregar fecha as revisões em andamento e leva o pedido para "Entregue".
    const abertas = todos<{ id: number }>("SELECT id FROM revisoes WHERE pedido_id = ? AND status <> 'concluida'", pedidoId);
    if (d.fechar_revisoes !== false) for (const r of abertas) atualizar("revisoes", r.id, { status: "concluida", concluida_em: agora() });
    if (!["entregue", "concluido", "perdido"].includes(p.etapa)) mudarEtapa(pedidoId, "entregue");
    return id;
  });
}

export function excluirEntrega(id: number) {
  const e = um<{ pedido_id: number }>("SELECT * FROM entregas WHERE id = ?", id);
  if (!e) throw new ErroValidacao("entrega não encontrada");
  rodar("DELETE FROM entregas WHERE id = ?", id);
}

// ------------------------------------------------------------------ revisões

export const STATUS_REVISAO = ["aberta", "em_andamento", "concluida"] as const;

export function abrirRevisao(pedidoId: number, d: Obj) {
  const p = pedidoOuErro(pedidoId);
  const descricao = txt(d.descricao, 3000);
  if (!descricao) throw new ErroValidacao("descreva o que o cliente pediu para revisar");
  return transacao(() => {
    const id = inserir("revisoes", { pedido_id: pedidoId, descricao, solicitada_em: dataOuNull(d.solicitada_em) ?? hojeISO(), prazo: dataOuNull(d.prazo) ?? null, status: "aberta", criado_em: agora() });
    registrarHistorico(p.cliente_id, pedidoId, "revisao", `Pedido #${pedidoId}: revisão solicitada: ${descricao}`);
    if (p.etapa !== "revisao") mudarEtapa(pedidoId, "revisao");
    return id;
  });
}

export function atualizarRevisao(id: number, d: Obj) {
  const r = um<{ pedido_id: number; status: string }>("SELECT * FROM revisoes WHERE id = ?", id);
  if (!r) throw new ErroValidacao("revisão não encontrada");
  const p = pedidoOuErro(r.pedido_id);
  const status = umDe(d.status, STATUS_REVISAO, "status");
  transacao(() => {
    atualizar("revisoes", id, semIndefinidos({ status, descricao: txt(d.descricao, 3000), prazo: dataOuNull(d.prazo), concluida_em: status === "concluida" ? agora() : status ? null : undefined }));
    if (status && status !== r.status) registrarHistorico(p.cliente_id, p.id, "revisao", `Pedido #${p.id}: revisão #${id} → ${status.replace("_", " ")}.`);
  });
}

// ------------------------------------------------------------------ reclamações

export function abrirReclamacao(pedidoId: number, d: Obj) {
  const p = pedidoOuErro(pedidoId);
  const descricao = txt(d.descricao, 3000);
  if (!descricao) throw new ErroValidacao("descreva a reclamação");
  const gravidade = umDe(d.gravidade ?? "media", ["baixa", "media", "alta"] as const, "gravidade")!;
  const id = inserir("reclamacoes", { pedido_id: pedidoId, cliente_id: p.cliente_id, descricao, gravidade, status: "aberta", aberta_em: dataOuNull(d.aberta_em) ?? hojeISO(), criado_em: agora() });
  registrarHistorico(p.cliente_id, pedidoId, "reclamacao", `Pedido #${pedidoId}: reclamação (${gravidade}) aberta: ${descricao}`);
  tocarCliente(p.cliente_id);
  return id;
}

export function atualizarReclamacao(id: number, d: Obj) {
  const r = um<{ cliente_id: number; pedido_id: number | null; status: string }>("SELECT * FROM reclamacoes WHERE id = ?", id);
  if (!r) throw new ErroValidacao("reclamação não encontrada");
  const status = umDe(d.status, ["aberta", "resolvida"] as const, "status");
  const resolucao = txt(d.resolucao, 3000);
  if (status === "resolvida" && !resolucao) throw new ErroValidacao("conte como foi resolvida");
  atualizar("reclamacoes", id, semIndefinidos({ status, resolucao, gravidade: umDe(d.gravidade, ["baixa", "media", "alta"] as const, "gravidade"), resolvida_em: status === "resolvida" ? agora() : status ? null : undefined }));
  if (status && status !== r.status)
    registrarHistorico(r.cliente_id, r.pedido_id, "reclamacao", status === "resolvida" ? `Reclamação #${id} resolvida: ${resolucao}` : `Reclamação #${id} reaberta.`);
}

export function listarPendencias() {
  return {
    revisoes: todos(`SELECT r.*, p.titulo, c.nome AS cliente_nome, c.id AS cliente_id FROM revisoes r JOIN pedidos p ON p.id = r.pedido_id JOIN clientes c ON c.id = p.cliente_id WHERE r.status <> 'concluida' ORDER BY COALESCE(r.prazo,'9999'), r.solicitada_em`),
    reclamacoes: todos(`SELECT r.*, p.titulo, c.nome AS cliente_nome FROM reclamacoes r JOIN clientes c ON c.id = r.cliente_id LEFT JOIN pedidos p ON p.id = r.pedido_id WHERE r.status = 'aberta' ORDER BY CASE r.gravidade WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, r.aberta_em`),
  };
}

export function anotar(pedidoId: number, texto: unknown) {
  const p = pedidoOuErro(pedidoId);
  const t = txt(texto, 3000);
  if (!t) throw new ErroValidacao("escreva a anotação");
  registrarHistorico(p.cliente_id, pedidoId, "nota", t);
  tocarCliente(p.cliente_id);
}

// ------------------------------------------------------------------ painel inicial e financeiro

export function resumo() {
  const hoje = hojeISO();
  const em7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const porEtapa = Object.fromEntries(ETAPAS.map((e) => [e.id, 0])) as Record<string, number>;
  for (const l of todos<{ etapa: string; n: number }>("SELECT etapa, COUNT(*) AS n FROM pedidos GROUP BY etapa")) porEtapa[l.etapa] = l.n;
  const aReceber = um<{ v: number }>(
    `SELECT COALESCE(SUM(MAX(COALESCE(p.valor_centavos,0) - COALESCE((SELECT SUM(valor_centavos) FROM pagamentos WHERE pedido_id = p.id),0), 0)),0) AS v
     FROM pedidos p WHERE p.etapa IN ('orcamento','pago','em_andamento','entregue','revisao')`,
  )!.v;
  return {
    porEtapa,
    recebidoMes: um<{ v: number }>("SELECT COALESCE(SUM(valor_centavos),0) AS v FROM pagamentos WHERE substr(pago_em,1,7) = ?", mes)!.v,
    aReceber,
    prazos: todos(`${SQL_PEDIDO_LISTA} WHERE p.etapa IN ('pago','em_andamento','revisao') AND p.prazo_entrega IS NOT NULL AND p.prazo_entrega <= ? ORDER BY p.prazo_entrega`, em7),
    leadsNovos: todos(`${SQL_PEDIDO_LISTA} WHERE p.etapa = 'lead' ORDER BY p.criado_em DESC LIMIT 8`),
    ...listarPendencias(),
    origens: todos(
      `SELECT COALESCE(NULLIF(p.origem,''), 'sem origem') AS origem, COUNT(*) AS leads,
         SUM(CASE WHEN EXISTS (SELECT 1 FROM pagamentos WHERE pedido_id = p.id AND valor_centavos > 0) THEN 1 ELSE 0 END) AS fecharam
       FROM pedidos p WHERE p.criado_em >= ? GROUP BY 1 ORDER BY leads DESC LIMIT 15`,
      new Date(Date.now() - 90 * 864e5).toISOString(),
    ),
    hoje,
  };
}

export function financeiro(mes?: string) {
  const m = mes && /^\d{4}-\d{2}$/.test(mes) ? mes : hojeISO().slice(0, 7);
  const pagamentos = todos(
    `SELECT pg.*, p.titulo, p.id AS pedido_id, c.nome AS cliente_nome, c.id AS cliente_id
     FROM pagamentos pg JOIN pedidos p ON p.id = pg.pedido_id JOIN clientes c ON c.id = p.cliente_id
     WHERE substr(pg.pago_em,1,7) = ? ORDER BY pg.pago_em DESC, pg.id DESC`, m);
  const meses = todos("SELECT substr(pago_em,1,7) AS mes, SUM(valor_centavos) AS total, COUNT(*) AS n FROM pagamentos GROUP BY 1 ORDER BY 1 DESC LIMIT 12");
  const emAberto = todos(
    `${SQL_PEDIDO_LISTA} WHERE p.etapa IN ('orcamento','pago','em_andamento','entregue','revisao','concluido') AND COALESCE(p.valor_centavos,0) > (SELECT COALESCE(SUM(valor_centavos),0) FROM pagamentos WHERE pedido_id = p.id) ORDER BY p.prazo_entrega`);
  return { mes: m, pagamentos, total: pagamentos.reduce((s, p) => s + Number(p.valor_centavos), 0), meses, emAberto };
}
