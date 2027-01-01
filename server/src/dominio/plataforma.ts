import { criarAcesso, revogarAcessos } from "../acesso.js";
import type { Conexao } from "../db/banco.js";
import { donoPrincipal, type NovaPessoa } from "./equipe.js";
import { criarNegocio, type Negocio, type SituacaoNegocio } from "./negocio.js";

/**
 * Ações do admin da plataforma sobre os negócios (fase 6b). Quem chama grava a auditoria na mesma transação.
 * O admin não lê fiado nem clientes: aqui só há cadastro, situação e links.
 */

/** Links novos de uma pessoa (conector e painel): os tokens aparecem só aqui; quem chama monta o endereço. */
export interface TokensDaPessoa {
  mcp: string;
  painel: string;
}

/** Validade do link do painel que vai no convite, igual à do link pedido no chat. */
const VALIDADE_PAINEL_CONVITE_DIAS = 30;

/**
 * Cria o negócio com a dona e gera os links dela (`porLogin`: não gera, ela entra com o e-mail).
 *
 *   const { negocio, tokens } = await criarNegocioPeloAdmin(t, "Dudus da Vila", { nome: "Lúcia" });
 */
export async function criarNegocioPeloAdmin(
  c: Conexao,
  nome: string,
  dona: NovaPessoa,
  porLogin = false,
): Promise<{ negocio: Negocio; tokens: TokensDaPessoa | null }> {
  const negocio = await criarNegocio(c, nome, dona);
  const tokens = porLogin ? null : await novosLinksDaDona(c, negocio.id);
  return { negocio, tokens };
}

/**
 * Revoga os links da dona principal e gera novos (conector e painel). Para link vazado ou perdido.
 * Devolve null se o negócio não tem dona ativa.
 *
 *   const tokens = await novosLinksDaDona(t, neg.id);
 */
export async function novosLinksDaDona(c: Conexao, negocioId: string): Promise<TokensDaPessoa | null> {
  const dona = await donoPrincipal(c, negocioId);
  return dona ? novosLinksDaPessoa(c, negocioId, dona.id, "pelo admin") : null;
}

/**
 * Revoga os links de uma pessoa da equipe e gera novos (conector e painel). Os das outras pessoas continuam.
 *
 *   const tokens = await novosLinksDaPessoa(t, neg.id, bia.id, "convite da dona");
 */
export async function novosLinksDaPessoa(c: Conexao, negocioId: string, usuarioId: string, descricao: string): Promise<TokensDaPessoa> {
  await revogarAcessos(c, negocioId, undefined, usuarioId);
  const mcp = await criarAcesso(c, negocioId, { usuarioId, descricao });
  const painel = await criarAcesso(c, negocioId, { usuarioId, escopo: "painel", validadeDias: VALIDADE_PAINEL_CONVITE_DIAS, descricao });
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
 * Libera (ou fecha) a tela Equipe do painel para a dona. Fechar não tira ninguém da equipe.
 * Devolve false se o negócio não existe.
 *
 *   await liberarEquipe(t, neg.id, true);
 */
export async function liberarEquipe(c: Conexao, negocioId: string, liberada: boolean): Promise<boolean> {
  const r = await c.query("update negocio set equipe_liberada = $2 where id = $1", [negocioId, liberada]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Mensagem de boas-vindas com os dois links, para a dona (vai pelo WhatsApp do admin) ou para alguém da equipe
 * (vai pelo WhatsApp da dona).
 *
 *   textoConvite("Dudus da Vila", "Lúcia", { mcp: "https://x/mcp/a", painel: "https://x/painel/b" })
 * Com `email`, os endereços não têm segredo: a pessoa entra com o código que chega no e-mail.
 *
 *   textoConvite("Dudus da Vila", "Bia", links, "equipe") // "Oi, Bia! Você agora faz parte da equipe do Caderninho do Dudus da Vila."
 */
export function textoConvite(
  negocio: string,
  nome: string | null,
  links: { mcp: string; painel: string },
  para: "dona" | "equipe" = "dona",
  email?: string,
): string {
  const abertura =
    para === "dona" ? `O Caderninho do ${negocio} está pronto.` : `Você agora faz parte da equipe do Caderninho do ${negocio}.`;
  if (email) return textoConviteComLogin(`Oi${nome ? `, ${nome}` : ""}! ${abertura}`, links, email);
  return [
    `Oi${nome ? `, ${nome}` : ""}! ${abertura}`,
    `Para anotar pelo Claude ou ChatGPT, adicione este conector:\n${links.mcp}`,
    `Para ver e anotar pelo celular, abra o painel (vale 30 dias; depois peça outro no chat):\n${links.painel}`,
    "Guarde os dois links como senha: quem tiver o link mexe no caderno.",
  ].join("\n\n");
}

function textoConviteComLogin(saudacao: string, links: { mcp: string; painel: string }, email: string): string {
  return [
    saudacao,
    `Para ver e anotar pelo celular, abra e entre com o e-mail ${email} (chega um código de 6 números):\n${links.painel}`,
    `Para anotar pelo Claude ou ChatGPT, adicione este conector e entre com o mesmo e-mail:\n${links.mcp}`,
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
