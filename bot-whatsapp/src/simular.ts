/**
 * Conversa de teste no terminal, sem WhatsApp: você faz o papel do cliente.
 * Com ANTHROPIC_API_KEY (ou TRIAGEM=claude), usa o Claude de verdade; sem chave, o roteiro sem IA. Grava em dados-simulacao/.
 *   npm run simular
 */
import readline from "node:readline/promises";

process.env.PASTA_DADOS ??= "dados-simulacao";
process.env.ESPERA_SEGUNDOS ??= "0";
process.env.DONO_WHATSAPP ??= "";

const { receber, usarCanal } = await import("./atendimento.js");
const telefone = "5500000000000";
usarCanal({ nome: "terminal", enviar: async (para, texto) => console.log(para === telefone ? `\n🤖 ${texto}\n` : `\n[para ${para}] ${texto}\n`) });

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log("Simulação do atendimento. Escreva como se fosse o cliente. Para mandar um arquivo: /arquivo nome.pdf. Ctrl+C sai.\n");
let n = 0;
for (;;) {
  const linha = (await rl.question("você> ")).trim();
  if (!linha) continue;
  const arq = linha.match(/^\/arquivo\s+(.+)$/);
  receber({
    id: `sim-${++n}`, telefone, nome: "Cliente Teste", em: new Date(),
    texto: arq ? "" : linha,
    arquivo: arq ? { nome: arq[1]!, mime: "application/pdf", baixar: async () => Buffer.from("arquivo de teste") } : null,
  });
  await new Promise((r) => setTimeout(r, 200));
  // espera a resposta antes de pedir a próxima linha
  const { esperarFila } = await import("./atendimento.js");
  await esperarFila(telefone);
}
