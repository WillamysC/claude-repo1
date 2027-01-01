import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { gerarToken, hashDoToken, type Sessao } from "../acesso.js";
import type { Conexao } from "../db/banco.js";
import type { Papel } from "../dominio/equipe.js";
import type { Negocio } from "../dominio/negocio.js";

/**
 * Sessão de quem entrou com o e-mail, num cookie. É da pessoa, não de um negócio: o negócio vem no endereço
 * (/painel/<id do negócio>) e a equipe é conferida a cada pedido.
 */
const VALIDADE_SESSAO_DIAS = 90;

/** O prefixo __Host- faz o navegador exigir https e recusar cookie plantado por subdomínio. Sem https (local), não dá. */
const nomeDoCookie = (urlBase: string): string => (urlBase.startsWith("https://") ? "__Host-caderninho" : "caderninho");

/**
 * Abre a sessão da pessoa e põe o cookie na resposta.
 *
 *   await abrirSessaoLogin(c, banco, usuarioId, login.urlBase);
 */
export async function abrirSessaoLogin(c: Context, banco: Conexao, usuarioId: string, urlBase: string): Promise<void> {
  const token = gerarToken();
  await banco.query("delete from sessao_login where expira_em < now()");
  await banco.query(
    "insert into sessao_login (usuario_id, token_hash, expira_em) values ($1, $2, now() + make_interval(days => $3::int))",
    [usuarioId, hashDoToken(token), VALIDADE_SESSAO_DIAS],
  );
  const https = urlBase.startsWith("https://");
  setCookie(c, nomeDoCookie(urlBase), token, {
    httpOnly: true,
    secure: https,
    sameSite: "Lax",
    path: "/",
    maxAge: VALIDADE_SESSAO_DIAS * 86_400,
  });
}

/**
 * Encerra a sessão do cookie (no banco e no navegador).
 *
 *   await encerrarSessaoLogin(c, banco, login.urlBase);
 */
export async function encerrarSessaoLogin(c: Context, banco: Conexao, urlBase: string): Promise<void> {
  const token = getCookie(c, nomeDoCookie(urlBase));
  if (token) await banco.query("update sessao_login set encerrada_em = now() where token_hash = $1", [hashDoToken(token)]);
  deleteCookie(c, nomeDoCookie(urlBase), { path: "/", secure: urlBase.startsWith("https://") });
}

/** Quem entrou com o e-mail. */
export interface PessoaLogada {
  usuarioId: string;
  email: string;
}

/**
 * Pessoa do cookie, se a sessão vale e ela não foi desativada.
 *
 *   const pessoa = await pessoaLogada(c, banco, login.urlBase);
 */
export async function pessoaLogada(c: Context, banco: Conexao, urlBase: string): Promise<PessoaLogada | null> {
  const token = getCookie(c, nomeDoCookie(urlBase));
  if (!token) return null;
  const r = await banco.query<{ usuario_id: string; email: string }>(
    `select u.id as usuario_id, u.email from sessao_login s join usuario u on u.id = s.usuario_id
      where s.token_hash = $1 and s.encerrada_em is null and s.expira_em > now() and u.desativado_em is null and u.email is not null`,
    [hashDoToken(token)],
  );
  const linha = r.rows[0];
  return linha ? { usuarioId: linha.usuario_id, email: linha.email } : null;
}

/**
 * Sessão da pessoa num negócio, com as mesmas exigências do link (sessaoPorToken): na equipe e negócio ativo.
 *
 *   const sessao = await sessaoNoNegocio(banco, pessoa.usuarioId, negocioId); // null se ela saiu da equipe
 */
export async function sessaoNoNegocio(c: Conexao, usuarioId: string, negocioId: string): Promise<Sessao | null> {
  const r = await c.query<Negocio & { sessao_papel: Papel }>(
    `select n.*, m.papel as sessao_papel from membro m join negocio n on n.id = m.negocio_id
      where m.usuario_id = $1 and m.negocio_id = $2 and m.removido_em is null and n.situacao = 'ativo'`,
    [usuarioId, negocioId],
  );
  if (!r.rows[0]) return null;
  await c.query(
    `update membro set ultimo_uso_em = now() where usuario_id = $1 and negocio_id = $2 and removido_em is null
        and (ultimo_uso_em is null or ultimo_uso_em < now() - interval '5 minutes')`,
    [usuarioId, negocioId],
  );
  const { sessao_papel: papel, ...negocio } = r.rows[0];
  return { negocio, usuarioId, papel };
}
