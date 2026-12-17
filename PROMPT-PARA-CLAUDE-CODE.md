# Prompt para colar no Claude Code (Windows)

Abra o Claude Code em `C:\dev\socorro-tcc-painel` e cole o texto abaixo.

---

Leia o CLAUDE.md e o painel/README.md. Quero deixar o painel local do Socorro TCC funcionando neste
computador. Faça comigo, um passo por vez, me mostrando o que vai fazer antes:

1. Confira se o Node é 22.13 ou mais novo (`node -v`). Se não for, me diga como instalar o Node 22 LTS.
2. Rode `npm run instalar` na raiz.
3. Crie `bot-whatsapp/.env` a partir do `.env.example` e me pergunte o meu WhatsApp pessoal para o
   `DONO_WHATSAPP`. Não coloque chave de IA no `.env`: ela vai na tela Conexões.
4. Se eu quiser, crie `painel/.env` a partir do `.env.example` (porta e chaves do TikTok/YouTube ficam
   vazias até eu ter os apps).
5. Pergunte se quero os PDFs da biblioteca de modelos: se sim, rode `npm run baixar-modelos` (ou me diga
   para copiar a pasta `materiais\biblioteca-modelos\arquivos` que já tenho).
6. Rode `npm run testar` e me mostre o resultado.
7. Rode `npm run painel` num terminal separado e me peça para abrir http://localhost:4500.
8. Na aba WhatsApp, me guie para ler o QR com o celular do número do Socorro TCC
   (Aparelhos conectados → Conectar um aparelho).
9. Em Conexões: me explique as opções de triagem (roteiro sem IA, IA, desligado). Se eu quiser testar com
   IA, me guie para pegar uma chave grátis no Google AI Studio (Gemini), colar, salvar, testar e usar.
   Lembre que no plano grátis o Google usa os dados; para clientes reais, faturamento ou outra IA.
10. Ainda em Conexões, me peça para clicar em "Criar chave para o Claude Code". Depois reinicie esta
    sessão do Claude Code (para carregar o `.mcp.json`), aprove o servidor `painel-socorro-tcc` e chame
    `resumo_do_dia` para provar que a ligação funciona.
11. Faça um pedido de teste comigo no painel e use a skill `auditoria-banca` num PDF qualquer meu para eu
    ver o fluxo: área de trabalho → parecer → PDF. Depois apague o pedido de teste.

Regras: só trabalhe comigo presente (nada de responder clientes sozinho), não publique nada nas redes,
não mande WhatsApp sem eu pedir e não comite `.env`, `painel/dados/`, `bot-whatsapp/dados/` nem
`bot-whatsapp/.sessao/`.
