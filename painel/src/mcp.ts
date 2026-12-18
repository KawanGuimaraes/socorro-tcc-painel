/**
 * Conector MCP do painel para o Claude Code (stdio). O Claude Code inicia este processo sozinho
 * (ver .mcp.json na raiz do repositório) e ele conversa com o painel aberto em http://localhost:4500
 * usando a chave de painel/dados/chave-claude-code.txt (crie em Conexões → Claude Code).
 *
 * Uso acompanhado: as ferramentas só rodam quando o Kawan pede algo ao Claude Code.
 * Nada aqui fica escutando nem responde clientes sozinho.
 */
import fs from "node:fs";
import path from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { config, PASTA_DADOS } from "./config.js";

const BASE = `http://127.0.0.1:${config.porta}/api/v1`;

function chave() {
  if (process.env.PAINEL_CHAVE) return process.env.PAINEL_CHAVE.trim();
  const arq = path.join(PASTA_DADOS, "chave-claude-code.txt");
  return fs.existsSync(arq) ? fs.readFileSync(arq, "utf8").trim() : "";
}

async function api(metodo: string, caminho: string, corpo?: unknown) {
  const k = chave();
  if (!k) throw new Error("Sem chave: no painel, abra Conexões → Claude Code e clique em \"Criar chave\".");
  let r: Response;
  try {
    r = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${k}`, ...(corpo !== undefined ? { "content-type": "application/json" } : {}) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new Error(`O painel não está aberto em http://localhost:${config.porta}. Peça ao Kawan para rodar "npm run painel".`);
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.mensagem || d.erro || `HTTP ${r.status}`);
  return d;
}

