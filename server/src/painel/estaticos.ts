import { readdirSync, readFileSync } from "node:fs";
import type { Context } from "hono";

/** Arquivo do painel já lido, pronto para servir. */
export interface ArquivoEstatico {
  corpo: string;
  tipo: string;
}

export interface PaginasPainel {
  html: string;
  /** CSS e JS do painel (sem dados, iguais para todos), pelo nome do arquivo. */
  estaticos: Map<string, ArquivoEstatico>;
}

/** Só nomes simples: nada de "../" nem o index.html, que tem rota própria. */
const NOME_ESTATICO = /^[a-z-]+\.(css|js)$/;

const tipoDoArquivo = (nome: string): string => (nome.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8");

/**
 * Lê a página e os estáticos do painel uma vez, na subida.
 *
 *   const paginas = carregarPainelWeb(new URL("../../painel-web/", import.meta.url));
 */
export function carregarPainelWeb(pasta: URL): PaginasPainel {
  const nomes = readdirSync(pasta).filter((f) => NOME_ESTATICO.test(f));
  const estaticos = new Map(
    nomes.map((f): [string, ArquivoEstatico] => [f, { corpo: readFileSync(new URL(f, pasta), "utf8"), tipo: tipoDoArquivo(f) }]),
  );
  return { html: readFileSync(new URL("index.html", pasta), "utf8"), estaticos };
}

/**
 * Responde um arquivo estático (CSS ou JS) pelo nome em :arquivo; 404 para o resto.
 *
 *   app.get("/painel-web/:arquivo", (c) => servirEstatico(c, paginas));
 */
export function servirEstatico(c: Context, paginas: PaginasPainel): Response {
  const f = paginas.estaticos.get(c.req.param("arquivo") ?? "");
  if (!f) return c.text("não encontrado", 404);
  return c.body(f.corpo, 200, { "Content-Type": f.tipo, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" });
}
