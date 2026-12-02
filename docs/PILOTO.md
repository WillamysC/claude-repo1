# Piloto do Caderninho: 4 semanas com a Sial Gourmet

## O que queremos descobrir

> **Se anotar no chat (ou no painel) for tão fácil quanto escrever no caderno, ela larga o caderno de papel.**

Tudo neste guia serve para responder isso com números e com o que ela disser, não com impressão.

| Métrica | Meta ao fim das 4 semanas | Como medir |
|---|---|---|
| Vendas anotadas no Caderninho contra as vendas reais | ≥ 90% | Revisão semanal com ela (seção 4) |
| Dias com uso por semana | ≥ 5 | Consulta 1 (`dias_com_uso`) |
| Erros que passaram sem ela notar (valor ou cliente errado) | 0 | Revisão semanal: conferir o painel com ela |
| Correções (desfazer) | < 10% dos registros | Consulta 1 (`correcoes` ÷ vendas + pagamentos) |
| Pedidos que o chat não entendeu ("NADA FOI ANOTADO" que ela não conseguiu resolver) | Caindo semana a semana | Consulta 2 (`recusadas`) + conversa com ela |
| Cobranças geradas | ≥ 1 por semana | Consulta 2 (`gerar_cobranca`) |
| Ela ainda usa na semana 4 sem ser lembrada | Sim | Consulta 1 + conversa |

O registro de uso guarda só **qual ação, por qual canal, se deu certo e quando**. Nenhum texto da conversa, nome ou valor fica nele.

## 1. Antes de começar (com ela, cerca de 1 hora)

**Conta e conector**
- [ ] O ChatGPT (ou Claude) **dela**, numa conta pessoal. Contas de empresa costumam bloquear conectores personalizados.
- [ ] Conector "Caderninho" criado com o link `/mcp/...` do negócio dela, **sem autenticação**. No ChatGPT, isso exige o modo desenvolvedor; confirme que o plano dela tem.
- [ ] Ela sabe ativar o Caderninho numa conversa e sabe ditar (microfone) em vez de digitar.

**Cadastro inicial (pelo chat, de uma vez)**
- [ ] *"Configura meu negócio: nome Sial Gourmet, Pix ..., nome ..., cidade Camaragibe"*
- [ ] Produtos com preço e custo, numa mensagem só: *"Cadastra estes produtos: bolo de pote 8 reais, custa 3; torta de limão 9, custa 3,20; ..."* (usa `salvar_produtos_em_lote`).
- [ ] Clientes do caderno, numa mensagem só (pode ser uma foto do caderno transcrita por ela ou por você): *"Cadastra estas clientes: Ana Paula 81 99999-1234 Rua 7; Bia; Josué da oficina 81 98888-2222; ..."* (usa `cadastrar_clientes_em_lote`).
- [ ] Contas fixas do mês: *"Luz 90, gás 120, embalagens 80, MEI 76"*.

**Fiado que já está no caderno de papel**

Cada cliente que já deve entra como uma venda chamada "Saldo do caderno", **com data do último dia do mês anterior**. Assim o saldo fica certo e as vendas e o lucro do primeiro mês do piloto não ficam inflados:

> *"A Ana Paula já devia 35 reais do caderno antigo. Anota como 'Saldo do caderno', no dia 30/11."*

- [ ] Um por um, conferindo no painel ao fim se o total no fiado bate com o caderno.

**Painel, servidor e backup**
- [ ] *"Me manda o painel"* → abrir no celular dela → **Adicionar à tela inicial**.
- [ ] Monitor gratuito chamando `https://caderninho-ygxl.onrender.com/ping` a cada 10 minutos (UptimeRobot ou cron-job.org), para o servidor não dormir.
- [ ] Backup configurado e testado uma vez (seção 6).

## 2. Combinado com ela

- Anotar **na hora da venda**, pelo chat (escrevendo ou falando) ou pelo botão **Vender** do painel. O que for mais rápido no momento.
- Se o chat responder que **não anotou**, responder o que ele perguntou. Se não der certo, anotar pelo painel e **tirar um print da conversa**.
- Errou? *"desfaz"* no chat ou o botão **Desfazer** no painel.
- **Durante o piloto, manter o caderno de papel em paralelo na semana 1.** Da semana 2 em diante, só se ela quiser.
- Os links (`/mcp/...` e o do painel) são como senha: não mandar para ninguém.

## 3. Roteiro semana a semana

| Semana | Foco | O que observar |
|---|---|---|
| 1 | Hábito: anotar toda venda, caderno em paralelo | Ela anota no momento ou junta no fim do dia? Chat ou painel? Onde o chat mais recusa? |
| 2 | Largar o caderno; primeiras cobranças pelo Caderninho | Ela usa o "Cobrar"? As clientes pagam pelo Pix copia e cola? |
| 3 | Uso sem lembrete; olhar o lucro | Ela abre a tela Lucro? Mudou algum preço pelo simulador? |
| 4 | Fechamento | Ela continuaria usando? Pagaria? Quanto? O que faltou? |

## 4. Revisão semanal (15 minutos, com ela)

