# Servidor do Caderninho

O caderno de vendas e fiado, acessado **pelo chat de IA que a pessoa já usa** (Claude ou ChatGPT) por meio de um conector **MCP**. Ela escreve ou dita "a Ana levou 3 dudu de morango, fiado" no chat, o assistente chama as ferramentas do Caderninho e mostra a confirmação. A **cobrança aos clientes continua pelo WhatsApp dela**: o Caderninho monta a mensagem com o Pix e um link que abre a conversa pronta.

O plano está em [`../docs/ARQUITETURA.md`](../docs/ARQUITETURA.md).

## Situação

| Parte                                              | Estado                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Conector MCP** (18 ferramentas)                  | ✅ Pronto e testado: vendas, pagamentos, desfazer, clientes, catálogo, devedores, cobrança com Pix + link do WhatsApp, lucro do mês e simulação de preço                                                                                                                                                                                                                 |
| Livro-razão, Pix copia-e-cola, ponto de equilíbrio | ✅ Prontos e testados                                                                                                                                                                                                                                                                                                                                                    |
| Acesso por link secreto, um por negócio            | ✅ Pronto (`npm run criar-acesso`)                                                                                                                                                                                                                                                                                                                                       |
| Robô no WhatsApp (Cloud API da Meta)               | ⏸️ Código mantido, **desligado**. Liga sozinho se as variáveis `WHATSAPP_*` forem preenchidas                                                                                                                                                                                                                                                                            |
| **Painel web**                                     | ✅ Pronto: início, fiado, clientes com extrato, lucro e simulação; **anota** vendas (catálogo ou avulso, fiado, pago ou parte), pagamentos, desfazer e clientes (com endereço e observação). A dona põe a **logomarca** do negócio tocando no selo ao lado do nome. Vender fica no centro da barra, como no app. Link pedido no chat ("me manda o painel"), vale 30 dias |
| Login por e-mail e OAuth no conector               | ✅ Pronto. Liga com `RESEND_API_KEY` e `EMAIL_REMETENTE`; os links secretos continuam valendo                                                                                                                                                                                                                                                                            |

## Ferramentas do conector

| Ferramenta                                              | Para quê                                                              | Grava?      |
| ------------------------------------------------------- | --------------------------------------------------------------------- | ----------- |
| `registrar_venda`                                       | "Ana levou 3 de morango, fiado" / "pagou 2 no pix"                    | sim         |
| `registrar_pagamento`                                   | "Josué pagou 20" / "acertou"                                          | sim         |
| `desfazer_ultimo`                                       | "errei, desfaz" (vira estorno; nada é apagado)                        | sim         |
| `cadastrar_cliente`                                     | nome, telefone, endereço, observação, apelidos, limite de fiado       | sim         |
| `buscar_clientes`, `consultar_cliente`                  | saldo, o que está em aberto, histórico                                | não         |
| `listar_devedores`                                      | "quem tá devendo?"                                                    | não         |
| `gerar_cobranca`                                        | mensagem pronta + Pix com o valor + link `wa.me`                      | não         |
| `salvar_produto`, `remover_produto`, `listar_produtos`  | catálogo com preço e custo                                            | sim / não   |
| `definir_custo_fixo`                                    | "luz do freezer 90 por mês"                                           | sim         |
| `resumo_do_mes`                                         | "como tá o mês?", "quanto falta pra empatar?"                         | não         |
| `simular_preco`                                         | "e se eu vender a 3 reais?"                                           | não         |
| `configurar_negocio`                                    | nome, chave Pix, meta de lucro                                        | sim         |
| `cadastrar_clientes_em_lote`, `salvar_produtos_em_lote` | passar o caderno de papel de uma vez (até 100 clientes, 50 produtos)  | sim         |
| `link_painel`                                           | "me manda o painel": link do painel visual (vê e anota), vale 30 dias | cria o link |

Proteções que não dependem do modelo de IA:

- **Na dúvida, não grava.** Cliente com nome parecido, duas "Anas", produto sem preço: a ferramenta responde `NADA FOI ANOTADO` com as opções, e o assistente pergunta.
- **Cliente nova só com confirmação** (`cliente_novo=true`).
- **Venda repetida** (mesma cliente, mesmos itens, menos de 3 minutos) é barrada até a pessoa confirmar. Protege contra o assistente chamar a ferramenta duas vezes.
- **Os números vêm prontos do servidor** (saldo, totais, lucro). As instruções do conector pedem ao assistente para não recalcular.
- **Um link só enxerga o próprio negócio.** O negócio vem do link, nunca de um parâmetro.

