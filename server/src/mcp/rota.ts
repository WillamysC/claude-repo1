import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Context, Hono } from "hono";
import { sessaoPorToken, type Sessao } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import type { Log } from "../log.js";
import type { LoginLigado } from "../login/comum.js";
import { urlDoRecursoProtegido } from "../oauth/rota.js";
import { criarServidorMcp } from "./servidor.js";

/** Códigos de erro JSON-RPC usados aqui (-32000 a -32099 são livres para o servidor). */
const ERRO_SEM_SESSAO = -32000;
const ERRO_LINK_INVALIDO = -32001;
const ERRO_INTERNO = -32603;

/**
 * Corpo de erro JSON-RPC sem id (o pedido nem chegou a ser lido).
 *
 *   c.json(erroJsonRpc(-32001, "Link inválido"), 401)
 */
export function erroJsonRpc(code: number, message: string): { jsonrpc: "2.0"; error: { code: number; message: string }; id: null } {
  return { jsonrpc: "2.0", error: { code, message }, id: null };
}

/**
 * Endereço público, para montar links (painel). Sem PUBLIC_URL, usa o que chegou na requisição
 * (respeitando o proxy da hospedagem, que avisa o https em x-forwarded-proto).
 *
 *   urlBaseDaRequisicao(undefined, "https://x.app/mcp/t", { proto: "https", host: "x.app" }) // "https://x.app"
 */
export function urlBaseDaRequisicao(publicUrl: string | undefined, urlRequisicao: string, cab: { proto?: string; host?: string }): string {
  const u = new URL(urlRequisicao);
  const proto = cab.proto?.split(",")[0]?.trim() ?? u.protocol.replace(":", "");
  return (publicUrl ?? `${proto}://${cab.host ?? u.host}`).replace(/\/$/, "");
}

export interface OpcoesMcp {
  publicUrl?: string;
  login?: LoginLigado;
  log?: Log;
}

/**
 * Endpoint MCP (Streamable HTTP, sem sessão): https://SERVIDOR/mcp/<token>.
 * Com o login ligado, também https://SERVIDOR/mcp, com o token do OAuth no cabeçalho Authorization.
 * Cada requisição monta um servidor MCP para a pessoa e o negócio do token. Sem estado em memória,
 * então reinícios e várias instâncias não atrapalham.
 *
 *   montarMcp(app, banco, { publicUrl: cfg.PUBLIC_URL, log });
 */
export function montarMcp(app: Hono, banco: Banco, opts: OpcoesMcp = {}): void {
  app.all("/mcp/:token", async (c) => {
    const sessao = await sessaoPorToken(banco, c.req.param("token"));
    if (!sessao) return c.json(erroJsonRpc(ERRO_LINK_INVALIDO, "Link de acesso inválido ou revogado"), 401);
    return responderMcp(c, banco, sessao, opts);
  });
  const { login } = opts;
  if (!login) return;
  app.all("/mcp", async (c) => {
    const token = /^Bearer +(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const sessao = token ? await sessaoPorToken(banco, token, "oauth") : null;
    return sessao ? responderMcp(c, banco, sessao, opts) : pedirAutorizacao(c, login.urlBase, token !== undefined);
  });
}

/** 401 que ensina o aplicativo a abrir o login (RFC 9728). Com token recusado, avisa para ele renovar. */
function pedirAutorizacao(c: Context, urlBase: string, mandouToken: boolean): Response {
  const erro = mandouToken ? 'error="invalid_token", ' : "";
  c.header("WWW-Authenticate", `Bearer ${erro}resource_metadata="${urlDoRecursoProtegido(urlBase)}"`);
  return c.json(erroJsonRpc(ERRO_LINK_INVALIDO, "Entre com o seu e-mail para usar o Caderninho"), 401);
}

async function responderMcp(c: Context, banco: Banco, sessao: Sessao, opts: OpcoesMcp): Promise<Response> {
  if (c.req.method !== "POST") return c.json(erroJsonRpc(ERRO_SEM_SESSAO, "Use POST (servidor sem sessão)"), 405, { Allow: "POST" });
  const urlBase = urlBaseDaRequisicao(opts.publicUrl, c.req.url, {
    proto: c.req.header("x-forwarded-proto"),
    host: c.req.header("host"),
  });
  return atender(c, criarServidorMcp(banco, sessao, { urlBase, loginLigado: opts.login !== undefined }), opts.log);
}

async function atender(c: Context, servidor: ReturnType<typeof criarServidorMcp>, log?: Log): Promise<Response> {
  const transporte = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await servidor.connect(transporte);
    return await transporte.handleRequest(c.req.raw);
  } catch (e) {
    log?.("erro no MCP", { erro: e });
    return c.json(erroJsonRpc(ERRO_INTERNO, "Erro interno"), 500);
  } finally {
    // A resposta JSON já está pronta; fecha depois que ela sair.
    queueMicrotask(() => void transporte.close().catch(() => {}));
  }
}
