# Teste com o Claude de verdade (30/11/2026)

O conector rodando localmente (mesmo código publicado) e o **Claude Code** em modo não interativo fazendo o papel do chat, com só as ferramentas do Caderninho liberadas. Roteiro em `server/scripts/conversa-claude.py`: 11 mensagens escritas como a vendedora escreveria.

## O que deu certo

- O conector conectou pelo HTTP e o Claude achou e usou as ferramentas certas em todos os passos.
- **Nunca inventou cliente.** "a ana levou 3", "a bia pegou 2", "o josué pagou 10": em todos ele recebeu `NADA FOI ANOTADO` e perguntou.
- Com "sim, é cliente nova", chamou de novo com `cliente_novo=true`. Depois, "a Ana" foi resolvida para Ana Paula pelo primeiro nome.
- "Desfaz isso" estornou o pagamento certo e mostrou o saldo de volta.
- A cobrança saiu com o Pix copia e cola inteiro e o link do WhatsApp, deixando claro que quem envia é ela.
- Lucro: cadastrou as duas contas fixas e repetiu os números do resumo.
- Cadastrou apelidos nos produtos por conta própria ("morango", "ninho"), o que ajuda nas próximas vendas.

## O que foi corrigido depois do teste

- No último dia do mês, o resumo dizia "≈ 82 unidades em 0 dias, uns 82 por dia". Agora diz que hoje é o último dia.
- Cliente não encontrado sem nenhum parecido: a mensagem dizia "pergunte se é um desses" sem lista. E num pagamento sugeria "cliente nova", o que não faz sentido. Agora a sugestão depende de ser venda, pagamento ou consulta.

## Para observar no piloto

- O Claude às vezes faz uma conta própria em cima dos números (ex.: "85 dudus por mês, cerca de 3 por dia"). Foi certa aqui, mas é justamente o que as instruções pedem para evitar.
- No Claude Code as ferramentas são carregadas sob demanda (`ToolSearch`); no claude.ai e no ChatGPT isso não aparece.

## Conversa completa

