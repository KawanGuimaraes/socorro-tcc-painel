# Créditos

Ideias de interface do painel adaptadas do **Garimpo** (https://github.com/matheusmongarde/garimpo),
licença MIT, © 2026 Matheus Mongarde:

- tokens de cor neutros com tema claro e escuro (`src/app/globals.css`);
- a esteira de cartões com arrastar e soltar e o seletor de etapa como alternativa (`src/components/quadro.tsx`);
- a conversa no formato do WhatsApp, com balões, hora e etiqueta de resposta automática (`src/components/whatsapp.tsx`).

O código aqui foi reescrito em JavaScript puro (sem React, Next.js ou Tailwind) para rodar sem build.
A conexão com o WhatsApp (Baileys) vem do bot em `../bot-whatsapp`, que também é adaptado do Garimpo
(ver `../bot-whatsapp/NOTICE.md`).
