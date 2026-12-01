import type { Context } from "hono";
import { negocioPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import type { Negocio } from "../dominio/negocio.js";
import type { Log } from "../log.js";

/** Cabeçalhos de toda resposta do painel. O token está no caminho: nada de cache, nada de referer. */
export const CABECALHOS_SEGUROS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

/** Rota da API do painel que já recebe o negócio dono do link. */
export type RotaComNegocio = (c: Context, neg: Negocio) => Promise<Response>;
export type ComNegocio = (fn: RotaComNegocio) => (c: Context) => Promise<Response>;

/**
 * Põe os cabeçalhos de proteção na resposta.
 *
 *   aplicarCabecalhosSeguros(c);
 */
export function aplicarCabecalhosSeguros(c: Context): void {
  for (const [k, v] of Object.entries(CABECALHOS_SEGUROS)) c.header(k, v);
}

/**
 * Envolve uma rota da API do painel: põe os cabeçalhos, confere o link (escopo "painel", não vencido)
 * e transforma erro inesperado em 500 com mensagem simples.
 *
 *   const comNegocio = criarComNegocio(banco, log);
 *   app.get("/api/painel/:token", comNegocio(async (c, neg) => c.json(await montarResumo(banco, neg))));
 */
export function criarComNegocio(banco: Banco, log?: Log): ComNegocio {
  return (fn) => async (c) => {
    aplicarCabecalhosSeguros(c);
    try {
      const neg = await negocioPorToken(banco, c.req.param("token") ?? "", "painel");
      if (!neg) return c.json({ erro: "Link vencido ou inválido. Peça um novo no chat." }, 401);
      return await fn(c, neg);
    } catch (e) {
      log?.("erro no painel", { erro: e, caminho: c.req.path.replace(/\/api\/painel\/[^/]+/, "/api/painel/…") });
      return c.json({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
    }
  };
}
