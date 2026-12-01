import { z } from "zod";
import { normalizar, salvarProduto } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import { criarCliente } from "../../dominio/livro.js";
import { normalizarTelefone } from "../../dominio/relatorios.js";
import { type Contexto, ok, Reais, reais } from "./comum.js";

/**
 * Cadastro em lote, para a primeira semana: passar o caderno de papel de uma vez.
 * No ChatGPT cada gravação pede confirmação; com o lote, é uma confirmação só.
 */
export function registrarLote({ s, neg, tx }: Contexto): void {
  s.registerTool(
    "cadastrar_clientes_em_lote",
    {
      title: "Cadastrar várias clientes",
      description:
        "Cadastra uma lista de clientes de uma vez (até 100), por exemplo ao passar o caderno de papel para o Caderninho. " +
        "Nomes que já existem são pulados. Telefone inválido não impede o cadastro: a cliente entra sem telefone e isso é avisado. Não anota vendas.",
      inputSchema: {
        clientes: z
          .array(
            z.object({
              nome: z.string().trim().min(1).max(80),
              telefone: z.string().max(30).optional(),
              endereco: z.string().trim().max(120).optional(),
              observacao: z.string().trim().max(300).optional(),
            }),
          )
          .min(1)
          .max(100),
      },
    },
    async ({ clientes }) =>
      tx(async (c) => {
        const existentes = new Set(
          (await c.query<{ nome: string }>("select nome from cliente where negocio_id = $1 and not arquivado", [neg.id])).rows.map((r) => normalizar(r.nome)),
        );
        const criados: string[] = [], pulados: string[] = [], semTelefone: string[] = [];
        for (const x of clientes) {
          const chave = normalizar(x.nome);
          if (existentes.has(chave)) {
            pulados.push(x.nome);
            continue;
          }
          const fone = x.telefone ? normalizarTelefone(x.telefone) : null;
          if (x.telefone && !fone) semTelefone.push(`${x.nome} ("${x.telefone}")`);
          const cli = await criarCliente(c, neg.id, x.nome, { telefone: fone ?? undefined });
          if (x.endereco || x.observacao)
            await c.query("update cliente set endereco = nullif($2, ''), observacao = nullif($3, '') where id = $1", [cli.id, x.endereco ?? null, x.observacao ?? null]);
          existentes.add(chave);
          criados.push(cli.nome);
        }
        return ok(
          [
            `✅ ${criados.length} cliente(s) cadastrada(s)${criados.length ? `: ${criados.join(", ")}` : ""}.`,
            pulados.length ? `Já estavam no caderno (puladas): ${pulados.join(", ")}.` : "",
            semTelefone.length ? `Telefone não reconhecido, cadastradas sem telefone: ${semTelefone.join(", ")}.` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }),
  );

  s.registerTool(
    "salvar_produtos_em_lote",
    {
      title: "Cadastrar vários produtos",
      description:
        "Cadastra ou atualiza vários produtos de uma vez (até 50), com preço e, se souber, o custo por unidade. " +
        "Produto com o mesmo nome de um que já existe é atualizado.",
      inputSchema: {
        produtos: z
          .array(z.object({ nome: z.string().trim().min(1).max(80), preco: Reais, custo: Reais.optional() }))
          .min(1)
          .max(50),
      },
      annotations: { idempotentHint: true },
    },
    async ({ produtos }) => {
      const linhas = await tx(async (c) => {
        const out: string[] = [];
        for (const p of produtos) {
          const r = await salvarProduto(c, neg.id, { nome: p.nome, precoCentavos: reais(p.preco), custoCentavos: p.custo === undefined ? undefined : reais(p.custo) });
          const pr = r.produto;
          out.push(`${r.criado ? "novo" : "atualizado"}: ${pr.nome} · ${brl(pr.preco_centavos)}${pr.custo_centavos != null ? ` · custo ${brl(pr.custo_centavos)}` : ""}`);
        }
        return out;
      });
      return ok(`✅ ${linhas.length} produto(s):\n${linhas.map((l) => `- ${l}`).join("\n")}`);
    },
  );
}
