import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Banco } from "../db/banco.js";
import { ehUuid } from "../dominio/uuid.js";
import { ESCOPO_OAUTH, recursoConfere, recursoMcp, type ParametrosOauth } from "./autorizacao.js";
import { registrarClienteOauth, retornoPermitido } from "./clientes.js";
import { renovarTokens, revogarTokenOauth, trocarCodigoOauth, type TokensOauth } from "./concessao.js";

/**
 * OAuth 2.1 do conector (fase 6d), como pede a especificação de autorização do MCP. A parte que a pessoa vê fica em src/login/.
 *   GET  /.well-known/oauth-protected-resource[/mcp]   onde pedir autorização (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server       endereços e recursos do OAuth (RFC 8414)
 *   POST /oauth/registrar                              registro do aplicativo (RFC 7591)
 *   POST /oauth/token                                  código ou renovação → tokens
 *   POST /oauth/revogar                                o aplicativo desliga (RFC 7009)
 * Só clientes públicos (sem segredo), com PKCE obrigatório.
 */
const LIMITE_CORPO = 16 * 1024;
const CAMINHO_RECURSO = "/.well-known/oauth-protected-resource";

const Registro = z.object({
  client_name: z.string().trim().max(200).optional(),
  redirect_uris: z.array(z.string().max(500)).min(1).max(10),
});

/**
 * Endereço do documento que diz ao aplicativo onde pedir autorização (vai no 401 do conector).
 *
 *   urlDoRecursoProtegido("https://cad.exemplo") // "https://cad.exemplo/.well-known/oauth-protected-resource/mcp"
 */
export const urlDoRecursoProtegido = (urlBase: string): string => `${urlBase}${CAMINHO_RECURSO}/mcp`;

/**
 * Registra as rotas do OAuth que os aplicativos chamam (sem cookie, sem página).
 *
 *   montarOauth(app, banco, login.urlBase);
 */
export function montarOauth(app: Hono, banco: Banco, urlBase: string): void {
  const recurso = {
    resource: recursoMcp(urlBase),
    resource_name: "Caderninho",
    authorization_servers: [urlBase],
    scopes_supported: [ESCOPO_OAUTH],
    bearer_methods_supported: ["header"],
  };
  app.get(CAMINHO_RECURSO, (c) => c.json(recurso));
  app.get(`${CAMINHO_RECURSO}/mcp`, (c) => c.json(recurso));
  app.get("/.well-known/oauth-authorization-server", (c) => c.json(metadadosDoServidor(urlBase)));
  const limite = bodyLimit({ maxSize: LIMITE_CORPO });
  app.post("/oauth/registrar", limite, rotaRegistrar(banco));
  app.post("/oauth/token", limite, rotaToken(banco, urlBase));
  app.post("/oauth/revogar", limite, rotaRevogar(banco));
}

function metadadosDoServidor(urlBase: string): Record<string, string | boolean | string[]> {
  return {
    issuer: urlBase,
    authorization_endpoint: `${urlBase}/oauth/autorizar`,
    token_endpoint: `${urlBase}/oauth/token`,
    registration_endpoint: `${urlBase}/oauth/registrar`,
    revocation_endpoint: `${urlBase}/oauth/revogar`,
    scopes_supported: [ESCOPO_OAUTH],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}

function erroOauth(c: Context, error: string, descricao: string): Response {
  c.header("Cache-Control", "no-store");
  return c.json({ error, error_description: descricao }, 400);
}

function rotaRegistrar(banco: Banco): (c: Context) => Promise<Response> {
  return async (c) => {
    const r = Registro.safeParse(await c.req.json().catch(() => undefined));
    if (!r.success) return erroOauth(c, "invalid_client_metadata", "envie redirect_uris com 1 a 10 enderecos");
    const recusado = r.data.redirect_uris.find((u) => !retornoPermitido(u));
    if (recusado)
      return erroOauth(c, "invalid_redirect_uri", `endereco nao permitido: ${recusado} (esperado: Claude, ChatGPT ou localhost)`);
    const cliente = await registrarClienteOauth(banco, r.data.client_name?.slice(0, 80) || "Aplicativo", r.data.redirect_uris);
    c.header("Cache-Control", "no-store");
    return c.json(
      {
        client_id: cliente.id,
        client_name: cliente.nome,
        redirect_uris: cliente.redirect_uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: ESCOPO_OAUTH,
      },
      201,
    );
  };
}

/** Corpo de formulário só com textos (arquivo ou campo repetido é ignorado). */
async function lerFormulario(c: Context): Promise<ParametrosOauth> {
  const corpo = await c.req.parseBody().catch(() => ({}));
  return Object.fromEntries(Object.entries(corpo).filter((par): par is [string, string] => typeof par[1] === "string"));
}

function rotaToken(banco: Banco, urlBase: string): (c: Context) => Promise<Response> {
  return async (c) => {
    const f = await lerFormulario(c);
    if (!ehUuid(f.client_id ?? "")) return erroOauth(c, "invalid_client", "client_id ausente ou malformado");
    if (!recursoConfere(f.resource, urlBase)) return erroOauth(c, "invalid_target", `resource esperado: ${recursoMcp(urlBase)}`);
    if (f.grant_type !== "authorization_code" && f.grant_type !== "refresh_token")
      return erroOauth(c, "unsupported_grant_type", "use authorization_code ou refresh_token");
    const tokens = await concederTokens(banco, f, f.client_id!);
    if (!tokens) return erroOauth(c, "invalid_grant", "codigo ou token invalido, vencido ou ja usado");
    c.header("Cache-Control", "no-store");
    return c.json(tokens);
  };
}

async function concederTokens(banco: Banco, f: ParametrosOauth, clienteId: string): Promise<TokensOauth | null> {
  if (f.grant_type === "refresh_token") return f.refresh_token ? renovarTokens(banco, { renovacao: f.refresh_token, clienteId }) : null;
  if (!f.code || !f.code_verifier) return null;
  return trocarCodigoOauth(banco, { codigo: f.code, clienteId, redirectUri: f.redirect_uri, verificador: f.code_verifier });
}

/** Responde 200 mesmo para token desconhecido, como manda a RFC 7009. */
function rotaRevogar(banco: Banco): (c: Context) => Promise<Response> {
  return async (c) => {
    const f = await lerFormulario(c);
    if (f.token && ehUuid(f.client_id ?? "")) await revogarTokenOauth(banco, { token: f.token, clienteId: f.client_id! });
    return c.body(null, 200);
  };
}
