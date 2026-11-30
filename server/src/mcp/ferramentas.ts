import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { transacao, type Banco, type Conexao } from "../db/banco.js";
import {
  custosFixosVigentes, definirCustoFixo, hojeEm, listarProdutos, removerProduto, resolverCliente, resolverProduto, salvarProduto,
  type Produto, type Resolucao,
} from "../dominio/catalogo.js";
import { brl, type Centavos } from "../dominio/dinheiro.js";
import {
  criarCliente, devedores, emAberto, estornarUltimo, itensVendidos, lancamentosValidos, registrarCompra, registrarPagamento, saldo,
  type Cliente, type ItemCompra, type Negocio,
} from "../dominio/livro.js";
import { contaPE, precoParaMargem, resultadoPeriodo } from "../dominio/lucro.js";
import { pixCopiaECola } from "../dominio/pix.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento, mensagemCobranca, resumoMes } from "../dominio/textos.js";

export const INSTRUCOES = `Você está conectado ao Caderninho, o caderno de vendas e fiado de um pequeno negócio.
A pessoa que conversa com você é a dona do negócio. Ela fala do jeito dela ("a Ana levou 3 dudu de morango, fiado", "o Josué pagou 20"); você traduz isso em chamadas das ferramentas.

Regras:
- Os números vêm sempre das ferramentas. Não calcule nem invente saldo, total, preço ou lucro por conta própria.
- Depois de anotar algo, mostre a confirmação devolvida pela ferramenta, sem mudar valores.
- Quando a ferramenta disser "NADA FOI ANOTADO", pergunte à pessoa o que falta (qual cliente, qual preço) e chame de novo. Nunca escolha sozinho entre dois clientes parecidos.
- Só use cliente_novo=true quando a pessoa confirmar que é uma cliente nova.
- Valores em reais com ponto decimal (2.5 = R$ 2,50). Datas em AAAA-MM-DD; sem data, vale hoje.
- Uma mensagem pode ter várias operações ("Ana levou 2 e a Bia pagou 10"): faça uma chamada para cada.
- Se ela errou, use desfazer_ultimo. Nada é apagado: o caderno guarda o estorno.
- Cobrança: gerar_cobranca devolve o texto pronto, o Pix e um link do WhatsApp. Mostre o texto e o link; quem envia para a cliente é a dona, pelo WhatsApp dela.`;

type Resposta = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): Resposta => ({ content: [{ type: "text", text }] });
const naoAnotado = (motivo: string): Resposta => ok(`NADA FOI ANOTADO. ${motivo}`);
const nada = naoAnotado;

const reais = (v: number): Centavos => Math.round(v * 100);
const Reais = z.number().finite().nonnegative().max(1_000_000);
const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use AAAA-MM-DD").optional().describe("AAAA-MM-DD. Omita para hoje.");
const Forma = z.enum(["pix", "dinheiro", "cartao"]).optional();

export function normalizarTelefone(s: string): string | null {
  let d = s.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.length >= 12 && d.length <= 13 ? d : null;
}
const linkWhatsApp = (fone: string | null, texto: string) => `https://wa.me/${fone ?? ""}?text=${encodeURIComponent(texto)}`;

const descCliente = (c: Cliente) => `${c.nome}${c.telefone ? ` (tel. ${c.telefone})` : ""} [id: ${c.id}]`;

/**
 * Explica por que o cliente não foi resolvido. `para` muda a sugestão:
 * numa venda, pode ser cliente nova; num pagamento, não (quem é novo não tem o que pagar).
 */
