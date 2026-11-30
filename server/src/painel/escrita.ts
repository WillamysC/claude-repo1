import type { Context, Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco } from "../db/banco.js";
import { listarProdutos } from "../dominio/catalogo.js";
import { criarCliente, type Cliente, type ItemCompra, type Negocio } from "../dominio/livro.js";
import { anotarPagamento, anotarVenda, clientePorId, dataDaOperacao, desfazerUltimo, type Recusa } from "../dominio/operacoes.js";
import { normalizarTelefone } from "../dominio/relatorios.js";
import { confirmacaoCompra, confirmacaoEstorno, confirmacaoPagamento } from "../dominio/textos.js";

/**
 * Painel: rotas que gravam. Mesmas regras do conector (src/dominio/operacoes.ts), mas o painel já manda ids,
 * então não há adivinhação de nomes. Tudo em centavos. Respostas:
 *   201/200 { mensagem, ... }   gravou
 *   422 { erro, motivo }        recusado pela regra (ex.: venda repetida → motivo "repetida", reenviar com confirmarRepeticao)
 *   400 { erro }                pedido mal formado
 *
 *   POST  /api/painel/<token>/vendas
 *   POST  /api/painel/<token>/pagamentos
 *   POST  /api/painel/<token>/desfazer
 *   POST  /api/painel/<token>/clientes
 *   PATCH /api/painel/<token>/clientes/<id>
 */
type ComNegocio = (fn: (c: Context, neg: Negocio) => Promise<Response>) => (c: Context) => Promise<Response>;

const Centavos = z.number().int().min(0).max(100_000_000);
const Uuid = z.string().uuid();
const Forma = z.enum(["pix", "dinheiro", "cartao"]).optional();
const Data = z.string().optional();
const Nome = z.string().trim().min(1).max(80);
const Telefone = z.string().trim().max(30);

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
const NovoCliente = z.object({ nome: Nome, telefone: Telefone.optional(), limiteCentavos: Centavos.optional() });
const EdicaoCliente = z.object({ nome: Nome.optional(), telefone: Telefone.nullable().optional(), limiteCentavos: Centavos.nullable().optional() });

/** Recusa dentro da transação: desfaz tudo (ex.: cliente nova criada antes da venda ser recusada). */
class Recusou extends Error {
  constructor(readonly recusa: Pick<Recusa, "motivo" | "mensagem">) {
    super(recusa.mensagem);
  }
}

const semRodape = (t: string) => t.replace(/\n_Errou.*$/, "");

async function corpo<T>(c: Context, esquema: z.ZodType<T>): Promise<{ ok: true; dados: T } | { ok: false; erro: string }> {
  const json = await c.req.json().catch(() => undefined);
  const r = esquema.safeParse(json);
  if (r.success) return { ok: true, dados: r.data };
  const i = r.error.issues[0];
  return { ok: false, erro: i ? `${i.path.join(".") || "pedido"}: ${i.message}` : "Pedido inválido." };
}

function telefoneOuErro(t: string | undefined | null): { ok: true; fone: string | null } | { ok: false; erro: string } {
  if (t === undefined || t === null || t === "") return { ok: true, fone: null };
  const fone = normalizarTelefone(t);
  return fone ? { ok: true, fone } : { ok: false, erro: `O telefone "${t}" não parece um celular com DDD.` };
}

async function nomeJaExiste(c: { query: Banco["query"] }, negocioId: string, nome: string, ignorarId?: string): Promise<boolean> {
  const r = await c.query("select 1 from cliente where negocio_id = $1 and not arquivado and normalizar(nome) = normalizar($2) and id <> coalesce($3::uuid, '00000000-0000-0000-0000-000000000000')", [
    negocioId,
    nome,
    ignorarId ?? null,
  ]);
  return (r.rowCount ?? 0) > 0;
}

export function montarEscrita(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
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

  app.post(
    "/api/painel/:token/clientes",
    comNegocio(async (c, neg) => {
      const b = await corpo(c, NovoCliente);
      if (!b.ok) return c.json({ erro: b.erro }, 400);
      const n = b.dados;
      const f = telefoneOuErro(n.telefone);
      if (!f.ok) return c.json({ erro: f.erro }, 400);
      const cli = await transacao(banco, async (t) => {
        if (await nomeJaExiste(t, neg.id, n.nome)) return null;
        const cli = await criarCliente(t, neg.id, n.nome, { telefone: f.fone ?? undefined });
        if (n.limiteCentavos) await t.query("update cliente set limite_centavos = $2 where id = $1", [cli.id, n.limiteCentavos]);
        return cli;
      });
      if (!cli) return c.json({ erro: `Já existe cliente chamada "${n.nome}".` }, 409);
      return c.json({ mensagem: `✅ Cliente cadastrada: ${cli.nome}`, clienteId: cli.id }, 201);
    }),
  );

  app.patch(
    "/api/painel/:token/clientes/:id",
    comNegocio(async (c, neg) => {
      const b = await corpo(c, EdicaoCliente);
      if (!b.ok) return c.json({ erro: b.erro }, 400);
      const e = b.dados;
      const f = telefoneOuErro(e.telefone);
      if (!f.ok) return c.json({ erro: f.erro }, 400);
      const r = await transacao(banco, async (t) => {
        const cli = await clientePorId(t, neg.id, c.req.param("id") ?? "");
        if (!cli) return "nao_encontrada" as const;
        if (e.nome && (await nomeJaExiste(t, neg.id, e.nome, cli.id))) return "nome_repetido" as const;
        await t.query(
          `update cliente set nome = coalesce($2, nome),
                  telefone = case when $3::boolean then $4 else telefone end,
                  limite_centavos = case when $5::boolean then $6 else limite_centavos end
            where id = $1`,
          [cli.id, e.nome ?? null, e.telefone !== undefined, f.fone, e.limiteCentavos !== undefined, e.limiteCentavos || null],
        );
        return "ok" as const;
      });
      if (r === "nao_encontrada") return c.json({ erro: "Cliente não encontrada." }, 404);
      if (r === "nome_repetido") return c.json({ erro: `Já existe cliente chamada "${e.nome}".` }, 409);
      return c.json({ mensagem: "✅ Cliente atualizada." });
    }),
  );
}
