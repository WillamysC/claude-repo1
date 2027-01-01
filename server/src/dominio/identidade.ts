import type { Conexao } from "../db/banco.js";
import type { Papel } from "./equipe.js";

/** Quem é a pessoa do e-mail e em quais negócios ela entra (fase 6d). */

export interface NegocioDaPessoa {
  id: string;
  nome: string | null;
  papel: Papel;
}

/**
 * Id da pessoa ativa que pode entrar com esse e-mail (está em ao menos um negócio ativo); senão, null.
 *
 *   const id = await pessoaQueEntra(banco, "bia@exemplo.com");
 */
export async function pessoaQueEntra(c: Conexao, email: string): Promise<string | null> {
  const r = await c.query<{ id: string }>(
    `select u.id from usuario u
      where lower(u.email) = lower($1) and u.desativado_em is null
        and exists (select 1 from membro m join negocio n on n.id = m.negocio_id
                     where m.usuario_id = u.id and m.removido_em is null and n.situacao = 'ativo')`,
    [email],
  );
  return r.rows[0]?.id ?? null;
}

/**
 * Negócios ativos da pessoa, para ela escolher qual caderno abrir ou conectar.
 *
 *   const negocios = await negociosDaPessoa(banco, usuarioId);
 */
export async function negociosDaPessoa(c: Conexao, usuarioId: string): Promise<NegocioDaPessoa[]> {
  const r = await c.query<NegocioDaPessoa>(
    `select n.id, n.nome, m.papel from membro m join negocio n on n.id = m.negocio_id
      where m.usuario_id = $1 and m.removido_em is null and n.situacao = 'ativo' order by m.criado_em`,
    [usuarioId],
  );
  return r.rows;
}

/**
 * E-mail da pessoa, ou null se ela ainda só usa links.
 *
 *   if (await emailDaPessoa(banco, sessao.usuarioId)) { ... } // já pode entrar por login
 */
export async function emailDaPessoa(c: Conexao, usuarioId: string): Promise<string | null> {
  const r = await c.query<{ email: string | null }>("select email from usuario where id = $1", [usuarioId]);
  return r.rows[0]?.email ?? null;
}

/**
 * Grava o e-mail (já confirmado por código) em quem ainda não tem. Devolve o id da pessoa que fica com ele,
 * ou null se ela já tinha e-mail. Trocar e-mail não passa por aqui de propósito: quem tem só um link do negócio A
 * não pode tomar o login de alguém que também trabalha no negócio B.
 * Se o e-mail já é de outro cadastro (ex.: o admin que também tem um negócio), os dois viram um.
 *
 *   const id = await vincularEmail(t, sessao.usuarioId, "lucia@exemplo.com");
 */
export async function vincularEmail(c: Conexao, usuarioId: string, email: string): Promise<string | null> {
  if (await emailDaPessoa(c, usuarioId)) return null;
  const outro = await c.query<{ id: string }>("select id from usuario where lower(email) = lower($1) and desativado_em is null", [email]);
  if (outro.rows[0]) return juntarCadastros(c, usuarioId, outro.rows[0].id);
  const r = await c.query("update usuario set email = $2 where id = $1 and email is null", [usuarioId, email]);
  return r.rowCount ? usuarioId : null;
}

/**
 * Passa a equipe e os links de `de` para `para`, e desativa `de`. Entra antes de sair, por causa do gatilho da última dona.
 * Os lançamentos antigos continuam com o autor antigo: o livro-razão não aceita UPDATE.
 */
async function juntarCadastros(c: Conexao, de: string, para: string): Promise<string> {
  await c.query(
    `insert into membro (negocio_id, usuario_id, papel, convidado_por)
     select negocio_id, $2, papel, convidado_por from membro where usuario_id = $1 and removido_em is null
     on conflict (negocio_id, usuario_id) where removido_em is null
     do update set papel = case when excluded.papel = 'dono' then 'dono' else membro.papel end`,
    [de, para],
  );
  await c.query("update membro set removido_em = now() where usuario_id = $1 and removido_em is null", [de]);
  await c.query("update acesso set usuario_id = $2 where usuario_id = $1", [de, para]);
  await c.query("update usuario set nome = coalesce(nome, (select nome from usuario where id = $1)) where id = $2", [de, para]);
  await c.query("update usuario set desativado_em = now() where id = $1", [de]);
  return para;
}
