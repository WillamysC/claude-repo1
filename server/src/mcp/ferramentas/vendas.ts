import { z } from "zod";
import type { Conexao } from "../../db/banco.js";
import { resolverProduto, type Produto } from "../../dominio/catalogo.js";
import { criarCliente, resolverCliente, type Cliente } from "../../dominio/clientes.js";
import { dataBR, hojeEm } from "../../dominio/datas.js";
import { brl, centavosDeReais } from "../../dominio/dinheiro.js";
import type { ItemCompra } from "../../dominio/livro.js";
import type { Negocio } from "../../dominio/negocio.js";
import { pode } from "../../dominio/permissoes.js";
import { anotarPagamento, anotarVenda, desfazerUltimo, Recusou, type VendaAnotada } from "../../dominio/operacoes.js";
import type { Resolucao } from "../../dominio/resolucao.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento, semRodape } from "../../dominio/textos.js";
import {
  centavosOpcionais,
  type Contexto,
  DataIso,
  dataOu,
  DICA_DESFAZER,
  explicarCliente,
  FormaPagamento,
  naoAnotado,
  Reais,
  type Resposta,
  responderTexto,
} from "./comum.js";

const ItemPedido = z.object({
  produto: z.string().min(1).max(80),
  quantidade: z.number().positive().max(10_000),
  preco_unitario: Reais.optional().describe("Só se for diferente do catálogo ou se o produto não estiver cadastrado"),
});
type ItemPedido = z.infer<typeof ItemPedido>;

const EntradaVenda = {
  cliente: z.string().min(1).max(80).optional().describe("Nome, apelido ou id do cliente. Só omita com sem_cliente=true"),
  sem_cliente: z
    .boolean()
    .optional()
    .describe("true só para venda paga na hora a quem a pessoa não quer identificar. Conta no mês, mas não entra no fiado"),
  itens: z.array(ItemPedido).min(1).max(30),
  total_combinado: Reais.optional().describe('Quando ela fala um valor fechado ("3 por 5 reais"), vale este total'),
  pago_agora: Reais.optional().describe(
    "Quanto foi pago no ato. 0 ou omitido = tudo no fiado. Igual ao total = pago. Com sem_cliente=true, omita: vale o total.",
  ),
  forma_pagamento: FormaPagamento,
  data: DataIso,
  cliente_novo: z.boolean().optional().describe("true só se a pessoa confirmou que é cliente nova"),
  confirmar_repeticao: z.boolean().optional().describe("true se a pessoa confirmou que é mesmo uma segunda venda igual"),
};
type PedidoVendaChat = z.infer<z.ZodObject<typeof EntradaVenda>>;

/**
 * Item da venda a partir do que a pessoa falou, ou o texto do problema (produto ambíguo ou sem preço).
 * Preço informado vale sobre o do catálogo.
 *
 *   itemDoPedido({ produto: "morango", quantidade: 3 }, resolucaoUnica) // { nome: "Dudu de morango", qtd: 3, ... }
 */
export function itemDoPedido(it: ItemPedido, rp: Resolucao<Produto>): ItemCompra | string {
  const p = rp.tipo === "unico" ? rp.item : undefined;
  if (it.preco_unitario !== undefined)
    return {
      produtoId: p?.id,
      nome: p?.nome ?? it.produto,
      qtd: it.quantidade,
      precoCentavos: centavosDeReais(it.preco_unitario),
      custoCentavos: p?.custo_centavos ?? null,
    };
  if (p) return { produtoId: p.id, nome: p.nome, qtd: it.quantidade, precoCentavos: p.preco_centavos, custoCentavos: p.custo_centavos };
  if (rp.tipo === "ambiguo")
    return `"${it.produto}" pode ser: ${rp.opcoes.map((o) => `${o.nome} (${brl(o.preco_centavos)})`).join(", ")}. Qual?`;
  return `"${it.produto}" não está no catálogo. Qual o preço? (dá para cadastrar com salvar_produto)`;
}

