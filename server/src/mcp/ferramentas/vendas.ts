import { z } from "zod";
import { hojeEm, type Produto, resolverCliente, resolverProduto } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import { type Cliente, criarCliente, estornarUltimo, type ItemCompra, registrarCompra, registrarPagamento, saldo } from "../../dominio/livro.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento } from "../../dominio/textos.js";
import { type Contexto, Data, dataOu, explicarCliente, Forma, nada, ok, Reais, reais } from "./comum.js";

/** Vendas e pagamentos: o que grava no livro-razão. */
export function registrarVendas({ s, neg, tx }: Contexto): void {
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
}
