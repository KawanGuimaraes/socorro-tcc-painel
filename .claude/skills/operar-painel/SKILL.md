---
name: operar-painel
description: Usar quando o Kawan pedir para ver conversas, responder clientes, mexer em pedidos, pagamentos, entregas ou revisões pelo painel local do Socorro TCC (ferramentas MCP painel-socorro-tcc).
---

# Operar o painel do Socorro TCC

O painel roda em http://localhost:4500 no computador do Kawan. Você fala com ele pelas ferramentas MCP
`painel-socorro-tcc` (ou pela API `http://127.0.0.1:4500/api/v1` com `Authorization: Bearer` e a chave
de `painel/dados/chave-claude-code.txt`).

## Antes de tudo

1. Chame `resumo_do_dia`. Se der erro de conexão, peça ao Kawan para abrir o painel (`npm run painel`).
   Se der "não autorizado", peça para ele criar a chave em Conexões → Claude Code.
2. Uso **acompanhado**: só trabalhe enquanto o Kawan estiver na conversa e pedir. Nunca crie laço,
   agendamento ou script que responda clientes sozinho com a assinatura do Claude.

## Responder clientes

- `conversas_sem_resposta` lista quem está esperando; `ver_conversa` traz ficha, pedidos e mensagens.
- Prefira `criar_rascunho`: o Kawan aprova (ou edita) na ficha do cliente. Use `enviar_whatsapp` só
  quando ele mandar enviar aquele texto.
- Mensagens curtas de WhatsApp, em português do Brasil, tom acolhedor. `*negrito*` com um asterisco.
- **Nunca** diga preço nem prazo (são combinados pelo Kawan), não prometa nota nem aprovação, e não
  ofereça escrever o trabalho. Frase-guia: "você escreve, a gente orienta".
- A palavra final é sempre do orientador e da instituição.

## Pedidos

- `listar_pedidos`, `ver_pedido`, `atualizar_pedido` (etapa, prazos, valor quando o Kawan disser),
  `anotar`, `registrar_entrega`, `abrir_revisao`, `pendencias`.
- Pagamentos e reclamações: só registre com valores e fatos que o Kawan der. Não invente.
- Para o trabalho em si (auditoria, ABNT, fontes), use as skills `auditoria-banca`, `revisao-abnt` e
  `checagem-fontes`.

## IA e edital

- `ia_e_edital` mostra as regras do edital sobre IA, o registro de uso de IA e os alertas do pedido.
- Para preencher as regras, leia o edital ou manual na pasta `modelos` e proponha ao Kawan; só chame
  `salvar_regras_ia` depois do ok. O que o documento não diz fica `nao_diz`: nunca suponha.
- O foco é a medição do detector. Não registre uso de IA por conta própria: `registrar_uso_ia` só quando o
  Kawan pedir. Se o edital veda o que ele pediu, avise; o painel não barra nada.
- `alerta_detector_ia` + `ver_alerta_ia`: é só alerta para revisar. Nunca apresente como porcentagem de IA,
  nunca como prova e nunca reescreva o texto do aluno para "passar" no detector. Trecho em alerta: o aluno
  reescreve com as próprias palavras ou declara o uso.
- `gerar_declaracao_ia` cria a declaração em `entregas`; o aluno confere, completa e assina.

Ao terminar, diga ao Kawan em poucas linhas o que mudou no painel.
