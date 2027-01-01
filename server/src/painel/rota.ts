import type { Hono } from "hono";
import type { Banco } from "../db/banco.js";
import { ehUuid } from "../dominio/uuid.js";
import type { Log } from "../log.js";
import type { LoginLigado } from "../login/comum.js";
import { aplicarCabecalhosSeguros, criarComNegocio, CSP_PAGINA, sessaoDoPainel } from "./comum.js";
import { montarEscrita } from "./escrita.js";
import { montarEquipe } from "./escrita/equipe.js";
import { montarMeuAcesso } from "./escrita/meu-acesso.js";
import { resumoParaPapel, vocePainel } from "./papel.js";
import { carregarPainelWeb, servirEstatico, type PaginasPainel } from "./estaticos.js";
import { montarExtratoPainel, montarResumoPainel } from "./resumo.js";

/**
 * Painel visual (leitura). As rotas que gravam ficam em ./escrita.ts; as da tela Equipe, em ./escrita/equipe.ts.
 *   GET /painel/<token>                    a página (HTML; CSS e JS em /painel-web/, sem build)
 *   GET /api/painel/<token>                resumo: mês, fiado, clientes, produtos
 *   GET /api/painel/<token>/clientes/<id>  extrato de um cliente
 * O token é de escopo "painel" (o link do conector não abre o painel, e vice-versa).
 * Valores sempre em centavos; a página formata.
 */
const PASTA_PAINEL_WEB = new URL("../../painel-web/", import.meta.url);

const PAGINA_INVALIDA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caderninho</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:#F3F5F4;color:#15202A}@media(prefers-color-scheme:dark){body{background:#0F1519;color:#E7EDF0}}main{max-width:420px;margin:0 auto}</style></head>
<body><main><h1>Link vencido ou inválido</h1><p>Peça um link novo no chat: <b>"me manda o painel do Caderninho"</b>.</p>OUTRO_JEITO</main></body></html>`;

export interface OpcoesPainel {
  log?: Log;
  /** Endereço público, para os links dos convites da tela Equipe. */
  publicUrl?: string;
  /** Login por e-mail; com ele, o painel também abre em /painel/<id do negócio>. */
  login?: LoginLigado;
  paginas?: PaginasPainel;
}

/**
 * Registra as rotas do painel (página, estáticos, leitura e escrita).
 *
 *   montarPainel(app, banco, { log, publicUrl: cfg.PUBLIC_URL }); // nos testes: { paginas: paginasFalsas }
 */
export function montarPainel(app: Hono, banco: Banco, opts: OpcoesPainel = {}): void {
  montarPagina(app, banco, opts.paginas ?? carregarPainelWeb(PASTA_PAINEL_WEB), opts.login);
  const comNegocio = criarComNegocio(banco, opts.log, opts.login);
  app.get(
    "/api/painel/:token",
    comNegocio(async (c, neg, sessao) =>
      c.json({ ...resumoParaPapel(await montarResumoPainel(banco, neg), vocePainel(sessao)), temLogin: opts.login !== undefined }),
    ),
  );
  app.get(
    "/api/painel/:token/clientes/:id",
    comNegocio(async (c, neg) => {
      const extrato = await montarExtratoPainel(banco, neg, c.req.param("id") ?? "");
      return extrato ? c.json(extrato) : c.json({ erro: "Cliente não encontrado" }, 404);
    }),
  );
  montarEscrita(app, banco, comNegocio);
  montarEquipe(app, banco, comNegocio, opts);
  if (opts.login) montarMeuAcesso(app, banco, comNegocio, { login: opts.login, log: opts.log });
}

function montarPagina(app: Hono, banco: Banco, paginas: PaginasPainel, login?: LoginLigado): void {
  app.get("/painel-web/:arquivo", (c) => servirEstatico(c, paginas));
  app.get("/painel/:token", async (c) => {
    aplicarCabecalhosSeguros(c);
    c.header("Content-Security-Policy", CSP_PAGINA);
    const sessao = await sessaoDoPainel(c, banco, login).catch(() => null);
    if (sessao) return c.html(paginas.html);
    const codigo = c.req.param("token");
    if (login && ehUuid(codigo)) return c.redirect(`/entrar?negocio=${codigo}`);
    return c.html(PAGINA_INVALIDA.replace("OUTRO_JEITO", login ? '<p>Ou <a href="/entrar">entre com o seu e-mail</a>.</p>' : ""), 401);
  });
}
