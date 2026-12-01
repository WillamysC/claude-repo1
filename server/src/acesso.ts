import { createHash, randomBytes } from "node:crypto";
import type { Conexao } from "./db/banco.js";
import type { Negocio } from "./dominio/negocio.js";

/**
 * Acesso por link secreto. Dois tipos:
 *  - "mcp":    https://SERVIDOR/mcp/<token>     conector do chat de IA; lê e grava; sem validade.
 *  - "painel": https://SERVIDOR/painel/<token>  painel visual; vê e anota (vendas, pagamentos, clientes); vence (padrão 30 dias).
 * Quem tem o link acessa o caderno, então ele é tratado como senha. Guardamos só o hash.
 */
export type Escopo = "mcp" | "painel";

export interface OpcoesAcesso {
  descricao?: string;
  escopo?: Escopo;
  validadeDias?: number;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;

const hashDoToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/**
 * Gera um link novo e devolve o token (só aparece agora; o banco guarda o hash).
 *
 *   const token = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30 });
 */
export async function criarAcesso(c: Conexao, negocioId: string, opts: OpcoesAcesso = {}): Promise<string> {
  const token = randomBytes(24).toString("base64url"); // 192 bits
  await c.query(
    `insert into acesso (negocio_id, token_hash, descricao, escopo, expira_em)
     values ($1, $2, $3, $4, case when $5::int is null then null else now() + make_interval(days => $5::int) end)`,
    [negocioId, hashDoToken(token), opts.descricao ?? null, opts.escopo ?? "mcp", opts.validadeDias ?? null],
  );
  return token;
}

/**
 * Revoga os links do negócio (só de um escopo, se informado). Devolve quantos foram revogados.
 *
 *   await revogarAcessos(banco, neg.id, "mcp");
 */
export async function revogarAcessos(c: Conexao, negocioId: string, escopo?: Escopo): Promise<number> {
  const r = await c.query(
    "update acesso set revogado_em = now() where negocio_id = $1 and revogado_em is null and ($2::text is null or escopo = $2)",
    [negocioId, escopo ?? null],
  );
  return r.rowCount ?? 0;
}

/**
 * Negócio dono do token, se o token for desse tipo, não estiver revogado nem vencido.
 *
 *   const neg = await negocioPorToken(banco, c.req.param("token"), "painel");
 */
export async function negocioPorToken(c: Conexao, token: string, escopo: Escopo = "mcp"): Promise<Negocio | null> {
  if (!TOKEN_RE.test(token)) return null;
  const r = await c.query<Negocio & { acesso_id: string }>(
    `select n.*, a.id as acesso_id from acesso a join negocio n on n.id = a.negocio_id
      where a.token_hash = $1 and a.escopo = $2 and a.revogado_em is null and (a.expira_em is null or a.expira_em > now())`,
    [hashDoToken(token), escopo],
  );
  const row = r.rows[0];
  if (!row) return null;
  await marcarUso(c, row.acesso_id);
  const { acesso_id: _, ...negocio } = row;
  return negocio;
}

/** Grava o último uso no máximo a cada 5 minutos, para não escrever no banco a cada chamada. */
async function marcarUso(c: Conexao, acessoId: string): Promise<void> {
  await c.query(
    "update acesso set ultimo_uso_em = now() where id = $1 and (ultimo_uso_em is null or ultimo_uso_em < now() - interval '5 minutes')",
    [acessoId],
  );
}