function explicarCliente(r: Exclude<Resolucao<Cliente>, { tipo: "unico" }>, texto: string, para: "venda" | "pagamento" | "consulta"): Resposta {
  const nada = (m: string) => (para === "consulta" ? ok(m) : naoAnotado(m));
  if (r.tipo === "ambiguo")
    return nada(`Tem mais de um cliente que pode ser "${texto}":\n${r.opcoes.map((o, i) => `${i + 1}) ${descCliente(o)}`).join("\n")}\nPergunte qual é e chame de novo usando o id.`);
  const parecidos = r.parecidos.length ? ` Parecidos:\n${r.parecidos.map((o) => `- ${descCliente(o)}`).join("\n")}\n` : " ";
  const pergunta =
    para === "venda"
      ? r.parecidos.length
        ? "Pergunte se é um desses ou se é cliente nova (aí chame de novo com cliente_novo=true)."
        : "Pergunte se é cliente nova (aí chame de novo com cliente_novo=true) ou se está anotada com outro nome."
      : para === "pagamento"
        ? r.parecidos.length
          ? "Pergunte se é um desses. Pagamento só se anota para quem já está no caderno."
          : "Pagamento só se anota para quem já está no caderno. Pergunte se está anotada com outro nome, ou se a compra ainda não foi anotada (aí anote a venda primeiro)."
        : r.parecidos.length
          ? "Pergunte se é um desses."
          : "Pergunte se está anotada com outro nome.";
  return nada(`Não achei cliente "${texto}".${parecidos}${pergunta}`);
}

