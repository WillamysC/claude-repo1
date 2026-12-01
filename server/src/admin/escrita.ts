import type { Context, Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco } from "../db/banco.js";
import { registrarAuditoria } from "../dominio/auditoria.js";
import { donoPrincipal } from "../dominio/equipe.js";
import { criarNegocioPeloAdmin, mudarSituacao, novosLinksDaDona, textoConviteDona, type TokensDaDona } from "../dominio/plataforma.js";
import { linkWhatsApp } from "../dominio/relatorios.js";
import { ehUuid } from "../dominio/uuid.js";
import { urlBaseDaRequisicao } from "../mcp/rota.js";
import { lerCorpoJson, Nome, Telefone, telefoneOuErro } from "../painel/escrita/validacao.js";
import type { ComAdmin, RotaDoAdmin } from "./comum.js";

/**
 * Console do admin: rotas que gravam. Cada uma grava a auditoria na mesma transação.
 *   POST /api/admin/<token>/negocios                 { nome, donaNome?, donaTelefone? } → 201 { negocioId, links, convite }
 *   POST /api/admin/<token>/negocios/<id>/situacao   { situacao: "ativo" | "suspenso" }
 *   POST /api/admin/<token>/negocios/<id>/links      revoga os links da dona e gera novos → { links, convite }
 * Os links aparecem só na resposta (o banco guarda o hash); o convite é um link wa.me com a mensagem pronta.
 */
const NovoNegocio = z.object({ nome: Nome, donaNome: Nome.optional(), donaTelefone: Telefone.optional() });
const NovaSituacao = z.object({ situacao: z.enum(["ativo", "suspenso"]) });

interface LinksProntos {
  links: { mcp: string; painel: string };
  convite: string;
}

/** Para quem vai o convite: nome do negócio, da dona e o celular dela (se houver). */
/**
 * Registra as rotas que gravam do console do admin.
 *
 *   montarEscritaAdmin(app, banco, criarComAdmin(banco, log), cfg.PUBLIC_URL);
 */
export function montarEscritaAdmin(app: Hono, banco: Banco, comAdmin: ComAdmin, publicUrl?: string): void {
  app.post("/api/admin/:token/negocios", comAdmin(criarNegocioRota(banco, publicUrl)));
  app.post("/api/admin/:token/negocios/:id/situacao", comAdmin(mudarSituacaoRota(banco)));
  app.post("/api/admin/:token/negocios/:id/links", comAdmin(novosLinksRota(banco, publicUrl)));
}

/**
 * Endereços completos e o convite pelo WhatsApp (para o número da dona, se houver).
 *
 *   linksProntos(c, undefined, tokens, { negocio: "Dudus", dona: "Lúcia", telefone: null })
 */
export function linksProntos(c: Context, publicUrl: string | undefined, t: TokensDaDona, quem: ConviteDe): LinksProntos {
  const base = urlBaseDaRequisicao(publicUrl, c.req.url, { proto: c.req.header("x-forwarded-proto"), host: c.req.header("host") });
  const links = { mcp: `${base}/mcp/${t.mcp}`, painel: `${base}/painel/${t.painel}` };
  return { links, convite: linkWhatsApp(quem.telefone, textoConviteDona(quem.negocio, quem.dona, links)) };
}

interface ConviteDe {
  negocio: string;
  dona: string | null;
  telefone: string | null;
}

function criarNegocioRota(banco: Banco, publicUrl?: string): RotaDoAdmin {
  return async (c, adminId) => {
    const b = await lerCorpoJson(c, NovoNegocio);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const fone = telefoneOuErro(b.valor.donaTelefone);
    if (!fone.ok) return c.json({ erro: fone.erro }, 400);
    const { negocio, tokens } = await transacao(banco, async (t) => {
      const r = await criarNegocioPeloAdmin(t, b.valor.nome, { nome: b.valor.donaNome, telefone: fone.valor ?? undefined });
      await registrarAuditoria(t, { usuarioId: adminId, acao: "criar_negocio", negocioId: r.negocio.id, detalhe: b.valor.nome });
      return r;
    });
    const quem = { negocio: b.valor.nome, dona: b.valor.donaNome ?? null, telefone: fone.valor };
    return c.json({ negocioId: negocio.id, ...linksProntos(c, publicUrl, tokens, quem) }, 201);
  };
}

function mudarSituacaoRota(banco: Banco): RotaDoAdmin {
  return async (c, adminId) => {
    const id = c.req.param("id") ?? "";
    const b = await lerCorpoJson(c, NovaSituacao);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const achou = await transacao(banco, async (t) => {
      if (!ehUuid(id) || !(await mudarSituacao(t, id, b.valor.situacao))) return false;
      await registrarAuditoria(t, { usuarioId: adminId, acao: "mudar_situacao", negocioId: id, detalhe: b.valor.situacao });
      return true;
    });
    return achou ? c.json({ situacao: b.valor.situacao }) : c.json({ erro: `Negócio não encontrado (recebi "${id}")` }, 404);
  };
}

function novosLinksRota(banco: Banco, publicUrl?: string): RotaDoAdmin {
  return async (c, adminId) => {
    const id = c.req.param("id") ?? "";
    if (!ehUuid(id)) return c.json({ erro: `Negócio não encontrado (recebi "${id}")` }, 404);
    const r = await transacao(banco, async (t) => {
      const tokens = await novosLinksDaDona(t, id);
      if (!tokens) return null;
      await registrarAuditoria(t, { usuarioId: adminId, acao: "novos_links_dona", negocioId: id });
      const neg = await t.query<{ nome: string | null }>("select nome from negocio where id = $1", [id]);
      return { tokens, nome: neg.rows[0]?.nome ?? "seu negócio", dona: await donoPrincipal(t, id) };
    });
    if (!r) return c.json({ erro: `Negócio sem dona ativa ou inexistente (recebi "${id}")` }, 404);
    const quem = { negocio: r.nome, dona: r.dona?.nome ?? null, telefone: r.dona?.telefone ?? null };
    return c.json(linksProntos(c, publicUrl, r.tokens, quem));
  };
}
