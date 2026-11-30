import type { Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco } from "../../db/banco.js";
import { listarProdutos } from "../../dominio/catalogo.js";
import { criarCliente, type Cliente, type ItemCompra } from "../../dominio/livro.js";
import { anotarPagamento, anotarVenda, clientePorId, dataDaOperacao, desfazerUltimo } from "../../dominio/operacoes.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento } from "../../dominio/textos.js";
import { Centavos, type ComNegocio, corpo, Data, Forma, Nome, nomeJaExiste, Recusou, semRodape, Telefone, telefoneOuErro, Uuid } from "./validacao.js";

const Venda = z.object({
  clienteId: Uuid.optional(),
  clienteNovo: z.object({ nome: Nome, telefone: Telefone.optional() }).optional(),
  itens: z
    .array(
      z.object({
        produtoId: Uuid.optional(),
        nome: Nome.optional(), // item avulso
        quantidade: z.number().positive().max(10_000),
        precoCentavos: Centavos.optional(), // obrigatório no avulso; no produto, substitui o preço do catálogo
      }),
    )
    .min(1)
    .max(30),
  totalCombinadoCentavos: Centavos.optional(),
  pagoCentavos: Centavos.optional(),
  forma: Forma,
  data: Data,
  confirmarRepeticao: z.boolean().optional(),
});
const Pagamento = z.object({ clienteId: Uuid, valorCentavos: Centavos.optional(), quitar: z.boolean().optional(), forma: Forma, data: Data });

/** POST vendas, pagamentos e desfazer. */
export function montarVendas(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.post(
    "/api/painel/:token/vendas",
    comNegocio(async (c, neg) => {
      const b = await corpo(c, Venda);
      if (!b.ok) return c.json({ erro: b.erro }, 400);
      const v = b.dados;
      if (!v.clienteId === !v.clienteNovo) return c.json({ erro: "Escolha a cliente ou cadastre uma nova." }, 400);
      const d = dataDaOperacao(neg.fuso, v.data);
      if (!d.ok) return c.json({ erro: d.mensagem, motivo: d.motivo }, 422);
      try {
        const r = await transacao(banco, async (t) => {
          let cli: Cliente | null;
          if (v.clienteId) {
            cli = await clientePorId(t, neg.id, v.clienteId);
            if (!cli) throw new Recusou({ motivo: "invalida", mensagem: "Cliente não encontrada." });
          } else {
            const novo = v.clienteNovo!;
            if (await nomeJaExiste(t, neg.id, novo.nome)) throw new Recusou({ motivo: "invalida", mensagem: `Já existe cliente chamada "${novo.nome}". Escolha da lista.` });
            const f = telefoneOuErro(novo.telefone);
            if (!f.ok) throw new Recusou({ motivo: "invalida", mensagem: f.erro });
            cli = await criarCliente(t, neg.id, novo.nome, { telefone: f.fone ?? undefined });
          }
          const produtos = new Map((await listarProdutos(t, neg.id)).map((p) => [p.id, p]));
          const itens: ItemCompra[] = [];
          for (const it of v.itens) {
            if (it.produtoId) {
              const p = produtos.get(it.produtoId);
              if (!p) throw new Recusou({ motivo: "invalida", mensagem: "Um dos produtos não está mais no catálogo. Atualize a página." });
              itens.push({ produtoId: p.id, nome: p.nome, qtd: it.quantidade, precoCentavos: it.precoCentavos ?? p.preco_centavos, custoCentavos: p.custo_centavos });
            } else {
              if (!it.nome || it.precoCentavos === undefined) throw new Recusou({ motivo: "invalida", mensagem: "Item avulso precisa de nome e preço." });
              itens.push({ nome: it.nome, qtd: it.quantidade, precoCentavos: it.precoCentavos, custoCentavos: null });
            }
          }
          const r = await anotarVenda(t, neg.id, {
            cliente: cli, itens, totalCombinadoCentavos: v.totalCombinadoCentavos, pagoCentavos: v.pagoCentavos, forma: v.forma, data: d.data,
            confirmarRepeticao: v.confirmarRepeticao, origem: "painel",
          });
          if (!r.ok) throw new Recusou(r);
          return { cli, r };
        });
        return c.json(
          {
            mensagem: semRodape(confirmacaoCompra(r.cli, r.r.lancamento, r.r.saldo)),
            clienteId: r.cli.id,
            saldo: r.r.saldo,
            passouLimite: r.r.passouLimite,
            clienteNova: Boolean(v.clienteNovo),
          },
          201,
        );
      } catch (e) {
        if (e instanceof Recusou) return c.json({ erro: e.recusa.mensagem, motivo: e.recusa.motivo }, 422);
        throw e;
      }
    }),
  );

  app.post(
    "/api/painel/:token/pagamentos",
    comNegocio(async (c, neg) => {
      const b = await corpo(c, Pagamento);
      if (!b.ok) return c.json({ erro: b.erro }, 400);
      const p = b.dados;
      const d = dataDaOperacao(neg.fuso, p.data);
      if (!d.ok) return c.json({ erro: d.mensagem, motivo: d.motivo }, 422);
      const r = await transacao(banco, async (t) => {
        const cli = await clientePorId(t, neg.id, p.clienteId);
        if (!cli) return null;
        return { cli, r: await anotarPagamento(t, neg.id, { cliente: cli, valorCentavos: p.valorCentavos, quitar: p.quitar, forma: p.forma, data: d.data, origem: "painel" }) };
      });
      if (!r) return c.json({ erro: "Cliente não encontrada." }, 404);
      if (!r.r.ok) return c.json({ erro: r.r.mensagem, motivo: r.r.motivo }, 422);
      return c.json({ mensagem: semRodape(confirmacaoPagamento(r.cli, r.r.valor, r.r.saldo)), clienteId: r.cli.id, saldo: r.r.saldo }, 201);
    }),
  );

  app.post(
    "/api/painel/:token/desfazer",
    comNegocio(async (c, neg) => {
      const r = await transacao(banco, (t) => desfazerUltimo(t, neg.id, "painel"));
      if (!r.ok) return c.json({ erro: r.mensagem, motivo: r.motivo }, 422);
      return c.json({ mensagem: confirmacaoEstorno(r.cliente, r.estornado, r.saldo), clienteId: r.cliente.id, saldo: r.saldo });
    }),
  );
}
