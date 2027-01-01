import type { Context } from "hono";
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