/** Resolve todos os itens; se algum tiver problema, recusa com a lista de perguntas. */
async function itensDaVenda(c: Conexao, negocioId: string, pedido: ItemPedido[]): Promise<ItemCompra[]> {
  const resultados: (ItemCompra | string)[] = [];
  for (const it of pedido) resultados.push(itemDoPedido(it, await resolverProduto(c, negocioId, it.produto)));
  const problemas = resultados.filter((r): r is string => typeof r === "string");
  if (problemas.length) throw new Recusou({ motivo: "invalida", mensagem: problemas.join("\n") });
  return resultados.filter((r): r is ItemCompra => typeof r !== "string");
}

/** Sem nome, só grava se a pessoa disse que é venda sem cliente: esquecer o nome não pode virar venda paga. */
function problemaDeIdentificacao(a: PedidoVendaChat): string | null {
  if (a.cliente && a.sem_cliente) return "Informe o cliente ou sem_cliente=true, não os dois.";
  if (a.cliente || a.sem_cliente) return null;
  return "Pergunte para quem foi a venda. Se foi paga na hora e a pessoa não quer dizer quem é, chame de novo com sem_cliente=true.";
}

/** Cliente da venda (null = sem cliente); cadastra só com cliente_novo=true e nenhum parecido. Resposta = pergunta para a dona. */
async function clienteDaVenda(
  c: Conexao,
  negocioId: string,
  a: PedidoVendaChat,
): Promise<{ cli: Cliente | null; nova: boolean } | Resposta> {
  const problema = problemaDeIdentificacao(a);
  if (problema) return naoAnotado(problema);
  if (!a.cliente) return { cli: null, nova: false };
  const rc = await resolverCliente(c, negocioId, a.cliente);
  if (rc.tipo === "unico") return { cli: rc.item, nova: false };
  if (rc.tipo === "nenhum" && a.cliente_novo) return { cli: await criarCliente(c, negocioId, a.cliente), nova: true };
  return explicarCliente(rc, a.cliente, "venda");
}

/**
 * Confirmação da venda para o chat, com os avisos (cliente nova, limite, data diferente de hoje).
 *
 *   textoVendaAnotada(ana, venda, { nova: true, data: "2026-11-20", hoje: "2026-11-21" })
 */
export function textoVendaAnotada(cli: Cliente | null, r: VendaAnotada, o: { nova: boolean; data: string; hoje: string }): string {
  let txt = semRodape(confirmacaoCompra(cli, r.lancamento, r.saldo));
  if (cli && o.nova) txt += `\n(Cliente nova cadastrada: ${cli.nome}.)`;
  if (cli && r.passouLimite) txt += `\n⚠️ Passou do limite de fiado de ${brl(cli.limite_centavos!)}.`;
  if (o.data !== o.hoje) txt += `\n(Data da venda: ${dataBR(o.data)}.)`;
  return txt + DICA_DESFAZER;
}

/** A venda inteira numa transação: qualquer recusa desfaz também a cliente nova. */
async function venderNaTransacao(c: Conexao, neg: Negocio, a: PedidoVendaChat, data: string, autorId: string): Promise<Resposta> {
  const quem = await clienteDaVenda(c, neg.id, a);
  if ("content" in quem) return quem;
  const itens = await itensDaVenda(c, neg.id, a.itens);
  const r = await anotarVenda(c, neg.id, {
    cliente: quem.cli,
    itens,
    totalCombinadoCentavos: centavosOpcionais(a.total_combinado),
    pagoCentavos: centavosOpcionais(a.pago_agora),
    forma: a.forma_pagamento,
    data,
    confirmarRepeticao: a.confirmar_repeticao,
    origem: "mcp",
    autorId,
  });
  if (!r.ok) {
    // A cliente nova não pode ficar cadastrada se a venda não foi gravada: a transação desfaz tudo.
    const dica = r.motivo === "repetida" ? " Se for mesmo outra venda, chame de novo com confirmar_repeticao=true." : "";
    throw new Recusou({ motivo: r.motivo, mensagem: r.mensagem + dica });
  }
  return responderTexto(textoVendaAnotada(quem.cli, r, { nova: quem.nova, data, hoje: hojeEm(neg.fuso) }));
}

