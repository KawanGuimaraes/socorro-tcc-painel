# Socorro TCC · painel local

Ambiente de trabalho do Socorro TCC, rodando só no seu computador: WhatsApp (bot de triagem com QR),
quadro de pedidos, pagamentos, entregas, revisões e reclamações, área de trabalho de cada pedido
(arquivos, modelos da instituição, checklist ABNT e parecer no formato banca), agenda de posts para
Instagram, TikTok e YouTube Shorts, e ligação direta com o Claude Code.

O site público está em outro repositório (`KawanGuimaraes/socorro-tcc`).

## Começar (Windows)

```powershell
cd C:\dev
git clone https://github.com/KawanGuimaraes/socorro-tcc-painel.git
cd socorro-tcc-painel
npm run instalar        # primeira vez
npm run baixar-modelos  # opcional: baixa os PDFs da biblioteca de modelos
npm run painel          # abre http://localhost:4500
```

Depois, o passo a passo completo está em [PROMPT-PARA-CLAUDE-CODE.md](PROMPT-PARA-CLAUDE-CODE.md) (dá para
colar no Claude Code e ele faz com você) e os detalhes de cada parte em [painel/README.md](painel/README.md)
e [bot-whatsapp/README.md](bot-whatsapp/README.md).

| Pasta / arquivo | O que é |
|---|---|
| `painel/` | O painel (Node 22 + SQLite, sem build) |
| `bot-whatsapp/` | Bot de triagem; o painel liga ele e mostra o QR |
| `materiais/` | Índices da biblioteca de modelos e das revistas (PDFs fora do git) |
| `.mcp.json` | Conector que dá ao Claude Code as ferramentas do painel |
| `.claude/skills/` | Como o Claude Code opera o painel, faz a auditoria banca e a revisão ABNT |
| `CLAUDE.md` | Regras para o Claude Code neste repositório |