## Rodar no seu computador

Precisa de Node 22 e de um Postgres 16 (o `docker-compose.yml` sobe um).

```bash
cd server
npm install
docker compose up -d              # Postgres local
cp .env.example .env              # ajuste DATABASE_URL e PUBLIC_URL
npm test                          # todos os testes (precisa de um Postgres; ver TEST_DATABASE_URL)
npm run check                     # tipos + lint + formatação + testes: rode antes de cada commit
npm run dev                       # http://localhost:3000
npm run criar-admin -- --email voce@exemplo.com --nome "Seu nome"   # link do console do admin (/admin/...)
npm run criar-acesso -- "Dudus da Vila"   # cria o negócio e mostra o link do conector (sem passar pelo console)
```

O link aparece **uma vez só**. Trate como senha: quem tem o link mexe no caderno. Para trocar (link vazou, celular perdido): **Novos links da dona** no console do admin, ou `npm run criar-acesso -- --negocio <id> --revogar-antigos`.

O **console do admin** (`/admin/<código>`, fase 6b) lista os negócios com as contagens de uso (sem fiado, clientes nem valores), cria negócio com a dona e o convite pelo WhatsApp, suspende e reativa, troca os links da dona, libera a tela Equipe do painel e registra cada ação em `auditoria_admin`.

Com a **tela Equipe** liberada (fase 6c), a dona adiciona pessoas pelo painel, cada uma com os próprios links. Quem é da equipe anota e cobra, mas não vê lucro, custos nem configurações, e só desfaz o que ela mesma anotou.

Depois de anotar uma venda no painel, a tela oferece o **comprovante** pronto para enviar pelo WhatsApp (texto e link `wa.me`, como na cobrança). Ele também sai do histórico da cliente, inclusive das vendas anotadas no chat.

Na tela **Ajustes** do painel (só a dona), ela muda o nome do negócio, o Pix, o prazo para cobrar, as contas fixas, a meta de lucro e os textos da cobrança e do comprovante. O que existe no chat (`configurar_negocio`, `definir_custo_fixo`) continua valendo e grava no mesmo lugar.

Com o **login** ligado (fase 6d), a pessoa entra em `/entrar` com um código de 6 números enviado por e-mail (Resend), e o conector é `https://.../mcp`, sem segredo, com OAuth. Quem já usa link cadastra o e-mail em **Meu acesso**, no painel; lá também se veem e desligam os aplicativos conectados.

## Publicar

Passo a passo para **Neon (banco) + Render (servidor)**, os dois no plano grátis, em [`../docs/PUBLICAR.md`](../docs/PUBLICAR.md). Em resumo:

- Banco: Neon, conexão direta com `sslmode=verify-full`. As tabelas são criadas na primeira subida.
- Servidor: Render, Web Service com runtime Docker, Root Directory `server`, plano Free, verificação de saúde em **`/ping`** (não toca no banco, para o Neon poder dormir). Variáveis: `DATABASE_URL` e `PUBLIC_URL`; para o login, `RESEND_API_KEY` e `EMAIL_REMETENTE`.
- Link do console do admin: uma consulta no SQL Editor do Neon (está no guia), ou `npm run criar-admin` do seu computador. Os negócios e os links das donas saem do console.
- Supabase também funciona: use a conexão "Session pooler" e o certificado do projeto em `DATABASE_SSL_CA`.

Para testar do seu computador antes de publicar, um túnel HTTPS serve: `cloudflared tunnel --url http://localhost:3000` (use o endereço que ele mostrar como `PUBLIC_URL`).

## Conectar no chat de IA

Os nomes dos menus mudam com frequência e a disponibilidade de conectores personalizados depende do plano de cada serviço. Se algo estiver diferente, procure por "conector personalizado" / "custom connector" na ajuda do serviço.

**Claude (claude.ai ou app):** Configurações → Conectores → Adicionar conector personalizado → cole o link `https://.../mcp/<token>` → Adicionar. Depois, numa conversa, ative o conector "caderninho" no menu de ferramentas. O conector adicionado no site também aparece no app do celular, onde dá para **ditar** em vez de digitar.

