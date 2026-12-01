import type { Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco, type Conexao } from "../../db/banco.js";
import { atualizarCliente, clientePorId, criarCliente, nomeJaExiste, type Cliente, type DadosCliente } from "../../dominio/clientes.js";
import type { ComNegocio, RotaComNegocio } from "../comum.js";
import { Centavos, Endereco, lerCorpoJson, Nome, Observacao, Telefone, telefoneOuErro } from "./validacao.js";

const NovoCliente = z.object({
  nome: Nome,
  telefone: Telefone.optional(),
  endereco: Endereco.optional(),
  observacao: Observacao.optional(),
  limiteCentavos: Centavos.optional(),
});
const EdicaoCliente = z.object({
  nome: Nome.optional(),
  telefone: Telefone.nullable().optional(),
  endereco: Endereco.nullable().optional(),
  observacao: Observacao.nullable().optional(),
  limiteCentavos: Centavos.nullable().optional(),
});
type EdicaoCliente = z.infer<typeof EdicaoCliente>;

type DesfechoEdicao = "ok" | "nao_encontrada" | "nome_repetido";

/**
 * Edição do painel → campos do domínio. Telefone já normalizado; null apaga.
 *
 *   dadosDaEdicao({ telefone: null, limiteCentavos: 3000 }, null) // { telefone: null, limiteCentavos: 3000, ... }
 */
export function dadosDaEdicao(e: EdicaoCliente, fone: string | null): DadosCliente {
  return {
    nome: e.nome,
    telefone: e.telefone === undefined ? undefined : fone,
    limiteCentavos: e.limiteCentavos,
    endereco: e.endereco,
    observacao: e.observacao,
  };
}

async function cadastrar(t: Conexao, negocioId: string, n: z.infer<typeof NovoCliente>, fone: string | null): Promise<Cliente | null> {
  if (await nomeJaExiste(t, negocioId, n.nome)) return null;
  return criarCliente(t, negocioId, n.nome, {
    telefone: fone,
    limiteCentavos: n.limiteCentavos,
    endereco: n.endereco,
    observacao: n.observacao,
  });
}

async function editar(t: Conexao, negocioId: string, clienteId: string, dados: DadosCliente): Promise<DesfechoEdicao> {
  const cli = await clientePorId(t, negocioId, clienteId);
  if (!cli) return "nao_encontrada";
  if (dados.nome && (await nomeJaExiste(t, negocioId, dados.nome, cli.id))) return "nome_repetido";
  await atualizarCliente(t, cli.id, dados);
  return "ok";
}

/**
 * POST clientes (cadastrar) e PATCH clientes/<id> (editar).
 *
 *   montarClientes(app, banco, comNegocio);
 */
export function montarClientes(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.post("/api/painel/:token/clientes", comNegocio(rotaCadastro(banco)));
  app.patch("/api/painel/:token/clientes/:id", comNegocio(rotaEdicao(banco)));
}

function rotaCadastro(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const b = await lerCorpoJson(c, NovoCliente);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const f = telefoneOuErro(b.valor.telefone);
    if (!f.ok) return c.json({ erro: f.erro }, 400);
    const cli = await transacao(banco, (t) => cadastrar(t, neg.id, b.valor, f.valor));
    if (!cli) return c.json({ erro: `Já existe cliente chamada "${b.valor.nome}".` }, 409);
    return c.json({ mensagem: `✅ Cliente cadastrada: ${cli.nome}`, clienteId: cli.id }, 201);
  };
}

function rotaEdicao(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const b = await lerCorpoJson(c, EdicaoCliente);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const f = telefoneOuErro(b.valor.telefone);
    if (!f.ok) return c.json({ erro: f.erro }, 400);
    const r = await transacao(banco, (t) => editar(t, neg.id, c.req.param("id") ?? "", dadosDaEdicao(b.valor, f.valor)));
    if (r === "nao_encontrada") return c.json({ erro: "Cliente não encontrada." }, 404);
    if (r === "nome_repetido") return c.json({ erro: `Já existe cliente chamada "${b.valor.nome}".` }, 409);
    return c.json({ mensagem: "✅ Cliente atualizada." });
  };
}