const resposta = (d: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(d, null, 2) }] });
const erro = (e: unknown) => ({ content: [{ type: "text" as const, text: `Erro: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
const embrulhar = <A,>(f: (a: A) => Promise<unknown>) => async (a: A) => { try { return resposta(await f(a)); } catch (e) { return erro(e); } };

const servidor = new McpServer({ name: "painel-socorro-tcc", version: "0.3.0" }, {
  instructions:
    "Painel local do Socorro TCC (serviço de avaliação e revisão de trabalhos acadêmicos). Antes de agir, leia a skill do projeto " +
    "(.claude/skills/operar-painel). Regras: nunca escrever o trabalho pelo aluno; não dar preço, prazo nem prometer nota sem o Kawan; " +
    "mensagens curtas de WhatsApp; na dúvida, crie rascunho em vez de enviar. Uso acompanhado pelo Kawan, nunca em laço automático.",
});

const id = z.number().int().positive();

servidor.registerTool("resumo_do_dia", { description: "Funil de pedidos, prazos da semana, revisões e reclamações abertas e situação do WhatsApp." },
  embrulhar(() => api("GET", "/resumo")));

servidor.registerTool("conversas_sem_resposta", {
  description: "Contatos do WhatsApp com mensagem de cliente ainda sem resposta.",
  inputSchema: { desde: z.string().optional().describe("Data/hora ISO; padrão: últimas 24 h") },
}, embrulhar(({ desde }) => api("GET", `/conversas/novas${desde ? `?desde=${encodeURIComponent(desde)}` : ""}`)));

servidor.registerTool("ver_conversa", {
  description: "Tudo de um contato: ficha, pedidos, histórico, conversa da triagem, mensagens e rascunhos.",
  inputSchema: { telefone: z.string().describe("Só dígitos, com 55 e DDD") },
}, embrulhar(({ telefone }) => api("GET", `/conversas/${telefone.replace(/\D/g, "")}`)));

servidor.registerTool("enviar_whatsapp", {
  description: "Envia uma mensagem pelo WhatsApp do Socorro TCC. Só use quando o Kawan pediu para enviar; senão, use criar_rascunho.",
  inputSchema: { telefone: z.string(), texto: z.string().max(4000) },
  annotations: { destructiveHint: true, openWorldHint: true },
}, embrulhar(({ telefone, texto }) => api("POST", "/conversas/enviar", { telefone, texto })));

servidor.registerTool("criar_rascunho", {
  description: "Deixa uma resposta para o Kawan revisar e enviar pelo painel (ficha do cliente).",
  inputSchema: { telefone: z.string(), texto: z.string().max(4000) },
}, embrulhar(({ telefone, texto }) => api("POST", "/rascunhos", { telefone, texto })));

servidor.registerTool("listar_pedidos", {
  description: "Pedidos, com cliente, etapa, valores, prazos e pendências.",
  inputSchema: { etapa: z.enum(["lead", "orcamento", "pago", "em_andamento", "entregue", "revisao", "concluido", "perdido"]).optional(), busca: z.string().optional() },
}, embrulhar(({ etapa, busca }) => api("GET", `/pedidos?${new URLSearchParams({ ...(etapa ? { etapa } : {}), ...(busca ? { q: busca } : {}) })}`)));

servidor.registerTool("ver_pedido", { description: "Um pedido com pagamentos, entregas, revisões, reclamações e histórico.", inputSchema: { pedido: id } },
  embrulhar(({ pedido }) => api("GET", `/pedidos/${pedido}`)));

servidor.registerTool("area_de_trabalho", {
  description: "Pasta do pedido no computador (cliente, modelos, trabalho, entregas) com o caminho completo de cada arquivo, checklist, pareceres e modelos sugeridos da instituição. Leia e grave os arquivos direto nesses caminhos.",
  inputSchema: { pedido: id },
}, embrulhar(({ pedido }) => api("GET", `/pedidos/${pedido}/trabalho`)));

servidor.registerTool("atualizar_pedido", {
  description: "Muda dados do pedido. Valor em reais. Etapas: lead, orcamento, pago, em_andamento, entregue, revisao, concluido, perdido.",
  inputSchema: {
    pedido: id, etapa: z.string().optional(), valor: z.number().optional(), prazo_entrega: z.string().optional().describe("AAAA-MM-DD"),
    urgencia: z.enum(["baixa", "media", "alta"]).optional(), titulo: z.string().optional(), servicos: z.string().optional(),
  },
}, embrulhar(({ pedido, ...resto }) => api("PATCH", `/pedidos/${pedido}`, resto)));

servidor.registerTool("anotar", { description: "Anotação no histórico do pedido (o que foi feito, decisões, pendências).", inputSchema: { pedido: id, texto: z.string() } },
  embrulhar(({ pedido, texto }) => api("POST", `/pedidos/${pedido}/notas`, { texto })));

servidor.registerTool("marcar_checklist", {
  description: "Marca ou desmarca um item do checklist do pedido (ids vêm de area_de_trabalho).",
  inputSchema: { item: id, feito: z.boolean(), observacao: z.string().optional() },
}, embrulhar(({ item, ...resto }) => api("PATCH", `/checklist/${item}`, resto)));

servidor.registerTool("registrar_parecer", {
  description: "Registra o parecer no formato de banca. Notas de 0 a 10 por critério; a nota final é a média ponderada. Correções em ordem de prioridade, com local (página/seção) e sugestão. Não reescreva o texto do aluno: aponte e oriente.",
  inputSchema: {
    pedido: id,
    resumo: z.string().describe("Parecer geral, como uma banca escreveria"),
    arquivo_avaliado: z.string().optional(),
    criterios: z.array(z.object({ nome: z.string(), peso: z.number().optional(), nota: z.number().min(0).max(10), comentario: z.string().optional() })).min(1),
    correcoes: z.array(z.object({ prioridade: z.enum(["alta", "media", "baixa"]), local: z.string().optional(), problema: z.string(), sugestao: z.string().optional() })).optional(),
  },
}, embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/pareceres`, resto)));

servidor.registerTool("buscar_modelos", { description: "Biblioteca de modelos e manuais de normalização das instituições.", inputSchema: { busca: z.string().describe("Nome ou sigla da instituição") } },
  embrulhar(({ busca }) => api("GET", `/modelos?q=${encodeURIComponent(busca)}`)));

servidor.registerTool("usar_modelo", {
  description: "Copia um modelo da biblioteca para a pasta modelos do pedido.",
  inputSchema: { pedido: id, arquivo: z.string().describe("Caminho 'arquivo' devolvido por buscar_modelos") },
}, embrulhar(({ pedido, arquivo }) => api("POST", `/pedidos/${pedido}/modelos`, { arquivo })));

servidor.registerTool("buscar_revistas", { description: "Catálogo de revistas para artigos (aceita graduando, norma, tamanho, APC, link das diretrizes).", inputSchema: { busca: z.string() } },
  embrulhar(({ busca }) => api("GET", `/revistas?q=${encodeURIComponent(busca)}`)));

servidor.registerTool("fontes_do_pedido", {
  description: "Última checagem de referências do pedido, fontes já separadas para sugerir e arquivos que dá para ler (.docx, .txt, .md).",
  inputSchema: { pedido: id },
}, embrulhar(({ pedido }) => api("GET", `/pedidos/${pedido}/fontes`)));

servidor.registerTool("checar_referencias", {
  description: "Confere se cada referência do trabalho existe (Crossref, OpenAlex, Open Library, DOI, ISBN) e se segue a NBR 6023. " +
    "Passe o arquivo do pedido (lê a seção REFERÊNCIAS e cruza com as citações do texto) ou a lista colada. " +
    "Status: encontrada, divergente (mostra o que a base registra) ou nao_encontrada (pedir comprovante ao cliente; nunca inventar dados).",
  inputSchema: {
    pedido: id,
    arquivo: z.object({ pasta: z.enum(["cliente", "modelos", "trabalho"]), nome: z.string() }).optional(),
    texto: z.string().optional().describe("Lista de referências colada, uma por parágrafo"),
    corpo: z.string().optional().describe("Texto do trabalho, para cruzar citações e referências (opcional)"),
  },
}, embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/fontes/checar`, resto)));

servidor.registerTool("pesquisar_fontes", {
  description: "Pesquisa fontes acadêmicas reais (OpenAlex + Crossref, inclui SciELO), sem retratadas, ordenadas por confiabilidade. " +
    "Só sugira ao Kawan o que vier daqui. Devolve também um link de busca do Google Acadêmico para ele abrir no navegador.",
  inputSchema: {
    busca: z.string().describe("Tema ou palavras-chave"),
    anoMin: z.number().int().optional(), anoMax: z.number().int().optional(),
    idioma: z.string().optional().describe("pt, en, es…"), tipo: z.enum(["artigo", "livro", "tese"]).optional(),
    aberto: z.boolean().optional().describe("Só acesso aberto"),
  },
}, embrulhar(({ busca, ...f }) => api("GET", `/fontes/pesquisar?${new URLSearchParams({ q: busca, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) })}`)));

servidor.registerTool("sugerir_fonte", {
  description: "Separa uma fonte encontrada em pesquisar_fontes para a lista de leitura do cliente. Aceita só DOI, id do OpenAlex (W…) ou ISBN: o painel busca os dados de novo na base, então referência inventada é recusada.",
  inputSchema: { pedido: id, doi: z.string().optional(), openalex: z.string().optional(), isbn: z.string().optional(), nota: z.string().optional().describe("Por que essa leitura ajuda (uma frase para o cliente)") },
}, embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/fontes/sugeridas`, resto)));

