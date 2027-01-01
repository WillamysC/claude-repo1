import type { Conexao } from "../db/banco.js";

/**
 * Equipe de um negócio (fase 6). Quem acessa é uma pessoa (usuario), não o negócio:
 *  - "dono":   gerencia tudo do negócio, inclusive equipe, Pix, custos e lucro;
 *  - "membro": anota vendas e pagamentos, cadastra clientes, gera cobrança.
 * O banco garante que todo negócio com equipe mantenha ao menos uma dona ativa (gatilho membro_mantem_dono).
 */
export type Papel = "dono" | "membro";

export interface Usuario {
  id: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  eh_admin: boolean;
}

export interface MembroDaEquipe {
  usuario: Usuario;
  papel: Papel;
  desde: Date;
  /** Último uso da pessoa neste negócio, por link, conector ou login (marcado de 5 em 5 minutos). */
  ultimoUso: Date | null;
}

/** Dados de quem entra na equipe; tudo opcional. Com e-mail, ela entra por login (fase 6d); sem, pelos links. */
export interface NovaPessoa {
  nome?: string;
  email?: string;
  telefone?: string;
}

const COLUNAS_USUARIO = "u.id, u.nome, u.email, u.telefone, u.eh_admin";

/**
 * Cria uma pessoa. Não a liga a nenhum negócio (use adicionarMembro).
 *
 *   const u = await criarUsuario(banco, { nome: "Bia" });
 */
export async function criarUsuario(c: Conexao, p: NovaPessoa = {}): Promise<Usuario> {
  const r = await c.query<Usuario>(`insert into usuario as u (nome, email, telefone) values ($1, $2, $3) returning ${COLUNAS_USUARIO}`, [
    p.nome?.trim() || null,
    p.email?.trim() || null,
    p.telefone ?? null,
  ]);
  return r.rows[0]!;
}

/**
 * A pessoa com esse e-mail, ou uma nova. O e-mail identifica a pessoa entre negócios: quem trabalha em dois
 * faz um login só. Os dados de quem já existe não mudam (quem convida não mexe no cadastro alheio).
 *
 *   const bia = await acharOuCriarUsuario(t, { nome: "Bia", email: "bia@exemplo.com" });
 */
export async function acharOuCriarUsuario(c: Conexao, p: NovaPessoa = {}): Promise<Usuario> {
  const email = p.email?.trim();
  const existente = email
    ? await c.query<Usuario>(`select ${COLUNAS_USUARIO} from usuario u where lower(u.email) = lower($1)`, [email])
    : null;
  return existente?.rows[0] ?? criarUsuario(c, p);
}

/**
 * Liga a pessoa ao negócio com um papel. Se ela já está na equipe, o banco recusa (membro_ativo_unico).
 *
 *   await adicionarMembro(banco, neg.id, bia.id, "membro", dona.id);
 */
export async function adicionarMembro(
  c: Conexao,
  negocioId: string,
  usuarioId: string,
  papel: Papel,
  convidadoPor?: string,
): Promise<void> {
  await c.query("insert into membro (negocio_id, usuario_id, papel, convidado_por) values ($1, $2, $3, $4)", [
    negocioId,
    usuarioId,
    papel,
    convidadoPor ?? null,
  ]);
}

/**
 * Cria a dona de um negócio novo. Todo negócio nasce com uma, para os links terem a quem pertencer.
 *
 *   const dona = await criarDono(banco, neg.id);
 */
export async function criarDono(c: Conexao, negocioId: string, p: NovaPessoa = {}): Promise<Usuario> {
  const u = await acharOuCriarUsuario(c, p);
  await adicionarMembro(c, negocioId, u.id, "dono");
  return u;
}

/**
 * Primeira dona ativa do negócio: é a quem pertencem os links criados sem pessoa (linha de comando).
 *
 *   const dona = await donoPrincipal(banco, neg.id); // null se o negócio não tem dona ativa
 */
