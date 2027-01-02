import type { Context, Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco, type Conexao } from "../../db/banco.js";
import { listarProdutos, type Produto } from "../../dominio/catalogo.js";
import { clientePorId, criarCliente, nomeJaExiste, type Cliente } from "../../dominio/clientes.js";
import type { ItemCompra } from "../../dominio/livro.js";
import { pode } from "../../dominio/permissoes.js";
import { anotarPagamento, anotarVenda, dataDaOperacao, desfazerUltimo, Recusou, type VendaAnotada } from "../../dominio/operacoes.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento, semRodape } from "../../dominio/textos.js";
import type { ComNegocio, RotaComNegocio } from "../comum.js";
import {
  Centavos,
  DataOperacao,
  FormaPagamento,
  lerCorpoJson,
  Nome,
  responderRecusa,
  Telefone,
  telefoneOuErro,
  Uuid,
} from "./validacao.js";

const ItemVenda = z.object({
  produtoId: Uuid.optional(),
  nome: Nome.optional(), // item avulso
  quantidade: z.number().positive().max(10_000),
  precoCentavos: Centavos.optional(), // obrigatório no avulso; no produto, substitui o preço do catálogo
});
type ItemVenda = z.infer<typeof ItemVenda>;

const Venda = z.object({
  clienteId: Uuid.optional(),
  clienteNovo: z.object({ nome: Nome, telefone: Telefone.optional() }).optional(),
  semCliente: z.literal(true).optional(), // venda paga na hora, sem dizer quem levou
  itens: z.array(ItemVenda).min(1).max(30),
  totalCombinadoCentavos: Centavos.optional(),
  pagoCentavos: Centavos.optional(),
  forma: FormaPagamento,
  data: DataOperacao,
  confirmarRepeticao: z.boolean().optional(),
});
type Venda = z.infer<typeof Venda>;

const Pagamento = z.object({
  clienteId: Uuid,
  valorCentavos: Centavos.optional(),
  quitar: z.boolean().optional(),
  forma: FormaPagamento,
  data: DataOperacao,
});
type Pagamento = z.infer<typeof Pagamento>;

const recusar = (mensagem: string): never => {
  throw new Recusou({ motivo: "invalida", mensagem });
};

/**
 * Item da venda a partir do pedido do painel. Lança Recusou se o produto sumiu do catálogo ou o avulso veio sem nome/preço.
 *
 *   itemDaVenda({ produtoId: bolo.id, quantidade: 2 }, catalogo) // { nome: "Bolo de pote", qtd: 2, precoCentavos: 800, ... }
 */
export function itemDaVenda(it: ItemVenda, catalogo: Map<string, Produto>): ItemCompra {
  if (!it.produtoId) {
    if (!it.nome || it.precoCentavos === undefined) return recusar("Item avulso precisa de nome e preço.");
    return { nome: it.nome, qtd: it.quantidade, precoCentavos: it.precoCentavos, custoCentavos: null };
  }
  const p = catalogo.get(it.produtoId) ?? recusar("Um dos produtos não está mais no catálogo. Atualize a página.");
  return {
    produtoId: p.id,
    nome: p.nome,
    qtd: it.quantidade,
    precoCentavos: it.precoCentavos ?? p.preco_centavos,
    custoCentavos: p.custo_centavos,
  };
}

/** A cliente escolhida, a nova (cadastrada aqui, dentro da transação da venda) ou null na venda sem cliente. */
async function clienteDaVenda(t: Conexao, negocioId: string, v: Venda): Promise<Cliente | null> {
  if (v.semCliente) return null;
  if (v.clienteId) return (await clientePorId(t, negocioId, v.clienteId)) ?? recusar("Cliente não encontrada.");
  const novo = v.clienteNovo!;
  if (await nomeJaExiste(t, negocioId, novo.nome)) return recusar(`Já existe cliente chamada "${novo.nome}". Escolha da lista.`);
  const f = telefoneOuErro(novo.telefone);
  if (!f.ok) return recusar(f.erro);
  return criarCliente(t, negocioId, novo.nome, { telefone: f.valor });
}

