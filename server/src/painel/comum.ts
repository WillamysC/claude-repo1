import type { Context } from "hono";
import { sessaoPorToken, type Sessao } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import type { Negocio } from "../dominio/negocio.js";
import { pode, type Acao } from "../dominio/permissoes.js";
import type { Log } from "../log.js";
import { mesmaOrigem, type LoginLigado } from "../login/comum.js";
import { pessoaLogada, sessaoNoNegocio } from "../login/sessao.js";
import { ehUuid } from "../dominio/uuid.js";
import { medirUso, resultadoHttp } from "../uso.js";

/** Cabeçalhos de toda resposta do painel. O token está no caminho: nada de cache, nada de referer. */
export const CABECALHOS_SEGUROS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

/** Política de conteúdo das páginas (painel e console do admin): só scripts do próprio servidor, sem moldura. */
export const CSP_PAGINA =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Rota da API do painel que já recebe o negócio do link e a sessão (pessoa e papel). */
export type RotaComNegocio = (c: Context, neg: Negocio, sessao: Sessao) => Promise<Response>;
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
 * Ação para o registro de uso: método + rota sem o token.
 *
 *   acaoDoPainel(c) // "POST /vendas", "GET /clientes/:id", "GET /" (resumo)
 */
export function acaoDoPainel(c: Context): string {
  return `${c.req.method} ${c.req.routePath.replace(/^\/api\/painel\/:token/, "") || "/"}`;
}

/**
 * Quem está abrindo o painel. O caminho traz o link secreto (/painel/<token>) ou, com o login ligado, o id do negócio
 * (/painel/<uuid>), e aí quem vale é o cookie. Com cookie, só grava quem vem da nossa página (CSRF).
 *
 *   const sessao = await sessaoDoPainel(c, banco, login);
 */
export async function sessaoDoPainel(c: Context, banco: Banco, login?: LoginLigado): Promise<Sessao | null> {
  const codigo = c.req.param("token") ?? "";
  if (!login || !ehUuid(codigo)) return sessaoPorToken(banco, codigo, "painel");
  if (c.req.method !== "GET" && !mesmaOrigem(c, login.urlBase)) return null;
  const pessoa = await pessoaLogada(c, banco, login.urlBase);
  return pessoa ? sessaoNoNegocio(banco, pessoa.usuarioId, codigo) : null;
}

/**
 * Envolve uma rota da API do painel: põe os cabeçalhos, confere o acesso (link de escopo "painel" ou login),
 * registra o uso (sem conteúdo) e transforma erro inesperado em 500 com mensagem simples.
 *
 *   const comNegocio = criarComNegocio(banco, log);
 *   app.get("/api/painel/:token", comNegocio(async (c, neg) => c.json(await montarResumo(banco, neg))));
 */
export function criarComNegocio(banco: Banco, log?: Log, login?: LoginLigado): ComNegocio {
  return (fn) => async (c) => {
    aplicarCabecalhosSeguros(c);
    try {
      const sessao = await sessaoDoPainel(c, banco, login);
      if (!sessao)
        return c.json({ erro: login ? "Seu acesso venceu. Entre de novo." : "Link vencido ou inválido. Peça um novo no chat." }, 401);
      const alvo = { banco, negocioId: sessao.negocio.id, canal: "painel" as const };
      return await medirUso(
        alvo,
        acaoDoPainel(c),
        () => fn(c, sessao.negocio, sessao),
        (r) => resultadoHttp(r.status),
      );
    } catch (e) {
      log?.("erro no painel", { erro: e, caminho: c.req.path.replace(/\/api\/painel\/[^/]+/, "/api/painel/…") });
      return c.json({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
    }
  };
}

/**
 * Só deixa a rota rodar se o papel da pessoa pode fazer a ação; senão, 403. A página também esconde o botão,
 * mas a regra vale aqui, no servidor (mesma regra do conector: dominio/permissoes.ts).
 *
 *   app.post("/api/painel/:token/produtos", comNegocio(exigir("editar_catalogo", rotaSalvarProduto(banco))));
 */
export function exigir(acao: Acao, fn: RotaComNegocio): RotaComNegocio {
  return async (c, neg, sessao) => {
    if (!pode(sessao.papel, acao)) return c.json({ erro: "Só a dona pode fazer isso.", motivo: "sem_permissao" }, 403);
    return fn(c, neg, sessao);
  };
}
