import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Banco } from "../../db/banco.js";
import { editarProduto, removerProduto, salvarProduto, type DadosProduto } from "../../dominio/catalogo.js";
import { exigir, type ComNegocio, type RotaComNegocio } from "../comum.js";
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
 * POST produtos (cadastrar ou atualizar pelo nome), PATCH produtos/<id> (editar, inclusive o nome) e DELETE produtos/<id>.
 * Antes só dava para cadastrar produto pelo chat; o painel vendia só o que já estava no catálogo.
 * Preço e custo são da dona (fase 6c): quem é da equipe recebe 403, como no conector (salvar_produto oculto).
 *
 *   montarProdutos(app, banco, comNegocio);
 */
export function montarProdutos(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.post("/api/painel/:token/produtos", comNegocio(exigir("editar_catalogo", rotaSalvarProduto(banco))));
  app.patch("/api/painel/:token/produtos/:id", comNegocio(exigir("editar_catalogo", rotaEditarProduto(banco))));
  app.delete("/api/painel/:token/produtos/:id", comNegocio(exigir("editar_catalogo", rotaRemoverProduto(banco))));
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

/** O id da URL, ou a resposta 400 explicando o formato. */
function idDoProduto(c: Context): { id: string } | { erro: Response } {
  const id = c.req.param("id") ?? "";
  if (Uuid.safeParse(id).success) return { id };
  return { erro: c.json({ erro: `Produto inválido (recebi "${id}"; esperado um id)` }, 400) };
}

function rotaEditarProduto(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const alvo = idDoProduto(c);
    if ("erro" in alvo) return alvo.erro;
    const b = await lerCorpoJson(c, NovoProduto);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const r = await editarProduto(banco, neg.id, alvo.id, dadosDoProduto(b.valor));
    if (r.tipo === "nao_encontrado") return c.json({ erro: "Produto não encontrado." }, 404);
    if (r.tipo === "nome_repetido") return c.json({ erro: `Já existe produto chamado "${b.valor.nome}".` }, 409);
    return c.json({ mensagem: `✅ Produto atualizado: ${r.produto.nome}`, produtoId: r.produto.id });
  };
}

function rotaRemoverProduto(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const alvo = idDoProduto(c);
    if ("erro" in alvo) return alvo.erro;
    if (!(await removerProduto(banco, neg.id, alvo.id))) return c.json({ erro: "Produto não encontrado." }, 404);
    return c.json({ mensagem: "✅ Produto saiu do catálogo. As vendas antigas continuam no histórico." });
  };
}
