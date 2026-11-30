import type { Context } from "hono";
import { z } from "zod";
import type { Banco } from "../../db/banco.js";
import type { Negocio } from "../../dominio/livro.js";
import type { Recusa } from "../../dominio/operacoes.js";
import { normalizarTelefone } from "../../dominio/relatorios.js";

/** Peças comuns às rotas de escrita do painel: tipos de campo, leitura do corpo, recusa e checagens. */
export type ComNegocio = (fn: (c: Context, neg: Negocio) => Promise<Response>) => (c: Context) => Promise<Response>;

export const Centavos = z.number().int().min(0).max(100_000_000);
export const Uuid = z.string().uuid();
export const Forma = z.enum(["pix", "dinheiro", "cartao"]).optional();
export const Data = z.string().optional();
export const Nome = z.string().trim().min(1).max(80);
export const Telefone = z.string().trim().max(30);
export const Endereco = z.string().trim().max(120);
export const Observacao = z.string().trim().max(300);

/** Recusa dentro da transação: desfaz tudo (ex.: cliente nova criada antes da venda ser recusada). */
export class Recusou extends Error {
  constructor(readonly recusa: Pick<Recusa, "motivo" | "mensagem">) {
    super(recusa.mensagem);
  }
}

export const semRodape = (t: string) => t.replace(/\n_Errou.*$/, "");

export async function corpo<T>(c: Context, esquema: z.ZodType<T>): Promise<{ ok: true; dados: T } | { ok: false; erro: string }> {
  const json = await c.req.json().catch(() => undefined);
  const r = esquema.safeParse(json);
  if (r.success) return { ok: true, dados: r.data };
  const i = r.error.issues[0];
  return { ok: false, erro: i ? `${i.path.join(".") || "pedido"}: ${i.message}` : "Pedido inválido." };
}

export function telefoneOuErro(t: string | undefined | null): { ok: true; fone: string | null } | { ok: false; erro: string } {
  if (t === undefined || t === null || t === "") return { ok: true, fone: null };
  const fone = normalizarTelefone(t);
  return fone ? { ok: true, fone } : { ok: false, erro: `O telefone "${t}" não parece um celular com DDD.` };
}

export async function nomeJaExiste(c: { query: Banco["query"] }, negocioId: string, nome: string, ignorarId?: string): Promise<boolean> {
  const r = await c.query("select 1 from cliente where negocio_id = $1 and not arquivado and normalizar(nome) = normalizar($2) and id <> coalesce($3::uuid, '00000000-0000-0000-0000-000000000000')", [
    negocioId,
    nome,
    ignorarId ?? null,
  ]);
  return (r.rowCount ?? 0) > 0;
}
