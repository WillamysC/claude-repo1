import { z } from "zod";
import { listarProdutos, removerProduto, resolverProduto, salvarProduto } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import { type Contexto, nada, ok, Reais, reais } from "./comum.js";

/** Catálogo de produtos. */
export function registrarCatalogo({ s, banco, neg }: Contexto): void {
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
}
