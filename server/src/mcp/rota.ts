import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Hono } from "hono";
import { negocioPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import { criarServidorMcp } from "./ferramentas.js";

/**
 * Endpoint MCP (Streamable HTTP, sem sessão): https://SERVIDOR/mcp/<token>.
 * Cada requisição monta um servidor MCP para o negócio dono do token. Sem estado em memória,
 * então reinícios e várias instâncias não atrapalham.
 */
export function montarMcp(app: Hono, banco: Banco, log?: (m: string, e?: unknown) => void): void {
  app.all("/mcp/:token", async (c) => {
    const neg = await negocioPorToken(banco, c.req.param("token"));
    if (!neg) return c.json({ jsonrpc: "2.0", error: { code: -32001, message: "Link de acesso inválido ou revogado" }, id: null }, 401);
    if (c.req.method !== "POST")
      return c.json({ jsonrpc: "2.0", error: { code: -32000, message: "Use POST (servidor sem sessão)" }, id: null }, 405, { Allow: "POST" });

    const transporte = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const servidor = criarServidorMcp(banco, neg);
    try {
      await servidor.connect(transporte);
      return await transporte.handleRequest(c.req.raw);
    } catch (e) {
      log?.("erro no MCP", e);
      return c.json({ jsonrpc: "2.0", error: { code: -32603, message: "Erro interno" }, id: null }, 500);
    } finally {
      // A resposta JSON já está pronta; fecha depois que ela sair.
      queueMicrotask(() => void transporte.close().catch(() => {}));
    }
  });
}
