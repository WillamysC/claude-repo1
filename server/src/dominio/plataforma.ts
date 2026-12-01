import { criarAcesso, revogarAcessos } from "../acesso.js";
import type { Conexao } from "../db/banco.js";
import { donoPrincipal, type NovaPessoa } from "./equipe.js";
import { criarNegocio, type Negocio, type SituacaoNegocio } from "./negocio.js";

/**
 * Ações do admin da plataforma sobre os negócios (fase 6b). Quem chama grava a auditoria na mesma transação.
 * O admin não lê fiado nem clientes: aqui só há cadastro, situação e links.
 */

/** Links novos da dona: os tokens aparecem só aqui; quem chama monta o endereço. */
export interface TokensDaDona {
  mcp: string;
  painel: string;
}

/** Validade do link do painel que vai no convite, igual à do link pedido no chat. */
const VALIDADE_PAINEL_CONVITE_DIAS = 30;

/**
 * Cria o negócio com a dona e já gera os links dela.
 *
 *   const { negocio, tokens } = await criarNegocioPeloAdmin(t, "Dudus da Vila", { nome: "Lúcia" });
 */
export async function criarNegocioPeloAdmin(
  c: Conexao,
  nome: string,
  dona: NovaPessoa,
): Promise<{ negocio: Negocio; tokens: TokensDaDona }> {
  const negocio = await criarNegocio(c, nome, dona);
  const tokens = (await novosLinksDaDona(c, negocio.id))!;
  return { negocio, tokens };
}

/**
 * Revoga os links da dona principal e gera novos (conector e painel). Para link vazado ou perdido.
 * Devolve null se o negócio não tem dona ativa.
 *
 *   const tokens = await novosLinksDaDona(t, neg.id);
 */
export async function novosLinksDaDona(c: Conexao, negocioId: string): Promise<TokensDaDona | null> {
  const dona = await donoPrincipal(c, negocioId);
  if (!dona) return null;
  await revogarAcessos(c, negocioId, undefined, dona.id);
  const mcp = await criarAcesso(c, negocioId, { usuarioId: dona.id, descricao: "pelo admin" });
  const painel = await criarAcesso(c, negocioId, {
    usuarioId: dona.id,
    escopo: "painel",
    validadeDias: VALIDADE_PAINEL_CONVITE_DIAS,
    descricao: "pelo admin",
  });
  return { mcp, painel };
}

/**
 * Suspende ou reativa o negócio. Suspenso, nenhum link dele abre (sessaoPorToken exige "ativo").
 * Devolve false se o negócio não existe.
 *
 *   await mudarSituacao(t, neg.id, "suspenso");
 */
export async function mudarSituacao(c: Conexao, negocioId: string, situacao: SituacaoNegocio): Promise<boolean> {
  const r = await c.query("update negocio set situacao = $2 where id = $1", [negocioId, situacao]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Mensagem de boas-vindas para a dona, com os dois links. Vai pelo WhatsApp de quem administra.
 *
 *   textoConviteDona("Dudus da Vila", "Lúcia", { mcp: "https://x/mcp/a", painel: "https://x/painel/b" })
 */
export function textoConviteDona(negocio: string, dona: string | null, links: { mcp: string; painel: string }): string {
  return [
    `Oi${dona ? `, ${dona}` : ""}! O Caderninho do ${negocio} está pronto.`,
    `Para anotar pelo Claude ou ChatGPT, adicione este conector:\n${links.mcp}`,
    `Para ver e anotar pelo celular, abra o painel (vale 30 dias; depois peça outro no chat):\n${links.painel}`,
    "Guarde os dois links como senha: quem tiver o link mexe no caderno.",
  ].join("\n\n");
}

/**
 * A pessoa com esse e-mail vira admin da plataforma (é criada se não existir; reativada se estava desativada).
 * Devolve o id dela.
 *
 *   const adminId = await tornarAdmin(t, "voce@exemplo.com", "Seu nome");
 */
export async function tornarAdmin(c: Conexao, email: string, nome?: string): Promise<string> {
  const params = [email.trim(), nome?.trim() || null];
  const existente = await c.query<{ id: string }>(
    "update usuario set eh_admin = true, nome = coalesce($2, nome), desativado_em = null where lower(email) = lower($1) returning id",
    params,
  );
  if (existente.rows[0]) return existente.rows[0].id;
  const novo = await c.query<{ id: string }>("insert into usuario (email, nome, eh_admin) values ($1, $2, true) returning id", params);
  return novo.rows[0]!.id;
}