/** Vendas e pagamentos: o que grava no livro-razão. */
export function registrarVendas(ctx: Contexto): void {
  registrarRegistrarVenda(ctx);
  registrarRegistrarPagamento(ctx);
  registrarDesfazerUltimo(ctx);
}

function registrarRegistrarVenda({ s, neg, usuarioId, tx }: Contexto): void {
  s.registerTool(
    "registrar_venda",
    {
      title: "Registrar venda",
      description:
        "Anota uma venda: paga na hora, no fiado, ou parte paga. Precisa do cliente, a não ser na venda paga na hora com sem_cliente=true. Use os nomes dos produtos como a pessoa falou; o preço vem do catálogo. " +
        "Se o produto não estiver no catálogo, informe preco_unitario. Devolve a confirmação com o saldo do cliente.",
      inputSchema: EntradaVenda,
    },
    async (a): Promise<Resposta> => {
      const data = dataOu(neg, a.data);
      if (typeof data !== "string") return data;
      try {
        return await tx((c) => venderNaTransacao(c, neg, a, data, usuarioId));
      } catch (e) {
        if (e instanceof Recusou) return naoAnotado(e.message);
        throw e;
      }
    },
  );
}

const EntradaPagamento = {
  cliente: z.string().min(1).max(80).describe("Nome, apelido ou id"),
  valor: Reais.positive().optional(),
  quitar_tudo: z.boolean().optional().describe('"Acertou", "pagou tudo"'),
  forma_pagamento: FormaPagamento,
  data: DataIso,
};
type PedidoPagamentoChat = z.infer<z.ZodObject<typeof EntradaPagamento>>;

async function pagarNaTransacao(c: Conexao, negocioId: string, a: PedidoPagamentoChat, data: string, autorId: string): Promise<Resposta> {
  const rc = await resolverCliente(c, negocioId, a.cliente);
  if (rc.tipo !== "unico") return explicarCliente(rc, a.cliente, "pagamento");
  const pedido = {
    cliente: rc.item,
    valorCentavos: centavosOpcionais(a.valor),
    quitar: a.quitar_tudo,
    forma: a.forma_pagamento,
    data,
    origem: "mcp" as const,
    autorId,
  };
  const r = await anotarPagamento(c, negocioId, pedido);
  if (!r.ok) return naoAnotado(r.mensagem);
  return responderTexto(semRodape(confirmacaoPagamento(rc.item, r.valor, r.saldo)) + DICA_DESFAZER);
}

function registrarRegistrarPagamento({ s, neg, usuarioId, tx }: Contexto): void {
  s.registerTool(
    "registrar_pagamento",
    {
      title: "Registrar pagamento",
      description:
        "Anota um pagamento de um cliente (parcial ou total). quitar_tudo=true paga o saldo inteiro. O pagamento abate primeiro as compras mais antigas.",
      inputSchema: EntradaPagamento,
    },
    async (a): Promise<Resposta> => {
      const data = dataOu(neg, a.data);
      if (typeof data !== "string") return data;
      if (!a.valor && !a.quitar_tudo) return naoAnotado("Informe o valor pago ou quitar_tudo=true.");
      return tx((c) => pagarNaTransacao(c, neg.id, a, data, usuarioId));
    },
  );
}

function registrarDesfazerUltimo({ s, neg, usuarioId, papel, tx }: Contexto): void {
  s.registerTool(
    "desfazer_ultimo",
    {
      title: "Desfazer o último registro",
      description:
        "Desfaz a última venda ou pagamento anotado (das últimas 24 horas), registrando um estorno. Use quando a pessoa disser que errou.",
      inputSchema: {},
      annotations: { destructiveHint: true },
    },
    async (): Promise<Resposta> =>
      tx(async (c) => {
        const quem = { autorId: usuarioId, podeDesfazerDosOutros: pode(papel, "desfazer_dos_outros") };
        const r = await desfazerUltimo(c, neg.id, "mcp", quem);
        if (!r.ok) return naoAnotado(r.mensagem);
        return responderTexto(confirmacaoEstorno(r.cliente, r.estornado, r.saldo));
      }),
  );
}
