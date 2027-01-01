import type { Context } from "hono";
import { z } from "zod";
import { normalizarTelefone } from "../../dominio/clientes.js";
import { FORMAS_PAGAMENTO } from "../../dominio/livro.js";
import type { Recusa } from "../../dominio/operacoes.js";

/** Peças comuns às rotas de escrita do painel: tipos de campo, leitura do corpo e respostas de erro. */

export const Centavos = z.number().int().min(0).max(100_000_000);
export const Uuid = z.string().uuid();
export const FormaPagamento = z.enum(FORMAS_PAGAMENTO).optional();
export const DataOperacao = z.string().optional();
export const Nome = z.string().trim().min(1).max(80);
export const Telefone = z.string().trim().max(30);
export const Endereco = z.string().trim().max(120);
export const Observacao = z.string().trim().max(300);

export const Email = z.string().trim().max(254).email("e-mail inválido (esperado: nome@exemplo.com)");
/** Código do login como a pessoa digita ou cola ("123 456"). */
export const CodigoDigitado = z
  .string()
  .transform((s) => s.replace(/\D/g, ""))
  .pipe(z.string().length(6, "o código tem 6 números"));

export type Lido<T> = { ok: true; valor: T } | { ok: false; erro: string };

/**
 * Lê o corpo JSON e valida com o esquema. O erro cita o campo e o motivo ("itens.0.quantidade: ...").
 *
 *   const b = await lerCorpoJson(c, NovoCliente); if (!b.ok) return c.json({ erro: b.erro }, 400);
 */
export async function lerCorpoJson<T>(c: Context, esquema: z.ZodType<T>): Promise<Lido<T>> {
  const json: unknown = await c.req.json().catch(() => undefined);
  const r = esquema.safeParse(json);
  if (r.success) return { ok: true, valor: r.data };
  const i = r.error.issues[0];
  return { ok: false, erro: i ? `${i.path.join(".") || "pedido"}: ${i.message}` : "Pedido inválido." };
}

/**
 * Telefone opcional normalizado; vazio/ausente vira null.
 *
 *   telefoneOuErro("(81) 99999-1234") // { ok: true, valor: "5581999991234" }
 */
export function telefoneOuErro(t: string | undefined | null): Lido<string | null> {
  if (t === undefined || t === null || t === "") return { ok: true, valor: null };
  const fone = normalizarTelefone(t);
  return fone ? { ok: true, valor: fone } : { ok: false, erro: `O telefone "${t}" não parece um celular com DDD.` };
}

/**
 * Resposta 422 de uma recusa das regras de negócio.
 *
 *   if (!r.ok) return responderRecusa(c, r);
 */
export function responderRecusa(c: Context, r: Pick<Recusa, "motivo" | "mensagem">): Response {
  return c.json({ erro: r.mensagem, motivo: r.motivo }, 422);
}
