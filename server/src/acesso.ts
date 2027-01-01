import { createHash, randomBytes } from "node:crypto";
import type { Conexao } from "./db/banco.js";
import { donoPrincipal, type Papel } from "./dominio/equipe.js";
import type { Negocio } from "./dominio/negocio.js";

/**
 * Acesso por link secreto. Dois tipos:
 *  - "mcp":    https://SERVIDOR/mcp/<token>     conector do chat de IA; lê e grava; sem validade.
 *  - "painel": https://SERVIDOR/painel/<token>  painel visual; vê e anota (vendas, pagamentos, clientes); vence (padrão 30 dias).
 * Quem tem o link acessa o caderno, então ele é tratado como senha. Guardamos só o hash.
 * Na mesma tabela ficam os tokens do OAuth (src/oauth/concessao.ts): "oauth" (uso, curto) e "renovacao".
 * Desde a fase 6 todo link é de uma pessoa da equipe: ele vale enquanto ela estiver na equipe e o negócio, ativo.
 */
export type Escopo = "mcp" | "painel" | "oauth" | "renovacao";

/** Link do console do admin (https://SERVIDOR/admin/<token>): de uma pessoa com usuario.eh_admin, sem negócio. Vence. */
export const VALIDADE_ADMIN_DIAS = 30;

export interface OpcoesAcesso {
  descricao?: string;
  escopo?: Escopo;
  validadeDias?: number;
  /** Dona do link. Sem ela, o link é da dona principal do negócio (linha de comando, testes). */
  usuarioId?: string;
}

/** Quem está do outro lado do link: o negócio, a pessoa e o papel dela nesse negócio. */
export interface Sessao {
  negocio: Negocio;
  usuarioId: string;
  papel: Papel;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;

/**
 * Segredo novo para link, cookie ou token: 192 bits, seguro em URL.
 *
 *   const token = gerarToken(); // "k3J…", 32 caracteres
 */
export const gerarToken = (): string => randomBytes(24).toString("base64url");

/**
 * O que vai para o banco no lugar do segredo.
 *
 *   hashDoToken(token) // sha256 em hexadecimal
 */
export const hashDoToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/**
 * Gera um link novo e devolve o token (só aparece agora; o banco guarda o hash).
 *
 *   const token = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30, usuarioId: sessao.usuarioId });
 */
export async function criarAcesso(c: Conexao, negocioId: string, opts: OpcoesAcesso = {}): Promise<string> {
  const usuarioId = opts.usuarioId ?? (await donoPrincipal(c, negocioId))?.id;
  if (!usuarioId) throw new Error(`Negócio ${negocioId} sem dona ativa: o link precisa pertencer a alguém da equipe`);
  const token = gerarToken();
  await c.query(
    `insert into acesso (negocio_id, usuario_id, token_hash, descricao, escopo, expira_em)
     values ($1, $2, $3, $4, $5, case when $6::int is null then null else now() + make_interval(days => $6::int) end)`,
    [negocioId, usuarioId, hashDoToken(token), opts.descricao ?? null, opts.escopo ?? "mcp", opts.validadeDias ?? null],
  );
  return token;
}

/**
 * Revoga os links do negócio (só de um escopo e de uma pessoa, se informados). Devolve quantos foram revogados.
 *
 *   await revogarAcessos(banco, neg.id, "mcp");
 *   await revogarAcessos(banco, neg.id, "mcp", dona.id); // só os da dona
 */
export async function revogarAcessos(c: Conexao, negocioId: string, escopo?: Escopo, usuarioId?: string): Promise<number> {
  const r = await c.query(
    `update acesso set revogado_em = now()
      where negocio_id = $1 and revogado_em is null and ($2::text is null or escopo = $2) and ($3::uuid is null or usuario_id = $3)`,
    [negocioId, escopo ?? null, usuarioId ?? null],
  );
  return r.rowCount ?? 0;
}

/**
 * Sessão do token: vale se o link é desse tipo, não foi revogado nem venceu, a pessoa continua na equipe
 * (e não foi desativada) e o negócio está ativo (o admin pode suspender).
 *
 *   const sessao = await sessaoPorToken(banco, c.req.param("token"), "painel");
 */
export async function sessaoPorToken(c: Conexao, token: string, escopo: Escopo = "mcp"): Promise<Sessao | null> {
  if (!TOKEN_RE.test(token)) return null;
  const r = await c.query<Negocio & { acesso_id: string; sessao_usuario_id: string; sessao_papel: Papel }>(
    `select n.*, a.id as acesso_id, a.usuario_id as sessao_usuario_id, m.papel as sessao_papel
       from acesso a
       join negocio n on n.id = a.negocio_id
       join usuario u on u.id = a.usuario_id
       join membro m on m.negocio_id = a.negocio_id and m.usuario_id = a.usuario_id and m.removido_em is null
      where a.token_hash = $1 and a.escopo = $2 and a.revogado_em is null and (a.expira_em is null or a.expira_em > now())
        and n.situacao = 'ativo' and u.desativado_em is null`,
    [hashDoToken(token), escopo],
  );
  const row = r.rows[0];
  if (!row) return null;
  await marcarUso(c, row.acesso_id);
  const { acesso_id: _, sessao_usuario_id: usuarioId, sessao_papel: papel, ...negocio } = row;
  return { negocio, usuarioId, papel };
}

/**
 * Negócio da sessão do token (para quem não precisa saber a pessoa).
 *
 *   const neg = await negocioPorToken(banco, c.req.param("token"), "painel");
 */
export async function negocioPorToken(c: Conexao, token: string, escopo: Escopo = "mcp"): Promise<Negocio | null> {
  return (await sessaoPorToken(c, token, escopo))?.negocio ?? null;
}

/**
 * Gera um link do console do admin para a pessoa (que precisa ter eh_admin). Vence em VALIDADE_ADMIN_DIAS.
 *
 *   const token = await criarAcessoAdmin(banco, admin.id);
 */
export async function criarAcessoAdmin(c: Conexao, usuarioId: string, validadeDias = VALIDADE_ADMIN_DIAS): Promise<string> {
  const token = gerarToken();
  await c.query(
    `insert into acesso (usuario_id, token_hash, descricao, escopo, expira_em)
     values ($1, $2, 'console do admin', 'admin', now() + make_interval(days => $3::int))`,
    [usuarioId, hashDoToken(token), validadeDias],
  );
  return token;
}

/**
 * Id do admin dono do token, se o link de admin vale e a pessoa continua admin e ativa.
 *
 *   const adminId = await adminPorToken(banco, c.req.param("token"));
 */
export async function adminPorToken(c: Conexao, token: string): Promise<string | null> {
  if (!TOKEN_RE.test(token)) return null;
  const r = await c.query<{ acesso_id: string; usuario_id: string }>(
    `select a.id as acesso_id, a.usuario_id from acesso a join usuario u on u.id = a.usuario_id
      where a.token_hash = $1 and a.escopo = 'admin' and a.revogado_em is null and a.expira_em > now()
        and u.eh_admin and u.desativado_em is null`,
    [hashDoToken(token)],
  );
  const row = r.rows[0];
  if (!row) return null;
  await marcarUso(c, row.acesso_id);
  return row.usuario_id;
}

/** Grava o último uso no máximo a cada 5 minutos, para não escrever no banco a cada chamada. */
async function marcarUso(c: Conexao, acessoId: string): Promise<void> {
  await c.query(
    "update acesso set ultimo_uso_em = now() where id = $1 and (ultimo_uso_em is null or ultimo_uso_em < now() - interval '5 minutes')",
    [acessoId],
  );
}
