import type { Conexao } from "../db/banco.js";
import { ehUuid } from "../dominio/uuid.js";
import { clienteOauthPorId, retornoRegistrado, type ClienteOauth } from "./clientes.js";

/** Único escopo: usar o caderno como a pessoa (o que ela pode fazer vem do papel dela). */
export const ESCOPO_OAUTH = "caderno";

/** Parâmetros do pedido de autorização, como chegam na URL. */
export type ParametrosOauth = Readonly<Record<string, string | undefined>>;

export interface PedidoAutorizacao {
  cliente: ClienteOauth;
  redirectUri: string;
  desafio: string;
  state?: string;
}

/**
 * "recusar": mostrar o erro na nossa página (o endereço de retorno não é confiável).
 * "devolver": mandar o erro para o aplicativo.
 */
export type LeituraDoPedido =
  { tipo: "valido"; pedido: PedidoAutorizacao } | { tipo: "recusar"; motivo: string } | { tipo: "devolver"; url: string };

/**
 * Endereço do conector, que os tokens do OAuth abrem.
 *
 *   recursoMcp("https://cad.exemplo") // "https://cad.exemplo/mcp"
 */
export const recursoMcp = (urlBase: string): string => `${urlBase}/mcp`;

/**
 * Endereço de volta ao aplicativo, com a resposta. `iss` diz quem respondeu (RFC 9207).
 *
 *   urlDeRetorno(pedido, urlBase, { code }) // "https://claude.ai/api/mcp/auth_callback?code=…&state=…&iss=…"
 */
export function urlDeRetorno(p: { redirectUri: string; state?: string }, urlBase: string, resposta: Record<string, string>): string {
  const u = new URL(p.redirectUri);
  for (const [nome, valor] of Object.entries(resposta)) u.searchParams.set(nome, valor);
  if (p.state !== undefined) u.searchParams.set("state", p.state);
  u.searchParams.set("iss", urlBase);
  return u.href;
}

/**
 * Lê e confere o pedido de autorização. Roda ao abrir a página e de novo ao permitir: a página não é confiável.
 *
 *   const leitura = await lerPedidoAutorizacao(banco, c.req.query(), login.urlBase);
 */
export async function lerPedidoAutorizacao(c: Conexao, q: ParametrosOauth, urlBase: string): Promise<LeituraDoPedido> {
  const cliente = ehUuid(q.client_id ?? "") ? await clienteOauthPorId(c, q.client_id!) : null;
  if (!cliente) return { tipo: "recusar", motivo: "Este aplicativo não está registrado. Remova o conector e adicione de novo." };
  const redirectUri = q.redirect_uri ?? "";
  if (!retornoRegistrado(cliente, redirectUri)) return { tipo: "recusar", motivo: "O endereço de retorno do aplicativo não confere." };
  const erro = erroDoPedido(q, urlBase);
  if (erro) return { tipo: "devolver", url: urlDeRetorno({ redirectUri, state: q.state }, urlBase, erro) };
  return { tipo: "valido", pedido: { cliente, redirectUri, desafio: q.code_challenge!, state: q.state } };
}

function erroDoPedido(q: ParametrosOauth, urlBase: string): { error: string; error_description: string } | null {
  if (q.response_type !== "code") return { error: "unsupported_response_type", error_description: "use response_type=code" };
  if (q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge ?? ""))
    return { error: "invalid_request", error_description: "PKCE obrigatorio: code_challenge com S256" };
  if (!recursoConfere(q.resource, urlBase))
    return { error: "invalid_target", error_description: `resource esperado: ${recursoMcp(urlBase)}` };
  return null;
}

/**
 * O aplicativo quer o token para este servidor? Sem `resource` vale (nem todos mandam).
 *
 *   recursoConfere("https://cad.exemplo/mcp", "https://cad.exemplo") // true
 */
export function recursoConfere(resource: string | undefined, urlBase: string): boolean {
  if (resource === undefined) return true;
  const semBarra = resource.replace(/\/$/, "");
  return semBarra === recursoMcp(urlBase) || semBarra === urlBase;
}
