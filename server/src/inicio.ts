import type { Hono } from "hono";
import { CSP_PAGINA } from "./painel/comum.js";
import { carregarPainelWeb, servirEstatico } from "./painel/estaticos.js";

const PASTA_INICIO_WEB = new URL("../inicio-web/", import.meta.url);

/**
 * Página de apresentação em "/", para quem digita só o domínio. Não tem dados nem segredo, então, ao contrário do
 * painel, pode ficar em cache e aparecer em buscadores. Só é montada com o login ligado, porque o botão dela é "Entrar".
 *
 *   montarInicio(app);
 */
export function montarInicio(app: Hono): void {
  const paginas = carregarPainelWeb(PASTA_INICIO_WEB);
  app.get("/inicio-web/:arquivo", (c) => servirEstatico(c, paginas));
  app.get("/", (c) => {
    c.header("Content-Security-Policy", CSP_PAGINA);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "public, max-age=300");
    return c.html(paginas.html);
  });
}
