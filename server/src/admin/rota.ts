import type { Hono } from "hono";
import { adminPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import { listarAuditoria } from "../dominio/auditoria.js";
import { listarEquipe, type Papel } from "../dominio/equipe.js";
import { acoesDoNegocio, listarNegociosAdmin, semanasDoNegocio, type AcaoNaSemana, type SemanaDoNegocio } from "../dominio/metricas.js";
import type { SituacaoNegocio } from "../dominio/negocio.js";
import { ehUuid } from "../dominio/uuid.js";
import type { Log } from "../log.js";
import type { LoginLigado } from "../login/comum.js";
import { aplicarCabecalhosSeguros, CSP_PAGINA } from "../painel/comum.js";
import { carregarPainelWeb, servirEstatico, type PaginasPainel } from "../painel/estaticos.js";
import { criarComAdmin } from "./comum.js";
import { montarEscritaAdmin } from "./escrita.js";

/**
 * Console do admin da plataforma (fase 6b). Link pessoal gerado por `npm run criar-admin`.
 *   GET /admin/<token>                    a página (HTML; CSS e JS em /admin-web/, sem build)
 *   GET /api/admin/<token>                negócios com o uso dos últimos 7 dias + últimas ações dos admins
 *   GET /api/admin/<token>/negocios/<id>  equipe e resumo por semana de um negócio (só contagens)
 * As rotas que gravam ficam em ./escrita.ts.
 */
const PASTA_ADMIN_WEB = new URL("../../admin-web/", import.meta.url);

const PAGINA_INVALIDA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caderninho · Admin</title></head><body style="font:16px system-ui,sans-serif;padding:32px 20px"><h1>Link de admin vencido ou inválido</h1>
<p>Gere outro com <code>npm run criar-admin</code>.</p></body></html>`;

/** O que o admin vê de um negócio: cadastro, equipe (sem e-mail) e contagens. Nada de cliente nem valor. */
export interface DetalheNegocioAdmin {
  negocio: { id: string; nome: string | null; situacao: SituacaoNegocio };
  equipe: { nome: string | null; telefone: string | null; papel: Papel; desde: Date }[];
  semanas: SemanaDoNegocio[];
  acoes: AcaoNaSemana[];
}

export interface OpcoesAdmin {
  publicUrl?: string;
  /** Com o login ligado, a dona cadastrada com e-mail não recebe link secreto. */
  login?: LoginLigado;
  log?: Log;
  paginas?: PaginasPainel;
}

/**
 * Registra a página, os estáticos e a API do console do admin.
 *
 *   montarAdmin(app, banco, { publicUrl: cfg.PUBLIC_URL, log });
 */
export function montarAdmin(app: Hono, banco: Banco, opts: OpcoesAdmin = {}): void {
  montarPagina(app, banco, opts.paginas ?? carregarPainelWeb(PASTA_ADMIN_WEB));
  const comAdmin = criarComAdmin(banco, opts.log);
  app.get(
    "/api/admin/:token",
    comAdmin(async (c) => c.json({ negocios: await listarNegociosAdmin(banco), auditoria: await listarAuditoria(banco, 30) })),
  );
  app.get(
    "/api/admin/:token/negocios/:id",
    comAdmin(async (c) => {
      const id = c.req.param("id") ?? "";
      const detalhe = ehUuid(id) ? await detalheDoNegocio(banco, id) : null;
      return detalhe ? c.json(detalhe) : c.json({ erro: `Negócio não encontrado (recebi "${id}")` }, 404);
    }),
  );
  montarEscritaAdmin(app, banco, comAdmin, opts);
}

async function detalheDoNegocio(banco: Banco, id: string): Promise<DetalheNegocioAdmin | null> {
  const r = await banco.query<DetalheNegocioAdmin["negocio"]>("select id, nome, situacao from negocio where id = $1", [id]);
  if (!r.rows[0]) return null;
  const equipe = (await listarEquipe(banco, id)).map((m) => ({
    nome: m.usuario.nome,
    telefone: m.usuario.telefone,
    papel: m.papel,
    desde: m.desde,
  }));
  return { negocio: r.rows[0], equipe, semanas: await semanasDoNegocio(banco, id), acoes: await acoesDoNegocio(banco, id) };
}

function montarPagina(app: Hono, banco: Banco, paginas: PaginasPainel): void {
  app.get("/admin-web/:arquivo", (c) => servirEstatico(c, paginas));
  app.get("/admin/:token", async (c) => {
    aplicarCabecalhosSeguros(c);
    c.header("Content-Security-Policy", CSP_PAGINA);
    const adminId = await adminPorToken(banco, c.req.param("token")).catch(() => null);
    return adminId ? c.html(paginas.html) : c.html(PAGINA_INVALIDA, 401);
  });
}
