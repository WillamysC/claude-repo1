import type { Conexao } from "../db/banco.js";

/**
 * Auditoria do console do admin: quem fez o quê, em qual negócio e quando.
 * O detalhe é curto e nunca leva segredo (link, token) nem dado de cliente.
 */
export type AcaoAdmin = "criar_negocio" | "mudar_situacao" | "novos_links_dona" | "liberar_equipe";

export interface RegistroAuditoria {
  usuarioId: string;
  acao: AcaoAdmin;
  negocioId?: string;
  detalhe?: string;
}

export interface LinhaAuditoria {
  quando: Date;
  admin: string;
  acao: AcaoAdmin;
  negocio: string | null;
  detalhe: string | null;
}

/**
 * Grava uma ação do admin. Chame na mesma transação da ação: sem registro, a ação não acontece.
 *
 *   await registrarAuditoria(t, { usuarioId: adminId, acao: "mudar_situacao", negocioId, detalhe: "suspenso" });
 */
export async function registrarAuditoria(c: Conexao, r: RegistroAuditoria): Promise<void> {
  await c.query("insert into auditoria_admin (usuario_id, acao, negocio_id, detalhe) values ($1, $2, $3, $4)", [
    r.usuarioId,
    r.acao,
    r.negocioId ?? null,
    r.detalhe?.slice(0, 200) ?? null,
  ]);
}

/**
 * Últimas ações dos admins, da mais recente para a mais antiga.
 *
 *   const linhas = await listarAuditoria(banco, 50);
 */
export async function listarAuditoria(c: Conexao, limite = 50): Promise<LinhaAuditoria[]> {
  const r = await c.query<LinhaAuditoria>(
    `select a.criado_em as quando, coalesce(u.nome, u.email, 'admin') as admin, a.acao, n.nome as negocio, a.detalhe
       from auditoria_admin a join usuario u on u.id = a.usuario_id left join negocio n on n.id = a.negocio_id
      order by a.criado_em desc, a.id desc limit $1`,
    [limite],
  );
  return r.rows;
}