async function venderNaTransacao(
  t: Conexao,
  negocioId: string,
  v: Venda,
  data: string,
  autorId: string,
): Promise<{ cli: Cliente | null; r: VendaAnotada }> {
  const cli = await clienteDaVenda(t, negocioId, v);
  const catalogo = new Map((await listarProdutos(t, negocioId)).map((p) => [p.id, p]));
  const itens = v.itens.map((it) => itemDaVenda(it, catalogo));
  const r = await anotarVenda(t, negocioId, {
    cliente: cli,
    itens,
    totalCombinadoCentavos: v.totalCombinadoCentavos,
    pagoCentavos: v.pagoCentavos,
    forma: v.forma,
    data,
    confirmarRepeticao: v.confirmarRepeticao,
    origem: "painel",
    autorId,
  });
  if (!r.ok) throw new Recusou(r);
  return { cli, r };
}

/**
 * POST vendas, pagamentos e desfazer.
 *
 *   montarVendas(app, banco, comNegocio);
 */
export function montarVendas(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.post("/api/painel/:token/vendas", comNegocio(rotaVenda(banco)));
  app.post("/api/painel/:token/pagamentos", comNegocio(rotaPagamento(banco)));
  app.post(
    "/api/painel/:token/desfazer",
    comNegocio(async (c, neg, sessao) => {
      const quem = { autorId: sessao.usuarioId, podeDesfazerDosOutros: pode(sessao.papel, "desfazer_dos_outros") };
      const r = await transacao(banco, (t) => desfazerUltimo(t, neg.id, "painel", quem));
      if (!r.ok) return responderRecusa(c, r);
      return c.json({ mensagem: confirmacaoEstorno(r.cliente, r.estornado, r.saldo), clienteId: r.cliente?.id ?? null, saldo: r.saldo });
    }),
  );
}

function rotaVenda(banco: Banco): RotaComNegocio {
  return async (c, neg, sessao) => {
    const b = await lerCorpoJson(c, Venda);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const v = b.valor;
    if ([v.clienteId, v.clienteNovo, v.semCliente].filter(Boolean).length !== 1)
      return c.json({ erro: "Escolha a cliente, cadastre uma nova ou marque a venda sem cliente." }, 400);
    const d = dataDaOperacao(neg.fuso, v.data);
    if (!d.ok) return responderRecusa(c, d);
    try {
      const { cli, r } = await transacao(banco, (t) => venderNaTransacao(t, neg.id, v, d.data, sessao.usuarioId));
      const mensagem = semRodape(confirmacaoCompra(cli, r.lancamento, r.saldo));
      return c.json(
        { mensagem, clienteId: cli?.id ?? null, saldo: r.saldo, passouLimite: r.passouLimite, clienteNova: Boolean(v.clienteNovo) },
        201,
      );
    } catch (e) {
      if (e instanceof Recusou) return responderRecusa(c, e.recusa);
      throw e;
    }
  };
}

async function pagarNaTransacao(t: Conexao, c: Context, negocioId: string, p: Pagamento, data: string, autorId: string): Promise<Response> {
  const cli = await clientePorId(t, negocioId, p.clienteId);
  if (!cli) return c.json({ erro: "Cliente não encontrada." }, 404);
  const r = await anotarPagamento(t, negocioId, {
    cliente: cli,
    valorCentavos: p.valorCentavos,
    quitar: p.quitar,
    forma: p.forma,
    data,
    origem: "painel",
    autorId,
  });
  if (!r.ok) return responderRecusa(c, r);
  return c.json({ mensagem: semRodape(confirmacaoPagamento(cli, r.valor, r.saldo)), clienteId: cli.id, saldo: r.saldo }, 201);
}

function rotaPagamento(banco: Banco): RotaComNegocio {
  return async (c, neg, sessao) => {
    const b = await lerCorpoJson(c, Pagamento);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const d = dataDaOperacao(neg.fuso, b.valor.data);
    if (!d.ok) return responderRecusa(c, d);
    return transacao(banco, (t) => pagarNaTransacao(t, c, neg.id, b.valor, d.data, sessao.usuarioId));
  };
}