**ChatGPT:** os conectores MCP personalizados ficam no **modo desenvolvedor** (Configurações → Apps e conectores → Avançado). Crie um conector com o mesmo link, sem autenticação.

Na primeira conversa vale pedir: _"Configura meu negócio: nome Dudus da Vila, Pix dudus@email.com, nome Maria Silva, cidade Recife"_ e _"cadastra os produtos: dudu de morango 2,50 custa 0,85…"_.

## Robô do WhatsApp (desligado)

O código da primeira versão continua em `src/whatsapp/`, `src/fila.ts` e `src/processar.ts`, com testes. Ele só liga se as quatro variáveis `WHATSAPP_*` do `.env.example` forem preenchidas. Enquanto isso, `/webhook` não existe.

## Como está organizado

| Pasta                                                | O quê                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/mcp/`                                           | Rota `/mcp/<token>` (Streamable HTTP, sem sessão), `servidor.ts` e `ferramentas/`, um arquivo por assunto (vendas, clientes, catálogo, lucro, negócio)                                                                                                                                                  |
| `src/painel/`, `painel-web/`                         | Painel: `rota.ts` (rotas), `resumo.ts` (JSON das telas de leitura), `estaticos.ts`, `escrita.ts` + `escrita/` (vendas e pagamentos, clientes, produtos, equipe, ajustes, validações), `comum.ts`; a página em HTML, CSS e scripts, sem build                                                            |
| `src/acesso.ts`, `src/criar-acesso.ts`               | Links de acesso (só o hash fica no banco)                                                                                                                                                                                                                                                               |
| `src/admin/`, `admin-web/`, `src/criar-admin.ts`     | Console do admin da plataforma: negócios, convites, suspensão, auditoria                                                                                                                                                                                                                                |
| `src/dominio/equipe.ts`, `src/dominio/permissoes.ts` | Equipe do negócio (dona e membros) e o que cada papel pode fazer                                                                                                                                                                                                                                        |
| `src/login/`, `entrar-web/`, `src/correio/`          | Login por código no e-mail: código, sessão (cookie), página de entrada e permissão; envio pelo Resend                                                                                                                                                                                                   |
| `src/inicio.ts`, `inicio-web/`                       | Página de apresentação em `/`, com o botão Entrar                                                                                                                                                                                                                                                       |
| `src/oauth/`                                         | OAuth do conector: registro de aplicativos, autorização, tokens                                                                                                                                                                                                                                         |
| `src/log.ts`                                         | Log estruturado (JSON por linha); scripts de linha de comando escrevem texto simples                                                                                                                                                                                                                    |
| `src/dominio/`                                       | Regras do negócio, sem HTTP: `livro.ts` (lançamentos e fiado), `clientes.ts`, `negocio.ts`, `catalogo.ts`, `custos-fixos.ts`, `lucro.ts`, `pix.ts`, `textos.ts`, `datas.ts`, `resolucao.ts`; `relatorios.ts` (leitura) e `operacoes.ts` (regras de escrita), compartilhados pelo conector e pelo painel |
| `src/db/`                                            | Interface do banco (o resto do código não importa `pg`), transação e migrações                                                                                                                                                                                                                          |
| `src/whatsapp/`, `src/fila.ts`, `src/processar.ts`   | Robô do WhatsApp (desligado)                                                                                                                                                                                                                                                                            |
| `test/`, `test/apoio/`                               | Testes: unidade, banco, WhatsApp e MCP (com o cliente oficial do SDK); `apoio/` tem o banco de teste, os falsos nomeados (WhatsApp, log, Graph API) e objetos de exemplo                                                                                                                                |

Regras de código (tamanho de função, nomes, tipos, testes, logs): [`CLAUDE.md`](../CLAUDE.md) na raiz.

Decisões que valem para tudo:

- Dinheiro é sempre centavos inteiros.
- O livro-razão só aceita inserção: o próprio banco recusa `UPDATE` e `DELETE` em lançamentos. Corrigir é estornar. Excluir a conta inteira continua possível.
- O custo de cada item é copiado na venda, para o lucro de meses passados não mudar quando o custo muda.