servidor.registerTool("gerar_lista_de_leituras", {
  description: "Gera entregas/fontes-sugeridas.docx com as fontes separadas, em ABNT. Não envia nada ao cliente: o Kawan confere antes.",
  inputSchema: { pedido: id },
}, embrulhar(({ pedido }) => api("POST", `/pedidos/${pedido}/fontes/documento`)));

const USOS_IA = ["forma", "clareza", "reescrita", "estrutura", "traducao", "fontes", "referencial", "dados", "slides"] as const;
const situacao = z.enum(["permitido", "vedado", "nao_diz"]);

servidor.registerTool("ia_e_edital", {
  description: "IA e edital do pedido: regras do edital sobre IA (usos permitidos/vedados, declaração, detector), registro de uso de IA, " +
    "últimos alertas do detector, arquivos legíveis e manuais da pasta modelos (com caminho, para ler o edital).",
  inputSchema: { pedido: id },
}, embrulhar(({ pedido }) => api("GET", `/pedidos/${pedido}/ia`)));

servidor.registerTool("salvar_regras_ia", {
  description: "Salva as regras de IA do edital/regulamento do pedido. Tire cada regra do documento da instituição (cite artigo/página em observacoes); " +
    "o que o documento não diz fica nao_diz, nunca suponha. Mostre ao Kawan antes de salvar. Usos: forma (ortografia/gramática), clareza, reescrita, " +
    "estrutura, traducao, fontes, referencial (redação do referencial teórico), dados, slides.",
  inputSchema: {
    pedido: id, documento: z.string().describe("Nome do edital, regulamento ou manual"), link: z.string().optional(),
    usos: z.object(Object.fromEntries(USOS_IA.map((u) => [u, situacao.optional()]))),
    declaracao: z.enum(["obrigatoria", "nao_exige", "nao_diz"]), ondeDeclarar: z.string().optional(),
    detector: z.enum(["usa", "nao_usa", "nao_diz"]), observacoes: z.string().optional(),
  },
}, embrulhar(({ pedido, ...resto }) => api("PUT", `/pedidos/${pedido}/ia/regras`, resto)));

