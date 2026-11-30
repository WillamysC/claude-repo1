import { z } from "zod";
import { hojeEm, type Produto, resolverCliente, resolverProduto } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import { type Cliente, criarCliente, type ItemCompra } from "../../dominio/livro.js";
import { anotarPagamento, anotarVenda, desfazerUltimo } from "../../dominio/operacoes.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento } from "../../dominio/textos.js";
import { type Contexto, Data, dataOu, explicarCliente, Forma, nada, ok, Reais, reais, Recusou } from "./comum.js";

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
      try {
        return await tx(async (c) => {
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
          if (problemas.length) throw new Recusou(problemas.join("\n"));

          const r = await anotarVenda(c, neg.id, {
            cliente: cli, itens, totalCombinadoCentavos: a.total_combinado !== undefined ? reais(a.total_combinado) : undefined,
            pagoCentavos: a.pago_agora !== undefined ? reais(a.pago_agora) : 0, forma: a.forma_pagamento, data,
            confirmarRepeticao: a.confirmar_repeticao, origem: "mcp",
        });
        if (!r.ok) {
          // A cliente nova não pode ficar cadastrada se a venda não foi gravada: a transação desfaz tudo.
          throw new Recusou(r.motivo === "repetida" ? `${r.mensagem} Se for mesmo outra venda, chame de novo com confirmar_repeticao=true.` : r.mensagem);
        }
        let txt = confirmacaoCompra(cli, r.lancamento, r.saldo).replace(/\n_Errou.*$/, "");
        if (rc.tipo === "nenhum") txt += `\n(Cliente nova cadastrada: ${cli.nome}.)`;
        if (r.passouLimite) txt += `\n⚠️ Passou do limite de fiado de ${brl(cli.limite_centavos!)}.`;
        if (data !== hojeEm(neg.fuso)) txt += `\n(Data da venda: ${data.split("-").reverse().join("/")}.)`;
        return ok(txt + "\nSe errou, é só pedir para desfazer.");
        });
      } catch (e) {
        if (e instanceof Recusou) return nada(e.message);
        throw e;
      }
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
        const r = await anotarPagamento(c, neg.id, { cliente: cli, valorCentavos: a.valor !== undefined ? reais(a.valor) : undefined, quitar: a.quitar_tudo, forma: a.forma_pagamento, data, origem: "mcp" });
        if (!r.ok) return nada(r.mensagem);
        return ok(confirmacaoPagamento(cli, r.valor, r.saldo).replace(/\n_Errou.*$/, "") + "\nSe errou, é só pedir para desfazer.");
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
        const r = await desfazerUltimo(c, neg.id, "mcp");
        if (!r.ok) return nada(r.mensagem);
        return ok(confirmacaoEstorno(r.cliente, r.estornado, r.saldo));
      }),
  );
}
