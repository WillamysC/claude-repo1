import type { Hono } from "hono";
import { negocioPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import type { Log } from "../log.js";
import { aplicarCabecalhosSeguros, criarComNegocio } from "./comum.js";
import { montarEscrita } from "./escrita.js";
import { carregarPainelWeb, type PaginasPainel } from "./estaticos.js";
import { montarExtratoPainel, montarResumoPainel } from "./resumo.js";

/**
 * Painel visual (leitura). As rotas que gravam ficam em ./escrita.ts.
 *   GET /painel/<token>                    a página (HTML; CSS e JS em /painel-web/, sem build)
 *   GET /api/painel/<token>                resumo: mês, fiado, clientes, produtos
 *   GET /api/painel/<token>/clientes/<id>  extrato de um cliente
 * O token é de escopo "painel" (o link do conector não abre o painel, e vice-versa).
 * Valores sempre em centavos; a página formata.
 */
const PASTA_PAINEL_WEB = new URL("../../painel-web/", import.meta.url);

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const PAGINA_INVALIDA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caderninho</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:#F3F5F4;color:#15202A}@media(prefers-color-scheme:dark){body{background:#0F1519;color:#E7EDF0}}main{max-width:420px;margin:0 auto}</style></head>
<body><main><h1>Link vencido ou inválido</h1><p>Peça um link novo no chat: <b>"me manda o painel do Caderninho"</b>.</p></main></body></html>`;

/**
 * Registra as rotas do painel (página, estáticos, leitura e escrita).
 *
 *   montarPainel(app, banco, log); // nos testes: montarPainel(app, banco, undefined, paginasFalsas)
 */
export function montarPainel(app: Hono, banco: Banco, log?: Log, paginas: PaginasPainel = carregarPainelWeb(PASTA_PAINEL_WEB)): void {
  montarPagina(app, banco, paginas);
  const comNegocio = criarComNegocio(banco, log);
  app.get(
    "/api/painel/:token",
    comNegocio(async (c, neg) => c.json(await montarResumoPainel(banco, neg))),
  );
  app.get(
    "/api/painel/:token/clientes/:id",
    comNegocio(async (c, neg) => {
      const extrato = await montarExtratoPainel(banco, neg, c.req.param("id") ?? "");
      return extrato ? c.json(extrato) : c.json({ erro: "Cliente não encontrado" }, 404);
    }),
  );
  montarEscrita(app, banco, comNegocio);
}

function montarPagina(app: Hono, banco: Banco, paginas: PaginasPainel): void {
  app.get("/painel-web/:arquivo", (c) => {
    const f = paginas.estaticos.get(c.req.param("arquivo"));
    if (!f) return c.text("não encontrado", 404);
    return c.body(f.corpo, 200, { "Content-Type": f.tipo, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" });
  });
  app.get("/painel/:token", async (c) => {
    aplicarCabecalhosSeguros(c);
    c.header("Content-Security-Policy", CSP);
    const neg = await negocioPorToken(banco, c.req.param("token"), "painel").catch(() => null);
    return neg ? c.html(paginas.html) : c.html(PAGINA_INVALIDA, 401);
  });
}