servidor.registerTool("registrar_uso_ia", {
  description: "Registra no pedido um uso de IA feito fora do auxiliar de escrita (inclusive pelo Claude Code, como tradução do resumo ou roteiro de slides). " +
    "Se o edital veda o uso, ele é registrado como fora da regra (foraDaRegra: true): avise o Kawan.",
  inputSchema: { pedido: id, uso: z.enum(USOS_IA), ferramenta: z.string().describe("Ex.: Claude Code (Claude), ChatGPT, Gemini"), descricao: z.string().optional(), trecho: z.string().optional() },
}, embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/ia/uso`, { ...resto, origem: "Claude Code" })));

servidor.registerTool("gerar_declaracao_ia", {
  description: "Gera entregas/declaracao-uso-de-ia.docx a partir do registro de uso de IA do pedido, para o aluno conferir e assinar. Não envia nada.",
  inputSchema: { pedido: id },
}, embrulhar(({ pedido }) => api("POST", `/pedidos/${pedido}/ia/declaracao`)));

servidor.registerTool("alerta_detector_ia", {
  description: "Começa o alerta do detector de IA (Binoculars, local) num arquivo do pedido ou texto colado. Devolve o id; veja com ver_alerta_ia. " +
    "É só alerta para revisar: nunca apresente como porcentagem de IA nem como prova. Trecho em alerta → o aluno reescreve com as próprias palavras ou declara o uso. " +
    "Nunca reescreva o texto para 'passar' no detector.",
  inputSchema: { pedido: id, arquivo: z.object({ pasta: z.enum(["cliente", "modelos", "trabalho"]), nome: z.string() }).optional(), texto: z.string().optional() },
}, embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/ia/alerta`, resto)));

servidor.registerTool("ver_alerta_ia", {
  description: "Resultado de um alerta do detector: status (rodando, pronto, erro) e, por trecho, pontuação e nível (alerta, atencao, ok).",
  inputSchema: { alerta: id },
}, embrulhar(({ alerta }) => api("GET", `/ia/alerta/${alerta}`)));

servidor.registerTool("registrar_entrega", {
  description: "Registra o que foi entregue (move o pedido para Entregue e fecha revisões abertas). Só depois de o Kawan aprovar.",
  inputSchema: { pedido: id, descricao: z.string(), arquivo: z.string().optional() },
}, embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/entregas`, resto)));

servidor.registerTool("abrir_revisao", { description: "Abre uma rodada de revisão pedida pelo cliente.", inputSchema: { pedido: id, descricao: z.string(), prazo: z.string().optional() } },
  embrulhar(({ pedido, ...resto }) => api("POST", `/pedidos/${pedido}/revisoes`, resto)));

servidor.registerTool("pendencias", { description: "Revisões e reclamações em aberto." }, embrulhar(() => api("GET", "/pendencias")));

await servidor.connect(new StdioServerTransport());
