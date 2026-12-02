import type { Hono } from "hono";
import { z } from "zod";
import type { Banco } from "../../db/banco.js";
import { removerProduto, salvarProduto, type DadosProduto } from "../../dominio/catalogo.js";
import type { ComNegocio, RotaComNegocio } from "../comum.js";
import { Centavos, lerCorpoJson, Nome, Uuid } from "./validacao.js";

const NovoProduto = z.object({
  nome: Nome,
  precoCentavos: Centavos,
  custoCentavos: Centavos.nullable().optional(), // null apaga o custo; ausente não mexe
});
type NovoProduto = z.infer<typeof NovoProduto>;

/**
 * Pedido do painel → dados do domínio. Mesmo nome (sem acento/maiúscula) atualiza o produto que já existe.
 *
 *   dadosDoProduto({ nome: "Bolo de pote", precoCentavos: 800 }) // { nome: "Bolo de pote", precoCentavos: 800, custoCentavos: undefined }
 */
export function dadosDoProduto(p: NovoProduto): DadosProduto {
  return { nome: p.nome, precoCentavos: p.precoCentavos, custoCentavos: p.custoCentavos };
}

/**
 * POST produtos (cadastrar ou atualizar pelo nome) e DELETE produtos/<id> (tirar do catálogo).
 * Antes só dava para cadastrar produto pelo chat; o painel vendia só o que já estava no catálogo.
 *
 *   montarProdutos(app, banco, comNegocio);
 */
export function montarProdutos(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.post("/api/painel/:token/produtos", comNegocio(rotaSalvarProduto(banco)));
  app.delete("/api/painel/:token/produtos/:id", comNegocio(rotaRemoverProduto(banco)));
}

function rotaSalvarProduto(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const b = await lerCorpoJson(c, NovoProduto);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const { produto, criado } = await salvarProduto(banco, neg.id, dadosDoProduto(b.valor));
    const mensagem = `✅ ${criado ? "Produto cadastrado" : "Produto atualizado"}: ${produto.nome}`;
    return c.json({ mensagem, produtoId: produto.id, criado }, criado ? 201 : 200);
  };
}

function rotaRemoverProduto(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const id = c.req.param("id") ?? "";
    if (!Uuid.safeParse(id).success) return c.json({ erro: `Produto inválido (recebi "${id}"; esperado um id)` }, 400);
    if (!(await removerProduto(banco, neg.id, id))) return c.json({ erro: "Produto não encontrado." }, 404);
    return c.json({ mensagem: "✅ Produto saiu do catálogo. As vendas antigas continuam no histórico." });
  };
}