1. **Conferir o painel com a realidade:** pegue 3 a 5 clientes ao acaso e pergunte quanto cada uma deve. Bate com o painel? Se não bater, descubra a venda que faltou ou sobrou. Esse é o número mais importante do piloto.
2. **Ver os números da semana** no console do admin (**Ver semanas** no cartão do negócio), que mostra as consultas 1 e 2 da seção 5. As consultas continuam aqui para quem preferir o SQL Editor do Neon.
3. **Ver os prints** do que deu errado no chat e anotar cada caso numa lista (frase dela → o que o chat fez → o que deveria ter feito). Essa lista é o que melhora as instruções do conector.
4. **Uma pergunta aberta:** "o que foi chato essa semana?".

Guarde as anotações de cada semana; elas viram o relato do piloto (seção 7).

## 5. Consultas de métricas (SQL Editor do Neon)

Troque `'Sial Gourmet'` pelo nome exato do negócio. As semanas começam na segunda-feira e contam pelo **dia em que o registro foi feito** no Caderninho.

**1) Resumo por semana**
```sql
with n as (select id, fuso from negocio where nome = 'Sial Gourmet'),
l as (
  select date_trunc('week', l.criado_em at time zone n.fuso)::date as semana, l.tipo, l.origem
    from lancamento l join n on n.id = l.negocio_id
),
u as (
  select date_trunc('week', u.criado_em at time zone n.fuso)::date as semana, (u.criado_em at time zone n.fuso)::date as dia
    from uso u join n on n.id = u.negocio_id
)
select s.semana,
       count(*) filter (where l.tipo = 'compra')                          as vendas,
       count(*) filter (where l.tipo = 'compra' and l.origem = 'mcp')     as vendas_pelo_chat,
       count(*) filter (where l.tipo = 'compra' and l.origem = 'painel')  as vendas_pelo_painel,
       count(*) filter (where l.tipo = 'pagamento')                       as pagamentos,
       count(*) filter (where l.tipo = 'estorno')                         as correcoes,
       (select count(distinct dia) from u where u.semana = s.semana)      as dias_com_uso
  from (select semana from l union select semana from u) s
  left join l on l.semana = s.semana
 group by s.semana
 order by s.semana;
```

**2) O que ela mais usa e quanto o chat recusou**
```sql
with n as (select id, fuso from negocio where nome = 'Sial Gourmet')
select date_trunc('week', u.criado_em at time zone n.fuso)::date as semana, u.canal, u.acao,
       count(*) as vezes,
       count(*) filter (where u.resultado = 'recusado') as recusadas,
       count(*) filter (where u.resultado = 'erro') as erros
  from uso u join n on n.id = u.negocio_id
 group by 1, 2, 3
 order by 1, 4 desc;
```
`recusadas` em `registrar_venda` são os "NADA FOI ANOTADO": cliente ambígua, cliente nova sem confirmação, produto sem preço, venda repetida. Algumas são esperadas (o Caderninho perguntou em vez de chutar); o que importa é se ela conseguiu resolver.

**3) Fiado hoje**
```sql
select count(*) filter (where s.saldo_centavos > 0) as clientes_devendo,
       round(sum(greatest(s.saldo_centavos, 0)) / 100.0, 2) as total_no_fiado
  from saldo_cliente s join negocio n on n.id = s.negocio_id
 where n.nome = 'Sial Gourmet';
```

## 6. Backup

Toda segunda de madrugada, o GitHub Actions exporta o banco do Neon, **cifra com uma senha** e guarda o arquivo por 90 dias (`.github/workflows/backup.yml`). O repositório é público e qualquer pessoa logada no GitHub consegue baixar os arquivos de um workflow; por isso o arquivo nunca sai sem cifra.

**Configurar (uma vez)**
1. No GitHub, no repositório: **Settings → Secrets and variables → Actions → New repository secret**:
   - `BACKUP_DATABASE_URL`: a mesma string de conexão do Neon que está no Render.
   - `BACKUP_SENHA`: uma senha longa, inventada agora. **Guarde no seu gerenciador de senhas**: sem ela, o backup não abre.
2. Em **Actions → Backup do banco → Run workflow**, rode uma vez e confira que termina verde e com um artefato `backup-caderninho-N`.

**Restaurar (se precisar)**
1. Baixe o artefato da execução desejada (Actions → a execução → Artifacts) e descompacte: sai um `caderninho-AAAA-MM-DD.dump.gpg`.
2. Decifre (pede a senha): `gpg -d caderninho-AAAA-MM-DD.dump.gpg > banco.dump`
3. Crie um projeto ou branch novo no Neon e restaure nele: `pg_restore --no-owner --dbname "STRING_DO_BANCO_NOVO" banco.dump`
4. Troque o `DATABASE_URL` no Render pelo banco novo. Os links do conector e do painel continuam valendo, porque ficam no banco.

## 7. Ao fim das 4 semanas: decidir

Junte os números das 4 semanas e as anotações das revisões, e responda:

| Resultado | Próximo passo |
|---|---|
| Metas batidas, ela quer continuar | Segundo negócio (outro ramo: marmita, manicure), login com OAuth no lugar do link secreto, decidir preço |
| Ela usa, mas algo atrapalha muito | Corrigir o principal problema e repetir 2 semanas |
| Ela não larga o caderno | Entender por quê antes de escrever mais código. Se o problema for abrir o chat, o robô do WhatsApp (código mantido, ver `docs/WHATSAPP-ROBO.md`) volta à mesa |

Perguntas para a conversa final:
- O que você faria se o Caderninho sumisse amanhã?
- O que você mais usou? O que nunca usou?
- Suas clientes reagiram à cobrança com Pix?
- Você pagaria por isso? Quanto por mês?
