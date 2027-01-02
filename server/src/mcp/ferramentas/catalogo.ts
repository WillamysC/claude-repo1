import { z } from "zod";
import type { Banco } from "../../db/banco.js";
import { listarProdutos, margemPct, removerProduto, resolverProduto, salvarProduto, type Produto } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import type { Negocio } from "../../dominio/negocio.js";
import { vocabularioDo, type Ramo } from "../../dominio/ramo.js";
import { centavosOpcionais, type Contexto, naoAnotado, Reais, type Resposta, responderTexto } from "./comum.js";

/**
 * " · custo R$ 0,85", ou vazio sem custo.
 *
 *   textoCusto(dudu) // " · custo R$ 0,85"
 */
export function textoCusto(p: Produto): string {
  return p.custo_centavos == null ? "" : ` · custo ${brl(p.custo_centavos)}`;
}

/**
 * "custo R$ 0,85 · margem R$ 1,65 por unidade (66%)", ou vazio sem custo.
 *
 *   textoCustoEMargem(dudu) // " · custo R$ 0,85 · margem R$ 1,65 por unidade (66%)"
 */
export function textoCustoEMargem(p: Produto, ramo: Ramo = "produtos"): string {
  if (p.custo_centavos == null || p.preco_centavos <= 0) return textoCusto(p);
  return `${textoCusto(p)} · margem ${brl(p.preco_centavos - p.custo_centavos)} ${vocabularioDo(ramo).porItem} (${margemPct(p)}%)`;
}

/**
 * Linha do catálogo para o chat.
 *
 *   linhaCatalogo(dudu) // "- Dudu: R$ 2,50 · custo R$ 0,85 · margem 66%"
 */
export function linhaCatalogo(p: Produto): string {
  const custo = p.custo_centavos == null ? " · custo não informado" : ` · custo ${brl(p.custo_centavos)} · margem ${margemPct(p)}%`;
  return `- ${p.nome}: ${brl(p.preco_centavos)}${custo}`;
}

/** Catálogo de produtos. */
export function registrarCatalogo(ctx: Contexto): void {
  registrarSalvarProduto(ctx);
  registrarRemoverProduto(ctx);
  registrarListarProdutos(ctx);
}

const EntradaSalvarProduto = {
  nome: z.string().min(1).max(80),
  preco: Reais.optional().describe("Preço de venda por unidade, em reais"),
  custo: Reais.optional().describe("Quanto custa fazer/comprar uma unidade: ingredientes, embalagem, gás, taxa da maquininha"),
  apelidos: z.array(z.string().min(1).max(40)).max(10).optional(),
};

async function salvarPeloChat(banco: Banco, neg: Negocio, a: z.infer<z.ZodObject<typeof EntradaSalvarProduto>>): Promise<Resposta> {
  const dados = {
    nome: a.nome,
    precoCentavos: centavosOpcionais(a.preco),
    custoCentavos: centavosOpcionais(a.custo),
    apelidos: a.apelidos,
  };
  const { produto: p, criado } = await salvarProduto(banco, neg.id, dados);
  return responderTexto(
    `✅ ${criado ? "Produto cadastrado" : "Produto atualizado"}: ${p.nome} · ${brl(p.preco_centavos)}${textoCustoEMargem(p, neg.ramo)}`,
  );
}

function registrarSalvarProduto({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "salvar_produto",
    {
      title: "Cadastrar ou alterar produto",
      description:
        "Cadastra um produto com preço (e custo por unidade, opcional) ou altera um existente pelo nome. O custo permite calcular margem e lucro.",
      inputSchema: EntradaSalvarProduto,
      annotations: { idempotentHint: true },
    },
    async (a): Promise<Resposta> => {
      try {
        return await salvarPeloChat(banco, neg, a);
      } catch (e) {
        return naoAnotado(e instanceof Error ? e.message : String(e));
      }
    },
  );
}

function registrarRemoverProduto({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "remover_produto",
    {
      title: "Remover produto",
      description: "Tira um produto do catálogo. As vendas antigas continuam no histórico.",
      inputSchema: { produto: z.string().min(1).max(80) },
      annotations: { destructiveHint: true },
    },
    async ({ produto }): Promise<Resposta> => {
      const r = await resolverProduto(banco, neg.id, produto);
      if (r.tipo === "ambiguo") return naoAnotado(`Qual destes? ${r.opcoes.map((o) => o.nome).join(", ")}`);
      if (r.tipo === "nenhum") return naoAnotado(`Produto "${produto}" não encontrado.`);
      await removerProduto(banco, neg.id, r.item.id);
      return responderTexto(`✅ ${r.item.nome} saiu do catálogo.`);
    },
  );
}

function registrarListarProdutos({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "listar_produtos",
    {
      title: "Catálogo",
      description: "Lista os produtos com preço, custo e margem.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (): Promise<Resposta> => {
      const ps = await listarProdutos(banco, neg.id);
      if (!ps.length) return responderTexto("Catálogo vazio. Cadastre com salvar_produto (nome e preço).");
      return responderTexto(ps.map(linhaCatalogo).join("\n"));
    },
  );
}
