import type { Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco, type Conexao } from "../db/banco.js";
import { registrarAuditoria, type AcaoAdmin } from "../dominio/auditoria.js";
import { donoPrincipal } from "../dominio/equipe.js";
import { criarNegocioPeloAdmin, liberarEquipe, mudarSituacao, novosLinksDaDona } from "../dominio/plataforma.js";
import { ehUuid } from "../dominio/uuid.js";
import { linksProntos } from "../convite.js";
import { Email, lerCorpoJson, Nome, Telefone, telefoneOuErro } from "../painel/escrita/validacao.js";
import type { LoginLigado } from "../login/comum.js";
import type { ComAdmin, RotaDoAdmin } from "./comum.js";

/**
 * Console do admin: rotas que gravam. Cada uma grava a auditoria na mesma transação.
 *   POST /api/admin/<token>/negocios                 { nome, donaNome?, donaEmail?, donaTelefone? } → 201 { negocioId, links, convite }
 *   POST /api/admin/<token>/negocios/<id>/situacao   { situacao: "ativo" | "suspenso" }
 *   POST /api/admin/<token>/negocios/<id>/links      revoga os links da dona e gera novos → { links, convite }
 *   POST /api/admin/<token>/negocios/<id>/equipe     { liberada: boolean } → libera a tela Equipe para a dona
 * Os links aparecem só na resposta (o banco guarda o hash); o convite é um link wa.me com a mensagem pronta.
 */
const NovoNegocio = z.object({ nome: Nome, donaNome: Nome.optional(), donaEmail: Email.optional(), donaTelefone: Telefone.optional() });
const NovaSituacao = z.object({ situacao: z.enum(["ativo", "suspenso"]) });
const LiberacaoEquipe = z.object({ liberada: z.boolean() });

export interface OpcoesEscritaAdmin {
  publicUrl?: string;
  login?: LoginLigado;
}

/**
 * Registra as rotas que gravam do console do admin.
 *
 *   montarEscritaAdmin(app, banco, criarComAdmin(banco, log), { publicUrl: cfg.PUBLIC_URL, login });
 */
export function montarEscritaAdmin(app: Hono, banco: Banco, comAdmin: ComAdmin, opts: OpcoesEscritaAdmin = {}): void {
  app.post("/api/admin/:token/negocios", comAdmin(criarNegocioRota(banco, opts)));
  app.post("/api/admin/:token/negocios/:id/situacao", comAdmin(mudarSituacaoRota(banco)));
  app.post("/api/admin/:token/negocios/:id/links", comAdmin(novosLinksRota(banco, opts.publicUrl)));
  app.post("/api/admin/:token/negocios/:id/equipe", comAdmin(liberarEquipeRota(banco)));
}

function criarNegocioRota(banco: Banco, opts: OpcoesEscritaAdmin): RotaDoAdmin {
  return async (c, adminId) => {
    const b = await lerCorpoJson(c, NovoNegocio);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const fone = telefoneOuErro(b.valor.donaTelefone);
    if (!fone.ok) return c.json({ erro: fone.erro }, 400);
    const { nome, donaNome, donaEmail } = b.valor;
    const dona = { nome: donaNome, email: donaEmail, telefone: fone.valor ?? undefined };
    const porLogin = opts.login !== undefined && donaEmail !== undefined;
    const { negocio, tokens } = await transacao(banco, async (t) => {
      const r = await criarNegocioPeloAdmin(t, nome, dona, porLogin);
      await registrarAuditoria(t, { usuarioId: adminId, acao: "criar_negocio", negocioId: r.negocio.id, detalhe: nome });
      return r;
    });
    const quem = { negocio: nome, nome: donaNome ?? null, telefone: fone.valor, email: donaEmail, para: "dona" as const };
    return c.json({ negocioId: negocio.id, ...linksProntos(c, opts.publicUrl, tokens, quem) }, 201);
  };
}

/** Muda algo no negócio e grava a auditoria na mesma transação. False se o id não é de um negócio. */
async function mudarComAuditoria(
  banco: Banco,
  registro: { usuarioId: string; acao: AcaoAdmin; negocioId: string; detalhe: string },
  mudar: (t: Conexao) => Promise<boolean>,
): Promise<boolean> {
  if (!ehUuid(registro.negocioId)) return false;
  return transacao(banco, async (t) => {
    if (!(await mudar(t))) return false;
    await registrarAuditoria(t, registro);
    return true;
  });
}

const naoEncontrado = (id: string): { erro: string } => ({ erro: `Negócio não encontrado (recebi "${id}")` });

function mudarSituacaoRota(banco: Banco): RotaDoAdmin {
  return async (c, adminId) => {
    const id = c.req.param("id") ?? "";
    const b = await lerCorpoJson(c, NovaSituacao);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const { situacao } = b.valor;
    const registro = { usuarioId: adminId, acao: "mudar_situacao" as const, negocioId: id, detalhe: situacao };
    const achou = await mudarComAuditoria(banco, registro, (t) => mudarSituacao(t, id, situacao));
    return achou ? c.json({ situacao }) : c.json(naoEncontrado(id), 404);
  };
}

function liberarEquipeRota(banco: Banco): RotaDoAdmin {
  return async (c, adminId) => {
    const id = c.req.param("id") ?? "";
    const b = await lerCorpoJson(c, LiberacaoEquipe);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const { liberada } = b.valor;
    const registro = { usuarioId: adminId, acao: "liberar_equipe" as const, negocioId: id, detalhe: liberada ? "liberada" : "fechada" };
    const achou = await mudarComAuditoria(banco, registro, (t) => liberarEquipe(t, id, liberada));
    return achou ? c.json({ liberada }) : c.json(naoEncontrado(id), 404);
  };
}

function novosLinksRota(banco: Banco, publicUrl?: string): RotaDoAdmin {
  return async (c, adminId) => {
    const id = c.req.param("id") ?? "";
    if (!ehUuid(id)) return c.json(naoEncontrado(id), 404);
    const r = await transacao(banco, async (t) => {
      const tokens = await novosLinksDaDona(t, id);
      if (!tokens) return null;
      await registrarAuditoria(t, { usuarioId: adminId, acao: "novos_links_dona", negocioId: id });
      const neg = await t.query<{ nome: string | null }>("select nome from negocio where id = $1", [id]);
      return { tokens, nome: neg.rows[0]?.nome ?? "seu negócio", dona: await donoPrincipal(t, id) };
    });
    if (!r) return c.json({ erro: `Negócio sem dona ativa ou inexistente (recebi "${id}")` }, 404);
    const quem = { negocio: r.nome, nome: r.dona?.nome ?? null, telefone: r.dona?.telefone ?? null, para: "dona" as const };
    return c.json(linksProntos(c, publicUrl, r.tokens, quem));
  };
}