/** Data efetiva: a informada, ou hoje no fuso do negócio. Data no futuro é recusada. */
function dataOu(neg: Negocio, data?: string): string | Resposta {
  const hoje = hojeEm(neg.fuso);
  if (!data) return hoje;
  if (data > hoje) return nada(`A data ${data} está no futuro (hoje é ${hoje}).`);
  return data;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Registra as ferramentas de UM negócio. O negócio vem do link de acesso, nunca de um parâmetro. */
export function criarServidorMcp(banco: Banco, neg: Negocio): McpServer {
  const s = new McpServer({ name: "caderninho", version: "0.2.0" }, { instructions: INSTRUCOES });
  const tx = <T>(fn: (c: Conexao) => Promise<T>) => transacao(banco, fn);

  s.registerTool(
    "configurar_negocio",
    {
      title: "Configurar o negócio",
      description: "Mostra ou altera os dados do negócio: nome que vai nas mensagens, chave Pix (com nome e cidade do recebedor) e meta de lucro mensal. Chame sem argumentos para ver como está.",
      inputSchema: {
        nome: z.string().min(1).max(80).optional(),
        pix_chave: z.string().min(1).max(77).optional().describe("CPF, CNPJ, celular (+55...), e-mail ou chave aleatória"),
        pix_nome: z.string().min(1).max(60).optional().describe("Nome de quem recebe, como aparece no banco"),
        pix_cidade: z.string().min(1).max(40).optional(),
        meta_lucro_mensal: Reais.optional().describe("Quanto quer lucrar por mês, em reais"),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      const r = await banco.query<Negocio>(
        `update negocio set nome = coalesce($2, nome), pix_chave = coalesce($3, pix_chave), pix_nome = coalesce($4, pix_nome),
                pix_cidade = coalesce($5, pix_cidade), meta_lucro_centavos = coalesce($6, meta_lucro_centavos)
          where id = $1 returning *`,
        [neg.id, a.nome ?? null, a.pix_chave ?? null, a.pix_nome ?? null, a.pix_cidade ?? null, a.meta_lucro_mensal === undefined ? null : reais(a.meta_lucro_mensal)],
      );
      Object.assign(neg, r.rows[0]);
      const faltando = [!neg.pix_chave && "chave Pix", !neg.pix_nome && "nome do recebedor do Pix", !neg.pix_cidade && "cidade do Pix"].filter(Boolean);
      return ok(
        `Negócio: ${neg.nome ?? "(sem nome)"}\nPix: ${neg.pix_chave ?? "—"} · ${neg.pix_nome ?? "—"} · ${neg.pix_cidade ?? "—"}\nMeta de lucro: ${neg.meta_lucro_centavos ? brl(neg.meta_lucro_centavos) + " por mês" : "—"}` +
          (faltando.length ? `\nFalta para a cobrança sair com Pix: ${faltando.join(", ")}.` : ""),
      );
    },
  );

  s.registerTool(
    "buscar_clientes",
    {
      title: "Buscar clientes",
      description: "Lista clientes com o saldo de cada um. Com texto, filtra por nome ou apelido. Use para achar o id de um cliente.",
      inputSchema: { texto: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ texto }) => {
      const r = await banco.query<Cliente & { saldo: number }>(
        `select c.id, c.negocio_id, c.nome, c.apelidos, c.telefone, c.limite_centavos, s.saldo_centavos as saldo
           from cliente c join saldo_cliente s on s.cliente_id = c.id
          where c.negocio_id = $1 and not c.arquivado
            and ($2::text is null or normalizar(c.nome) like '%' || normalizar($2) || '%'
                 or exists (select 1 from unnest(c.apelidos) a where normalizar(a) like '%' || normalizar($2) || '%')
                 or similarity(normalizar(c.nome), normalizar($2)) > 0.3)
          order by c.nome limit 50`,
        [neg.id, texto?.trim() || null],
      );
      if (!r.rows.length) return ok(texto ? `Nenhum cliente parecido com "${texto}".` : "Nenhum cliente cadastrado ainda.");
      return ok(r.rows.map((c) => `- ${descCliente(c)}: ${c.saldo > 0 ? `deve ${brl(c.saldo)}` : c.saldo < 0 ? `crédito de ${brl(-c.saldo)}` : "em dia"}`).join("\n"));
    },
  );

  s.registerTool(
    "cadastrar_cliente",
    {
      title: "Cadastrar cliente",
      description: "Cadastra um cliente ou atualiza telefone, apelidos e limite de fiado de um que já existe com o mesmo nome. O telefone é usado no link de cobrança pelo WhatsApp.",
      inputSchema: {
        nome: z.string().min(1).max(80),
        telefone: z.string().max(30).optional().describe("Com DDD. Ex.: (81) 99999-1234"),
        apelidos: z.array(z.string().min(1).max(40)).max(10).optional().describe('Outros jeitos de chamar: "Aninha", "Ana da rua 7"'),
        limite_fiado: Reais.optional().describe("Avisa quando a dívida passar disso. 0 tira o limite."),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      const fone = a.telefone ? normalizarTelefone(a.telefone) : null;
      if (a.telefone && !fone) return nada(`O telefone "${a.telefone}" não parece um celular com DDD.`);
      return tx(async (c) => {
        const existentes = (await c.query<Cliente>("select id, negocio_id, nome, apelidos, telefone, limite_centavos from cliente where negocio_id = $1 and not arquivado and normalizar(nome) = normalizar($2)", [neg.id, a.nome])).rows;
        if (existentes.length > 1) return nada(`Já existem ${existentes.length} clientes chamados "${a.nome}". Use apelidos para diferenciar.`);
        let cli = existentes[0];
        const criado = !cli;
        if (!cli) cli = await criarCliente(c, neg.id, a.nome, { apelidos: a.apelidos, telefone: fone ?? undefined });
        else
          cli = (
            await c.query<Cliente>(
              `update cliente set telefone = coalesce($2, telefone),
                      apelidos = case when $3::text[] is null then apelidos else (select array_agg(distinct x) from unnest(apelidos || $3::text[]) x) end
                where id = $1 returning id, negocio_id, nome, apelidos, telefone, limite_centavos`,
              [cli.id, fone, a.apelidos ?? null],
            )
          ).rows[0]!;
        if (a.limite_fiado !== undefined)
          cli = (await c.query<Cliente>("update cliente set limite_centavos = $2 where id = $1 returning id, negocio_id, nome, apelidos, telefone, limite_centavos", [cli.id, a.limite_fiado > 0 ? reais(a.limite_fiado) : null])).rows[0]!;
        return ok(
          `${criado ? "✅ Cliente cadastrado" : "✅ Cliente atualizado"}: ${descCliente(cli)}` +
            (cli.apelidos.length ? `\nApelidos: ${cli.apelidos.join(", ")}` : "") +
            (cli.limite_centavos ? `\nLimite de fiado: ${brl(cli.limite_centavos)}` : ""),
        );
      });
    },
  );

  s.registerTool(
    "registrar_venda",
    {
      title: "Registrar venda",
      description:
        "Anota uma venda para um cliente: paga na hora, no fiado, ou parte paga. Use os nomes dos produtos como a pessoa falou; o preço vem do catálogo. " +
        "Se o produto não estiver no catálogo, informe preco_unitario. Devolve a confirmação com o saldo do cliente.",
      inputSchema: {
        cliente: z.string().min(1).max(80).describe("Nome, apelido ou id do cliente"),
        itens: z
          .array(
            z.object({
              produto: z.string().min(1).max(80),
              quantidade: z.number().positive().max(10_000),
              preco_unitario: Reais.optional().describe("Só se for diferente do catálogo ou se o produto não estiver cadastrado"),
            }),
          )
          .min(1)
          .max(30),
        total_combinado: Reais.optional().describe('Quando ela fala um valor fechado ("3 por 5 reais"), vale este total'),
        pago_agora: Reais.optional().describe("Quanto foi pago no ato. 0 ou omitido = tudo no fiado. Igual ao total = pago."),
        forma_pagamento: Forma,
        data: Data,
        cliente_novo: z.boolean().optional().describe("true só se a pessoa confirmou que é cliente nova"),
        confirmar_repeticao: z.boolean().optional().describe("true se a pessoa confirmou que é mesmo uma segunda venda igual"),
      },
    },
    async (a) => {
      const data = dataOu(neg, a.data);
      if (typeof data !== "string") return data;
      return tx(async (c) => {
        // Cliente
        let cli: Cliente;
        const rc = await resolverCliente(c, neg.id, a.cliente);
        if (rc.tipo === "unico") cli = rc.item;
        else if (rc.tipo === "nenhum" && a.cliente_novo) cli = await criarCliente(c, neg.id, a.cliente);
        else return explicarCliente(rc, a.cliente, "venda");

        // Itens
        const itens: ItemCompra[] = [];
        const problemas: string[] = [];
        for (const it of a.itens) {
          const rp = await resolverProduto(c, neg.id, it.produto);
          const p: Produto | undefined = rp.tipo === "unico" ? rp.item : undefined;
          if (it.preco_unitario !== undefined) {
            itens.push({ produtoId: p?.id, nome: p?.nome ?? it.produto, qtd: it.quantidade, precoCentavos: reais(it.preco_unitario), custoCentavos: p?.custo_centavos ?? null });
          } else if (p) {
            itens.push({ produtoId: p.id, nome: p.nome, qtd: it.quantidade, precoCentavos: p.preco_centavos, custoCentavos: p.custo_centavos });
          } else if (rp.tipo === "ambiguo") {
            problemas.push(`"${it.produto}" pode ser: ${rp.opcoes.map((o) => `${o.nome} (${brl(o.preco_centavos)})`).join(", ")}. Qual?`);
          } else {
            problemas.push(`"${it.produto}" não está no catálogo. Qual o preço? (dá para cadastrar com salvar_produto)`);
          }
        }
        if (problemas.length) return nada(problemas.join("\n"));

        const soma = itens.reduce((t, i) => t + Math.round(i.qtd * i.precoCentavos), 0);
        const total = a.total_combinado !== undefined ? reais(a.total_combinado) : soma;
        const pago = a.pago_agora !== undefined ? reais(a.pago_agora) : 0;
        if (total <= 0) return nada("O total da venda deu zero.");
        if (pago > total) return nada(`O valor pago (${brl(pago)}) é maior que a venda (${brl(total)}). Se sobrou, anote o resto como pagamento.`);

        if (!a.confirmar_repeticao) {
          const dup = await c.query(
            `select 1 from lancamento l where negocio_id = $1 and cliente_id = $2 and tipo = 'compra' and total_centavos = $3
                and pago_na_hora_centavos = $4 and itens = $5::jsonb and criado_em > now() - interval '3 minutes'
                and not exists (select 1 from lancamento e where e.estorna_id = l.id)`,
            [neg.id, cli.id, total, pago, JSON.stringify(itens)],
          );
          if (dup.rowCount)
            return nada(`Uma venda igual para ${cli.nome} (${brl(total)}) foi anotada há menos de 3 minutos. Se for mesmo outra venda, chame de novo com confirmar_repeticao=true.`);
        }

        const r = await registrarCompra(c, {
          negocioId: neg.id, clienteId: cli.id, itens, totalInformadoCentavos: a.total_combinado !== undefined ? total : undefined,
          pagoNaHoraCentavos: pago, forma: a.forma_pagamento, ocorreuEm: data, origem: "mcp",
        });
        let txt = confirmacaoCompra(cli, r.lancamento, r.saldo).replace(/\n_Errou.*$/, "");
        if (rc.tipo === "nenhum") txt += `\n(Cliente nova cadastrada: ${cli.nome}.)`;
        if (cli.limite_centavos && r.saldo > cli.limite_centavos) txt += `\n⚠️ Passou do limite de fiado de ${brl(cli.limite_centavos)}.`;
        if (data !== hojeEm(neg.fuso)) txt += `\n(Data da venda: ${data.split("-").reverse().join("/")}.)`;
        return ok(txt + "\nSe errou, é só pedir para desfazer.");
      });
    },
  );

  s.registerTool(
    "registrar_pagamento",
    {
      title: "Registrar pagamento",
      description: "Anota um pagamento de um cliente (parcial ou total). quitar_tudo=true paga o saldo inteiro. O pagamento abate primeiro as compras mais antigas.",
      inputSchema: {
        cliente: z.string().min(1).max(80).describe("Nome, apelido ou id"),
        valor: Reais.positive().optional(),
        quitar_tudo: z.boolean().optional().describe('"Acertou", "pagou tudo"'),
        forma_pagamento: Forma,
        data: Data,
      },
    },
    async (a) => {
      const data = dataOu(neg, a.data);
      if (typeof data !== "string") return data;
      if (!a.valor && !a.quitar_tudo) return nada("Informe o valor pago ou quitar_tudo=true.");
      return tx(async (c) => {
        const rc = await resolverCliente(c, neg.id, a.cliente);
        if (rc.tipo !== "unico") return explicarCliente(rc, a.cliente, "pagamento");
        const cli = rc.item;
        const atual = await saldo(c, cli.id);
        const valor = a.quitar_tudo ? atual : reais(a.valor!);
        if (valor <= 0) return nada(`${cli.nome} não deve nada.`);
        const r = await registrarPagamento(c, { negocioId: neg.id, clienteId: cli.id, valorCentavos: valor, forma: a.forma_pagamento, ocorreuEm: data, origem: "mcp" });
        return ok(confirmacaoPagamento(cli, valor, r.saldo).replace(/\n_Errou.*$/, "") + "\nSe errou, é só pedir para desfazer.");
      });
    },
  );

  s.registerTool(
    "desfazer_ultimo",
    {
      title: "Desfazer o último registro",
      description: "Desfaz a última venda ou pagamento anotado (das últimas 24 horas), registrando um estorno. Use quando a pessoa disser que errou.",
      inputSchema: {},
      annotations: { destructiveHint: true },
    },
    async () =>
      tx(async (c) => {
        const r = await estornarUltimo(c, neg.id, { origem: "mcp" });
        if (!r) return nada("Não há registro das últimas 24 horas para desfazer.");
        const cli = (await c.query<Cliente>("select id, negocio_id, nome, apelidos, telefone, limite_centavos from cliente where id = $1", [r.estornado.cliente_id])).rows[0]!;
        return ok(confirmacaoEstorno(cli, r.estornado, r.saldo));
      }),
  );

  s.registerTool(
    "consultar_cliente",
    {
      title: "Consultar cliente",
      description: "Saldo, o que está em aberto (compra por compra) e os últimos registros de um cliente.",
      inputSchema: { cliente: z.string().min(1).max(80) },
      annotations: { readOnlyHint: true },
    },
    async ({ cliente }) => {
      const rc = await resolverCliente(banco, neg.id, cliente);
      if (rc.tipo !== "unico") return explicarCliente(rc, cliente, "consulta");
      const cli = rc.item;
      const [s0, ab, todos] = await Promise.all([saldo(banco, cli.id), emAberto(banco, cli.id), lancamentosValidos(banco, cli.id)]);
      const dt = (iso: string) => iso.split("-").reverse().join("/");
      const ultimos = todos.slice(-8).reverse().map((l) =>
        l.tipo === "compra"
          ? `- ${dt(l.ocorreu_em)} compra ${(l.itens ?? []).map((i) => `${i.qtd} ${i.nome}`).join(" + ")}: ${brl(l.total_centavos ?? 0)}${l.valor_centavos > 0 ? ` (${brl(l.valor_centavos)} no fiado)` : " (pago)"}`
          : `- ${dt(l.ocorreu_em)} ${l.tipo}: ${brl(Math.abs(l.valor_centavos))}`,
      );
      return ok(
        `${descCliente(cli)}\n${s0 > 0 ? `Deve ${brl(s0)}` : s0 < 0 ? `Tem crédito de ${brl(-s0)}` : "Em dia"}` +
          (cli.limite_centavos ? ` · limite ${brl(cli.limite_centavos)}` : "") +
          (ab.length ? `\n\nEm aberto (do mais antigo):\n${ab.map((x) => `- ${dt(x.lancamento.ocorreu_em)}: ${brl(x.restaCentavos)}`).join("\n")}` : "") +
          (ultimos.length ? `\n\nÚltimos registros:\n${ultimos.join("\n")}` : "\n\nNenhum registro ainda."),
      );
    },
  );

  s.registerTool(
    "listar_devedores",
    {
      title: "Quem está devendo",
      description: "Lista quem deve, quanto e desde quando, do maior para o menor, com o total na rua.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const ds = await devedores(banco, neg.id);
      if (!ds.length) return ok("Ninguém está devendo. ✨");
      const hoje = hojeEm(neg.fuso);
      const linhas = await Promise.all(
        ds.map(async (d) => {
          const ab = await emAberto(banco, d.cliente.id);
          const desde = ab[0]?.lancamento.ocorreu_em;
          const dias = desde ? Math.round((Date.parse(hoje) - Date.parse(desde)) / 86_400_000) : 0;
          return `- ${d.cliente.nome}: ${brl(d.saldo)}${desde ? ` (desde ${desde.split("-").reverse().slice(0, 2).join("/")}, ${dias} dias)` : ""}`;
        }),
      );
      const total = ds.reduce((t, d) => t + d.saldo, 0);
      return ok(`Total no fiado: ${brl(total)} com ${ds.length} cliente(s)\n${linhas.join("\n")}`);
    },
  );

  s.registerTool(
    "gerar_cobranca",
    {
      title: "Gerar cobrança",
      description:
        "Monta a mensagem de cobrança de um cliente com a lista do que está em aberto, o Pix copia e cola já com o valor e um link que abre o WhatsApp com o texto pronto. " +
        "Não envia nada: quem envia é a dona do negócio. Mostre o texto e o link.",
      inputSchema: { cliente: z.string().min(1).max(80) },
      annotations: { readOnlyHint: true },
    },
    async ({ cliente }) => {
      const rc = await resolverCliente(banco, neg.id, cliente);
      if (rc.tipo !== "unico") return explicarCliente(rc, cliente, "consulta");
      const cli = rc.item;
      const s0 = await saldo(banco, cli.id);
      if (s0 <= 0) return ok(`${cli.nome} não deve nada. Nada para cobrar.`);
      const ab = await emAberto(banco, cli.id);
      const temPix = neg.pix_chave && neg.pix_nome && neg.pix_cidade;
      const pix = temPix ? pixCopiaECola({ chave: neg.pix_chave!, nome: neg.pix_nome!, cidade: neg.pix_cidade!, valorCentavos: s0 }) : undefined;
      const texto = mensagemCobranca({ cliente: cli, negocio: neg.nome ?? "nosso caderno", abertos: ab, saldo: s0, pix });
      return ok(
        `Cobrança de ${cli.nome} (${brl(s0)}):\n\n${texto}\n\n` +
          `Abrir no WhatsApp ${cli.telefone ? "da cliente" : "(escolha o contato)"}: ${linkWhatsApp(cli.telefone, texto)}` +
          (temPix ? "" : "\n\n(Sem Pix: configure chave, nome e cidade com configurar_negocio.)") +
          (cli.telefone ? "" : "\n(Dica: cadastre o telefone da cliente para o link abrir direto na conversa dela.)"),
      );
    },
  );

  s.registerTool(
    "salvar_produto",
    {
      title: "Cadastrar ou alterar produto",
      description: "Cadastra um produto com preço (e custo por unidade, opcional) ou altera um existente pelo nome. O custo permite calcular margem e lucro.",
      inputSchema: {
        nome: z.string().min(1).max(80),
        preco: Reais.optional().describe("Preço de venda por unidade, em reais"),
        custo: Reais.optional().describe("Quanto custa fazer/comprar uma unidade: ingredientes, embalagem, gás, taxa da maquininha"),
        apelidos: z.array(z.string().min(1).max(40)).max(10).optional(),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      try {
        const { produto: p, criado } = await salvarProduto(banco, neg.id, { nome: a.nome, precoCentavos: a.preco === undefined ? undefined : reais(a.preco), custoCentavos: a.custo === undefined ? undefined : reais(a.custo), apelidos: a.apelidos });
        const m = p.custo_centavos != null && p.preco_centavos > 0 ? ` · margem ${brl(p.preco_centavos - p.custo_centavos)} por unidade (${Math.round(((p.preco_centavos - p.custo_centavos) / p.preco_centavos) * 100)}%)` : "";
        return ok(`✅ ${criado ? "Produto cadastrado" : "Produto atualizado"}: ${p.nome} · ${brl(p.preco_centavos)}${p.custo_centavos != null ? ` · custo ${brl(p.custo_centavos)}` : ""}${m}`);
      } catch (e) {
        return nada(e instanceof Error ? e.message : String(e));
      }
    },
  );

  s.registerTool(
    "remover_produto",
    {
      title: "Remover produto",
      description: "Tira um produto do catálogo. As vendas antigas continuam no histórico.",
      inputSchema: { produto: z.string().min(1).max(80) },
      annotations: { destructiveHint: true },
    },
    async ({ produto }) => {
      const r = await resolverProduto(banco, neg.id, produto);
      if (r.tipo !== "unico") return nada(r.tipo === "ambiguo" ? `Qual destes? ${r.opcoes.map((o) => o.nome).join(", ")}` : `Produto "${produto}" não encontrado.`);
      await removerProduto(banco, neg.id, r.item.id);
      return ok(`✅ ${r.item.nome} saiu do catálogo.`);
    },
  );

  s.registerTool(
    "listar_produtos",
    {
      title: "Catálogo",
      description: "Lista os produtos com preço, custo e margem.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const ps = await listarProdutos(banco, neg.id);
      if (!ps.length) return ok("Catálogo vazio. Cadastre com salvar_produto (nome e preço).");
      return ok(
        ps
          .map((p) => `- ${p.nome}: ${brl(p.preco_centavos)}` + (p.custo_centavos == null ? " · custo não informado" : ` · custo ${brl(p.custo_centavos)} · margem ${p.preco_centavos > 0 ? Math.round(((p.preco_centavos - p.custo_centavos) / p.preco_centavos) * 100) : 0}%`))
          .join("\n"),
      );
    },
  );

  s.registerTool(
    "definir_custo_fixo",
    {
      title: "Definir conta fixa do mês",
      description: "Cadastra ou muda o valor mensal de uma conta fixa (luz do freezer, aluguel, celular, MEI). Valor 0 encerra a conta. As contas cadastradas aparecem no resumo_do_mes.",
      inputSchema: { nome: z.string().min(1).max(60), valor_mensal: Reais },
      annotations: { idempotentHint: true },
    },
    async ({ nome, valor_mensal }) => {
      const hoje = hojeEm(neg.fuso);
      await tx((c) => definirCustoFixo(c, neg.id, nome, reais(valor_mensal), hoje));
      const fs = await custosFixosVigentes(banco, neg.id, hoje);
      const total = fs.reduce((t, f) => t + f.valor_centavos, 0);
      return ok(`✅ ${valor_mensal > 0 ? `${nome}: ${brl(reais(valor_mensal))} por mês` : `${nome} encerrada`}.\nContas fixas agora: ${fs.map((f) => `${f.nome} ${brl(f.valor_centavos)}`).join(", ") || "nenhuma"} · total ${brl(total)}`);
    },
  );

  s.registerTool(
    "resumo_do_mes",
    {
      title: "Resumo e lucro do mês",
      description:
        "Vendas do mês, margem de contribuição, contas fixas, ponto de equilíbrio (quanto vender para empatar, em reais e unidades), quanto falta e quanto está no fiado. " +
        'Responde "estou tendo lucro?", "quanto falta pra empatar?", "como tá o mês?".',
      inputSchema: { mes: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("AAAA-MM. Omita para o mês atual.") },
      annotations: { readOnlyHint: true },
    },
    async ({ mes }) => {
      const hoje = hojeEm(neg.fuso);
      const m = mes ?? hoje.slice(0, 7);
      const [y, mm] = m.split("-").map(Number) as [number, number];
      const ultimo = new Date(Date.UTC(y, mm, 0)).getUTCDate();
      const de = `${m}-01`;
      const ate = `${m}-${String(ultimo).padStart(2, "0")}`;
      if (de > hoje) return ok(`${MESES[mm - 1]} de ${y} ainda não começou.`);
      const atual = m === hoje.slice(0, 7);
      const [itens, fixos, prods, fiado] = await Promise.all([
        itensVendidos(banco, neg.id, de, ate),
        custosFixosVigentes(banco, neg.id, atual ? hoje : ate),
        listarProdutos(banco, neg.id),
        banco.query<{ v: number }>(
          `select coalesce(sum(valor_centavos), 0)::bigint as v from lancamento l where negocio_id = $1 and tipo = 'compra' and ocorreu_em between $2 and $3
              and not exists (select 1 from lancamento e where e.estorna_id = l.id)`,
          [neg.id, de, ate],
        ),
      ]);
      const comCusto = prods.filter((p) => p.custo_centavos != null && p.preco_centavos > 0);
      const reserva = comCusto.length ? comCusto.reduce((t, p) => t + (p.preco_centavos - p.custo_centavos!) / p.preco_centavos, 0) / comCusto.length : null;
      const r = resultadoPeriodo(itens, fixos.reduce((t, f) => t + f.valor_centavos, 0), reserva);
      const dia = atual ? Number(hoje.slice(8)) : ultimo;
      const nomeMes = MESES[mm - 1] ?? m;
      let txt = resumoMes(r, { mes: nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1), diaHoje: dia, diasRestantes: ultimo - dia, unidade: "unidades", noFiado: fiado.rows[0]!.v })
        .replace('"cobra a <nome>" ajuda a fechar o mês.', "Cobrar quem deve ajuda a fechar o mês.");
      if (r.receitaSemCusto > 0) txt += `\n(${brl(r.receitaSemCusto)} em vendas de itens sem custo informado: usei a margem média dos outros.)`;
      if (neg.meta_lucro_centavos && r.margem && r.margem > 0)
        txt += `\nPara lucrar ${brl(neg.meta_lucro_centavos)} no mês, a meta de vendas é ${brl(Math.round((r.fixos + neg.meta_lucro_centavos) / r.margem))}.`;
      if (fixos.length) txt += `\nContas fixas: ${fixos.map((f) => `${f.nome} ${brl(f.valor_centavos)}`).join(", ")}.`;
      return ok(txt);
    },
  );

  s.registerTool(
    "simular_preco",
    {
      title: "Simular preço",
      description: 'Simula "e se eu vender a X?": margem, ponto de equilíbrio e unidades para empatar. Com margem_desejada, sugere o preço. Não grava nada.',
      inputSchema: {
        preco_venda: Reais.positive(),
        custo: Reais,
        custos_fixos: Reais.optional().describe("Omita para usar as contas fixas cadastradas"),
        margem_desejada_pct: z.number().gt(0).lt(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const fixos = a.custos_fixos !== undefined ? reais(a.custos_fixos) : (await custosFixosVigentes(banco, neg.id)).reduce((t, f) => t + f.valor_centavos, 0);
      const c = contaPE(reais(a.preco_venda), reais(a.custo), fixos);
      let txt =
        c.pontoEquilibrio === null
          ? `Vendendo a ${brl(reais(a.preco_venda))} com custo de ${brl(reais(a.custo))}, cada venda dá prejuízo: o preço não cobre o custo.`
          : `Preço ${brl(reais(a.preco_venda))} · custo ${brl(reais(a.custo))}\nMargem de contribuição: ${(c.margem * 100).toFixed(1).replace(".", ",")}%\n` +
            (fixos > 0 ? `Com ${brl(fixos)} de contas fixas, o ponto de equilíbrio é ${brl(c.pontoEquilibrio)} (≈ ${c.unidades} unidades no mês).` : "Sem contas fixas informadas, não dá para calcular o ponto de equilíbrio.");
      if (a.margem_desejada_pct) {
        const p = precoParaMargem(reais(a.custo), a.margem_desejada_pct / 100);
        if (p) txt += `\nPara ter ${a.margem_desejada_pct}% de margem, o preço seria ${brl(p)}.`;
      }
      return ok(txt);
    },
  );

  return s;
}
