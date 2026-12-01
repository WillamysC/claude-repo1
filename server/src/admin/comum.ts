import type { Context } from "hono";
import { adminPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import type { Log } from "../log.js";
import { aplicarCabecalhosSeguros } from "../painel/comum.js";

/** Rota da API do admin que já recebe o id de quem está administrando. */
export type RotaDoAdmin = (c: Context, adminId: string) => Promise<Response>;
export type ComAdmin = (fn: RotaDoAdmin) => (c: Context) => Promise<Response>;

/**
 * Envolve uma rota da API do admin: cabeçalhos de proteção, confere o link de admin (válido, pessoa ainda admin)
 * e transforma erro inesperado em 500 com mensagem simples. O link nunca vai para o log.
 *
 *   const comAdmin = criarComAdmin(banco, log);
 *   app.get("/api/admin/:token", comAdmin(async (c, adminId) => c.json(await montarVisaoGeral(banco))));
 */
export function criarComAdmin(banco: Banco, log?: Log): ComAdmin {
  return (fn) => async (c) => {
    aplicarCabecalhosSeguros(c);
    try {
      const adminId = await adminPorToken(banco, c.req.param("token") ?? "");
      if (!adminId) return c.json({ erro: "Link de admin vencido ou inválido. Gere outro com npm run criar-admin." }, 401);
      return await fn(c, adminId);
    } catch (e) {
      log?.("erro no admin", { erro: e, caminho: c.req.path.replace(/\/api\/admin\/[^/]+/, "/api/admin/…") });
      return c.json({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
    }
  };
}
