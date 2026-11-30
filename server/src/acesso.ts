import { createHash, randomBytes } from "node:crypto";
import type { Conexao } from "./db/banco.js";
import type { Negocio } from "./dominio/livro.js";

/**
 * Acesso por link secreto: https://SERVIDOR/mcp/<token>.
 * É o jeito mais simples de conectar no Claude e no ChatGPT sem login, bom para o piloto.
 * Quem tem o link mexe no caderno, então ele é tratado como senha. Guardamos só o hash.
 */
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function criarNegocio(c: Conexao, nome: string): Promise<Negocio> {
  return (await c.query<Negocio>("insert into negocio (nome) values ($1) returning *", [nome.trim()])).rows[0]!;
}

export async function criarAcesso(c: Conexao, negocioId: string, descricao?: string): Promise<string> {
  const token = randomBytes(24).toString("base64url"); // 192 bits
  await c.query("insert into acesso (negocio_id, token_hash, descricao) values ($1, $2, $3)", [negocioId, hash(token), descricao ?? null]);
  return token;
}

export async function revogarAcessos(c: Conexao, negocioId: string): Promise<number> {
  const r = await c.query("update acesso set revogado_em = now() where negocio_id = $1 and revogado_em is null", [negocioId]);
  return r.rowCount ?? 0;
}

export async function negocioPorToken(c: Conexao, token: string): Promise<Negocio | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const r = await c.query<Negocio & { acesso_id: string }>(
    `select n.*, a.id as acesso_id from acesso a join negocio n on n.id = a.negocio_id
      where a.token_hash = $1 and a.revogado_em is null`,
    [hash(token)],
  );
  const row = r.rows[0];
  if (!row) return null;
  await c.query("update acesso set ultimo_uso_em = now() where id = $1 and (ultimo_uso_em is null or ultimo_uso_em < now() - interval '5 minutes')", [row.acesso_id]);
  const { acesso_id: _, ...negocio } = row;
  return negocio;
}