export async function donoPrincipal(c: Conexao, negocioId: string): Promise<Usuario | null> {
  const r = await c.query<Usuario>(
    `select ${COLUNAS_USUARIO} from membro m join usuario u on u.id = m.usuario_id
      where m.negocio_id = $1 and m.papel = 'dono' and m.removido_em is null and u.desativado_em is null
      order by m.criado_em limit 1`,
    [negocioId],
  );
  return r.rows[0] ?? null;
}

/**
 * Equipe ativa do negócio, donas primeiro.
 *
 *   const equipe = await listarEquipe(banco, neg.id);
 */
export async function listarEquipe(c: Conexao, negocioId: string): Promise<MembroDaEquipe[]> {
  const r = await c.query<Usuario & { papel: Papel; desde: Date; ultimo_uso: Date | null }>(
    `select ${COLUNAS_USUARIO}, m.papel, m.criado_em as desde,
            greatest(m.ultimo_uso_em,
                     (select max(a.ultimo_uso_em) from acesso a where a.negocio_id = m.negocio_id and a.usuario_id = u.id)) as ultimo_uso
       from membro m join usuario u on u.id = m.usuario_id
      where m.negocio_id = $1 and m.removido_em is null
      order by m.papel = 'dono' desc, m.criado_em`,
    [negocioId],
  );
  return r.rows.map(({ papel, desde, ultimo_uso, ...usuario }) => ({ usuario, papel, desde, ultimoUso: ultimo_uso }));
}

/**
 * Muda o papel de alguém da equipe. Devolve false se a pessoa não está na equipe.
 * Rebaixar a última dona é barrado pelo banco.
 *
 *   await mudarPapel(banco, neg.id, bia.id, "dono");
 */
export async function mudarPapel(c: Conexao, negocioId: string, usuarioId: string, papel: Papel): Promise<boolean> {
  const r = await c.query("update membro set papel = $3 where negocio_id = $1 and usuario_id = $2 and removido_em is null", [
    negocioId,
    usuarioId,
    papel,
  ]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Tira a pessoa da equipe. Os links dela param de funcionar na hora (a sessão exige membro ativo).
 * O histórico fica: a linha de membro só ganha removido_em. Remover a última dona é barrado pelo banco.
 *
 *   await removerMembro(banco, neg.id, bia.id);
 */
export async function removerMembro(c: Conexao, negocioId: string, usuarioId: string): Promise<boolean> {
  const r = await c.query("update membro set removido_em = now() where negocio_id = $1 and usuario_id = $2 and removido_em is null", [
    negocioId,
    usuarioId,
  ]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Pessoa entrando na equipe: acha pelo e-mail (ou cria) e a liga ao negócio, numa chamada só.
 *
 *   const bia = await entrarNaEquipe(t, neg.id, { nome: "Bia" }, "membro", sessao.usuarioId);
 */
export async function entrarNaEquipe(c: Conexao, negocioId: string, p: NovaPessoa, papel: Papel, convidadoPor: string): Promise<Usuario> {
  const u = await acharOuCriarUsuario(c, p);
  await adicionarMembro(c, negocioId, u.id, papel, convidadoPor);
  return u;
}

/**
 * Nome de cada pessoa que já esteve na equipe (inclusive quem saiu), para mostrar quem anotou cada lançamento.
 *
 *   const nomes = await nomesDaEquipe(banco, neg.id); nomes.get(l.autor_id) // "Bia"
 */
export async function nomesDaEquipe(c: Conexao, negocioId: string): Promise<Map<string, string>> {
  const r = await c.query<{ id: string; nome: string | null }>(
    "select distinct u.id, u.nome from membro m join usuario u on u.id = m.usuario_id where m.negocio_id = $1",
    [negocioId],
  );
  return new Map(r.rows.map((x) => [x.id, x.nome ?? "dona"]));
}
