import type { Context } from "hono";
import { negocioPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import type { Negocio } from "../dominio/livro.js";
import { registrarUso, resultadoHttp } from "../uso.js";

/** Cabeçalhos de toda resposta do painel. O token está no caminho: nada de cache, nada de referer. */
export const CABECALHOS_SEGUROS: Record<string, string> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

export const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Envolve uma rota da API do painel: põe os cabeçalhos, confere o link (escopo "painel", não vencido)
 * e transforma erro inesperado em 500 com mensagem simples.
 */
export function criarComNegocio(banco: Banco, log?: (m: string, e?: unknown) => void) {
  return (fn: (c: Context, neg: Negocio) => Promise<Response>) => async (c: Context) => {
    for (const [k, v] of Object.entries(CABECALHOS_SEGUROS)) c.header(k, v);
    try {
      const neg = await negocioPorToken(banco, c.req.param("token") ?? "", "painel");
      if (!neg) return c.json({ erro: "Link vencido ou inválido. Peça um novo no chat." }, 401);
      // Ação = método + rota sem o token, ex.: "POST /vendas", "GET /clientes/:id", "GET /" (resumo).
      const acao = `${c.req.method} ${c.req.routePath.replace(/^\/api\/painel\/:token/, "") || "/"}`;
      try {
        const r = await fn(c, neg);
        await registrarUso(banco, neg.id, "painel", acao, resultadoHttp(r.status));
        return r;
      } catch (e) {
        await registrarUso(banco, neg.id, "painel", acao, "erro");
        throw e;
      }
    } catch (e) {
      log?.("erro no painel", e);
      return c.json({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
    }
  };
}
