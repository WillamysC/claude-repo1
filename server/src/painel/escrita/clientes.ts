import type { Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco } from "../../db/banco.js";
import { criarCliente } from "../../dominio/livro.js";
import { clientePorId } from "../../dominio/operacoes.js";
import { Centavos, type ComNegocio, corpo, Endereco, Nome, nomeJaExiste, Observacao, Telefone, telefoneOuErro } from "./validacao.js";

const NovoCliente = z.object({ nome: Nome, telefone: Telefone.optional(), endereco: Endereco.optional(), observacao: Observacao.optional(), limiteCentavos: Centavos.optional() });
const EdicaoCliente = z.object({
  nome: Nome.optional(),
  telefone: Telefone.nullable().optional(),
  endereco: Endereco.nullable().optional(),
  observacao: Observacao.nullable().optional(),
  limiteCentavos: Centavos.nullable().optional(),
});

/** POST clientes (cadastrar) e PATCH clientes/<id> (editar). */
export function montarClientes(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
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
        await t.query("update cliente set limite_centavos = $2, endereco = nullif($3, ''), observacao = nullif($4, '') where id = $1", [
          cli.id,
          n.limiteCentavos || null,
          n.endereco ?? null,
          n.observacao ?? null,
        ]);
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
                  limite_centavos = case when $5::boolean then $6 else limite_centavos end,
                  endereco = case when $7::boolean then nullif($8, '') else endereco end,
                  observacao = case when $9::boolean then nullif($10, '') else observacao end
            where id = $1`,
          [
            cli.id, e.nome ?? null, e.telefone !== undefined, f.fone, e.limiteCentavos !== undefined, e.limiteCentavos || null,
            e.endereco !== undefined, e.endereco ?? null, e.observacao !== undefined, e.observacao ?? null,
          ],
        );
        return "ok" as const;
      });
      if (r === "nao_encontrada") return c.json({ erro: "Cliente não encontrada." }, 404);
      if (r === "nome_repetido") return c.json({ erro: `Já existe cliente chamada "${e.nome}".` }, 409);
      return c.json({ mensagem: "✅ Cliente atualizada." });
    }),
  );
}
