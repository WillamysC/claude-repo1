import type { Context, MiddlewareHandler } from "hono";
import type { Correio } from "../correio/correio.js";

/** Login ligado: por onde sai o código e o endereço público (sem "/" no final). Sem isto, só os links secretos funcionam. */
export interface LoginLigado {
  correio: Correio;
  urlBase: string;
}

/**
 * O pedido partiu de uma página deste servidor? Vale para tudo que muda algo usando o cookie (proteção contra CSRF).
 * O navegador sempre manda Origin em POST, PATCH e DELETE; sem ele, recusamos.
 *
 *   if (!mesmaOrigem(c, login.urlBase)) return c.json({ erro: "Pedido de outra página." }, 403);
 */
export function mesmaOrigem(c: Context, urlBase: string): boolean {
  return c.req.header("origin") === new URL(urlBase).origin;
}

/** Só as páginas: a API, o conector (/mcp) e as verificações de saúde respondem em qualquer endereço. */
const PAGINAS = /^\/(painel|admin|entrar|oauth\/autorizar)(\/|$)/;

/**
 * Página aberta em outro endereço do mesmo servidor (ex.: o .onrender.com, depois de ganhar domínio próprio) vai para o
 * oficial, com o mesmo caminho. Sem isso, quem entrasse pelo endereço antigo ficaria com o cookie lá, e mesmaOrigem
 * recusaria tudo o que ela gravasse. Os links secretos já entregues continuam abrindo.
 *
 *   app.use("*", levarAoEnderecoOficial("https://cad.exemplo"));
 */
export function levarAoEnderecoOficial(urlBase: string): MiddlewareHandler {
  const oficial = new URL(urlBase).host;
  return async (c, next) => {
    const host = c.req.header("host");
    if (c.req.method !== "GET" || !host || host === oficial || !PAGINAS.test(c.req.path)) return next();
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer"); // o caminho pode ter o link secreto
    return c.redirect(`${urlBase}${c.req.path}${new URL(c.req.url).search}`);
  };
}