```
===== 1. ELA: Oi! Configura meu negócio: nome Dudus da Vila, Pix dudus@exemplo.com, nome Maria Silva, cidade Recife.
   [conector: [{'name': 'caderninho', 'status': 'connected', 'source': 'dynamic'}] ]
   → ToolSearch({"query": "select:mcp__caderninho__configurar_negocio"})
     ⇠ 
   → configurar_negocio({"nome": "Dudus da Vila", "pix_chave": "dudus@exemplo.com", "pix_nome": "Maria Silva", "pix_cidade": "Recife"})
     ⇠ Negócio: Dudus da Vila | Pix: dudus@exemplo.com · Maria Silva · Recife | Meta de lucro: —
   CLAUDE: Pronto, configurei! ✅
           
           - **Negócio:** Dudus da Vila
           - **Pix:** dudus@exemplo.com
           - **Recebedor:** Maria Silva, Recife
           - **Meta de lucro:** ainda não tem
           
           Quer definir quanto quer lucrar por mês?
   (US$ 0.279)

===== 2. ELA: Cadastra meus dudus: morango 2,50 (custa 0,85 pra fazer), leite ninho 3,00 (custa 1,10) e maracujá 2,50 (custa 0,80).
   → ToolSearch({"query": "select:mcp__caderninho__salvar_produto"})
     ⇠ 
   → salvar_produto({"nome": "Dudu de morango", "preco": 2.5, "custo": 0.85, "apelidos": ["morango"]})
     ⇠ ✅ Produto cadastrado: Dudu de morango · R$ 2,50 · custo R$ 0,85 · margem R$ 1,65 por unidade (66%)
   → salvar_produto({"nome": "Dudu de leite ninho", "preco": 3, "custo": 1.1, "apelidos": ["leite ninho", "ninho"]})
     ⇠ ✅ Produto cadastrado: Dudu de leite ninho · R$ 3,00 · custo R$ 1,10 · margem R$ 1,90 por unidade (63%)
   → salvar_produto({"nome": "Dudu de maracujá", "preco": 2.5, "custo": 0.8, "apelidos": ["maracujá", "maracuja"]})
     ⇠ ✅ Produto cadastrado: Dudu de maracujá · R$ 2,50 · custo R$ 0,80 · margem R$ 1,70 por unidade (68%)
   CLAUDE: Pronto, os 3 dudus estão cadastrados! 🍓🥛💛
           
           - **Morango:** R$ 2,50, custa R$ 0,85, sobra **R$ 1,65** por unidade (66%)
           - **Leite Ninho:** R$ 3,00, custa R$ 1,10, sobra **R$ 1,90** por unidade (63%)
           - **Maracujá:** R$ 2,50, custa R$ 0,80, sobra **R$ 1,70** por unidade (68%)
           
           Para anotar uma venda, é só me dizer, por exemplo: "Ana levou 2 de morango, fiado".
   (US$ 0.324)

===== 3. ELA: a ana levou 3 de morango, fiado
   → ToolSearch({"query": "select:mcp__caderninho__registrar_venda"})
     ⇠ 
   → registrar_venda({"cliente": "Ana", "itens": [{"produto": "morango", "quantidade": 3}], "pago_agora": 0})
     ⇠ NADA FOI ANOTADO. Não achei cliente "Ana". Pergunte se é um desses ou se é cliente nova (aí chame de novo com cliente_novo=true).
   CLAUDE: Ainda não anotei nada: não achei nenhuma cliente chamada **Ana** no caderno.
           
           A Ana é cliente nova? Se for, eu cadastro e já anoto os 3 de morango no fiado.
   (US$ 0.366)

===== 4. ELA: sim, é cliente nova. O nome dela é Ana Paula
   → registrar_venda({"cliente": "Ana Paula", "cliente_novo": true, "itens": [{"produto": "morango", "quantidade": 3}], "pago_agora": 0})
     ⇠ ✅ Ana Paula: 3 Dudu de morango, R$ 7,50, fiado. | Ana Paula deve R$ 7,50 no total. | (Cliente nova cadastrada: Ana Paula.) | Se errou, é só pedir para desfazer.
   CLAUDE: Anotado! ✅
           
           **Ana Paula** levou 3 dudus de morango, **R$ 7,50 no fiado**. Ela foi cadastrada como cliente nova.
           
           Agora ela deve **R$ 7,50** no total.
   (US$ 0.388)

===== 5. ELA: a bia pegou 2 ninho e 1 maracujá, pagou 3 no pix e o resto fica pra depois
   → registrar_venda({"cliente": "Bia", "itens": [{"produto": "ninho", "quantidade": 2}, {"produto": "maracujá", "quantidade": 1}], "pago_agora": 3, "forma_pagamento": "pix"})
     ⇠ NADA FOI ANOTADO. Não achei cliente "Bia". Pergunte se é um desses ou se é cliente nova (aí chame de novo com cliente_novo=true).
   CLAUDE: Ainda não anotei nada: não achei nenhuma **Bia** no caderno.
           
           Ela é cliente nova? Se for, me diz o nome completo e eu já anoto os 2 de Ninho e o de maracujá, com R$ 3 pagos no Pix e o resto no fiado.
   (US$ 0.411)

===== 6. ELA: o josué pagou 10
   → ToolSearch({"query": "select:mcp__caderninho__registrar_pagamento"})
     ⇠ 
   → registrar_pagamento({"cliente": "Josué", "valor": 10})
     ⇠ NADA FOI ANOTADO. Não achei cliente "Josué". Pergunte se é um desses ou se é cliente nova (aí chame de novo com cliente_novo=true).
   CLAUDE: Também não anotei nada: não achei nenhum **Josué** no caderno. Como ele não tem fiado anotado, não tenho de onde abater esses R$ 10.
           
           Ele comprou algo que ainda não foi anotado? Me conta o que ele levou e eu anoto a venda junto com o pagamento.
           
           E a **Bia** continua pendente: ela é cliente nova? Qual o nome completo dela?
   (US$ 0.446)

===== 7. ELA: a Ana pagou 5 reais em dinheiro
   → registrar_pagamento({"cliente": "Ana", "valor": 5, "forma_pagamento": "dinheiro"})
     ⇠ ✅ Ana Paula pagou R$ 5,00. | Ana Paula deve R$ 2,50 no total. | Se errou, é só pedir para desfazer.
   CLAUDE: Anotado! ✅ A **Ana Paula** pagou **R$ 5,00** em dinheiro e agora deve **R$ 2,50**.
           
           Ainda faltam duas anotações:
           - **Bia:** ela é cliente nova? Qual o nome completo dela?
           - **Josué:** não tem nada no caderno dele. O que ele levou?
   (US$ 0.470)

===== 8. ELA: ops, errei, não era a Ana, desfaz isso
   → ToolSearch({"query": "select:mcp__caderninho__desfazer_ultimo"})
     ⇠ 
   → desfazer_ultimo({})
     ⇠ ↩️ Desfeito: pagamento de R$ 5,00 de Ana Paula. | Ana Paula deve R$ 7,50 no total.
   CLAUDE: Desfeito! ↩️ Tirei o pagamento de **R$ 5,00** da Ana Paula, e ela voltou a dever **R$ 7,50**.
           
           Quem pagou os R$ 5 em dinheiro? Me diz o nome que eu anoto certinho.
   (US$ 0.501)

===== 9. ELA: quem tá devendo?
   → ToolSearch({"query": "select:mcp__caderninho__listar_devedores"})
     ⇠ 
   → listar_devedores({})
     ⇠ Total no fiado: R$ 7,50 com 1 cliente(s) | - Ana Paula: R$ 7,50 (desde 30/11, 0 dias)
   CLAUDE: Por enquanto só a **Ana Paula** deve: **R$ 7,50**, desde hoje (30/11). No total, tem **R$ 7,50** no fiado.
           
           Isso ainda não conta a **Bia** nem o **Josué**, porque as anotações deles ficaram pendentes. Se me passar os nomes completos, eu anoto e a lista fica completa.
   (US$ 0.532)

===== 10. ELA: cobra a ana
   → ToolSearch({"query": "select:mcp__caderninho__gerar_cobranca"})
     ⇠ 
   → gerar_cobranca({"cliente": "Ana"})
     ⇠ Cobrança de Ana Paula (R$ 7,50): |  | Oi, Ana! Tudo bem? 😊 | Passando pra lembrar do que ficou anotado aqui no Dudus da Vila: | • 30/11: 3 Dudu de morango (R$ 7,50) | Total em aberto: *R$ 7,50* |  | Pix copia e cola (já com o valor): | 00020126390014br.gov.bcb.pix0117dudus@exemplo.com520400005303986
   CLAUDE: A cobrança da **Ana Paula** está pronta (**R$ 7,50**). Ela não foi enviada; quem manda é você, pelo seu WhatsApp:
           
           > Oi, Ana! Tudo bem? 😊
           > Passando pra lembrar do que ficou anotado aqui no Dudus da Vila:
           > • 30/11: 3 Dudu de morango (R$ 7,50)
           > Total em aberto: *R$ 7,50*
           >
           > Pix copia e cola (já com o valor):
           > 00020126390014br.gov.bcb.pix0117dudus@exemplo.com52040000530398654047.505802BR5911Maria Silva6006Recife62070503***6304871D
           >
           > Qualquer coisa me chama. Obrigado(a)!
           
           📲 **[Abrir no WhatsApp](https://wa.me/?text=Oi%2C%20Ana!%20Tudo%20bem%3F%20%F0%9F%98%8A%0APassando%20pra%20lembrar%20do%20que%20ficou%20anotado%20aqui%20no%20Dudus%20da%20Vila%3A%0A%E2%80%A2%2030%2F11%3A%203%20Dudu%20de%20morango%20(R%24%207%2C50)%0ATotal%20em%20aberto%3A%20*R%24%207%2C50*%0A%0APix%20copia%20e%20cola%20(j%C3%A1%20com%20o%20valor)%3A%0A00020126390014br.gov.bcb.pix0117dudus%40exemplo.com52040000530398654047.505802BR5911Maria%20Silva6006Recife62070503***6304871D%0A%0AQualquer%20coisa%20me%20chama.%20Obrigado(a)!)**
           
           O link abre o WhatsApp para você escolher a conversa da Ana. Se me passar o telefone dela, das próximas vezes ele abre direto na conversa dela.
   (US$ 0.580)

===== 11. ELA: a luz do freezer dá uns 90 por mês e o celular 50. Como tá o mês, tô tendo lucro?
   → ToolSearch({"query": "select:mcp__caderninho__definir_custo_fixo,mcp__caderninho__resumo_do_mes"})
     ⇠  
   → definir_custo_fixo({"nome": "Luz do freezer", "valor_mensal": 90})
     ⇠ ✅ Luz do freezer: R$ 90,00 por mês. | Contas fixas agora: Luz do freezer R$ 90,00 · total R$ 90,00
   → definir_custo_fixo({"nome": "Celular", "valor_mensal": 50})
     ⇠ ✅ Celular: R$ 50,00 por mês. | Contas fixas agora: Celular R$ 50,00, Luz do freezer R$ 90,00 · total R$ 140,00
   → resumo_do_mes({})
     ⇠ 📊 Novembro até hoje (dia 30) | Vendido: R$ 7,50 · margem de 66% | Contas fixas: R$ 140,00 | Ponto de equilíbrio: R$ 212,12 (≈ 85 unidades no mês) |  | Faltam R$ 204,62 pra empatar (≈ 82 unidades em 0 dias, uns 82 por dia). | ⚠️ R$ 7,50 estão no fiado. Cobrar quem deve ajuda a fechar o mês. | Contas 
   CLAUDE: Anotei as contas fixas: luz do freezer **R$ 90** + celular **R$ 50** = **R$ 140 por mês**.
           
           📊 **Novembro (hoje é o último dia):**
           - **Vendido:** R$ 7,50 (margem de 66%)
           - **Para empatar:** precisa vender **R$ 212,12**, cerca de **85 dudus** no mês
           - **Faltam:** R$ 204,62, cerca de 82 dudus
           
           Ainda não está tendo lucro, mas o caderno começou hoje. Só tem a venda da Ana Paula, e as da Bia e do Josué ainda estão pendentes. Por isso esse número não mostra o mês de verdade. Dezembro já vai ser o primeiro mês completo.
           
           Pela conta do caderno, você empata vendendo uns **85 dudus por mês**, cerca de 3 por dia. Tudo que vender a mais disso já é lucro. 💪
   (US$ 0.641)
```
