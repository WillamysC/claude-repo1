import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Sessao } from "../../acesso.js";
import { linksProntos } from "../../convite.js";
import { transacao, type Banco, type Conexao } from "../../db/banco.js";
import { entrarNaEquipe, listarEquipe, mudarPapel, removerMembro, type MembroDaEquipe, type Papel } from "../../dominio/equipe.js";
import { novosLinksDaPessoa, type TokensDaPessoa } from "../../dominio/plataforma.js";
import { ehUuid } from "../../dominio/uuid.js";
import type { ComNegocio, RotaComNegocio } from "../comum.js";
import { vocePainel } from "../papel.js";
import { lerCorpoJson, Nome, Telefone, telefoneOuErro } from "./validacao.js";

/**
 * Tela Equipe do painel (fase 6c): só a dona, e só depois que o admin liberou a tela para o negócio.
 *   GET    /api/painel/<token>/equipe               pessoas da equipe, com papel e último uso
 *   POST   /api/painel/<token>/equipe               { nome, telefone?, papel } → 201 { usuarioId, links, convite }
 *   PATCH  /api/painel/<token>/equipe/<id>          { papel }
 *   DELETE /api/painel/<token>/equipe/<id>          tira da equipe (os links dela param na hora)
 *   POST   /api/painel/<token>/equipe/<id>/links    revoga os links da pessoa e gera novos → { links, convite }
 * A última dona não sai nem vira membro (gatilho membro_mantem_dono): a resposta é 422 com a explicação.
 */
const Pessoa = z.object({ nome: Nome, telefone: Telefone.optional(), papel: z.enum(["dono", "membro"]) });
const NovoPapel = z.object({ papel: z.enum(["dono", "membro"]) });

const SEM_DONA = "O negócio ficaria sem dona. Passe outra pessoa para dona antes.";

export interface PessoaDaEquipePainel {
  id: string;
  nome: string | null;
  telefone: string | null;
  papel: Papel;
  desde: Date;
  ultimoUso: Date | null;
  voce: boolean;
}

/**
 * Uma pessoa da equipe no formato do painel (sem e-mail).
 *
 *   pessoaDoPainel(membro, sessao.usuarioId) // { id, nome: "Bia", papel: "membro", voce: false, ... }
 */
export function pessoaDoPainel(m: MembroDaEquipe, usuarioDaSessao: string): PessoaDaEquipePainel {
  const { id, nome, telefone } = m.usuario;
  return { id, nome, telefone, papel: m.papel, desde: m.desde, ultimoUso: m.ultimoUso, voce: id === usuarioDaSessao };
}

/**
 * Registra as rotas da tela Equipe.
 *
 *   montarEquipe(app, banco, comNegocio, cfg.PUBLIC_URL);
 */
export function montarEquipe(app: Hono, banco: Banco, comNegocio: ComNegocio, publicUrl?: string): void {
  const daDona = (fn: RotaComNegocio): ReturnType<ComNegocio> => comNegocio(soDaDona(fn));
  app.get(
    "/api/painel/:token/equipe",
    daDona(async (c, neg, sessao) => {
      const equipe = await listarEquipe(banco, neg.id);
      return c.json({ pessoas: equipe.map((m) => pessoaDoPainel(m, sessao.usuarioId)) });
    }),
  );
  app.post("/api/painel/:token/equipe", daDona(rotaConvidar(banco, publicUrl)));
  app.patch("/api/painel/:token/equipe/:id", daDona(rotaMudarPapel(banco)));
  app.delete("/api/painel/:token/equipe/:id", daDona(rotaRemover(banco)));
  app.post("/api/painel/:token/equipe/:id/links", daDona(rotaNovosLinks(banco, publicUrl)));
}

function soDaDona(fn: RotaComNegocio): RotaComNegocio {
  return async (c, neg, sessao) => {
    if (!vocePainel(sessao).gerirEquipe) return c.json({ erro: "Só a dona gerencia a equipe, e a tela precisa estar liberada." }, 403);
    return fn(c, neg, sessao);
  };
}

/** Roda a mudança na equipe; a recusa do gatilho da última dona vira 422 com texto para a dona. */
async function mudarEquipe(c: Context, banco: Banco, mudar: (t: Conexao) => Promise<boolean>): Promise<Response> {
  try {
    const achou = await transacao(banco, mudar);
    return achou ? c.json({ ok: true }) : c.json({ erro: "Essa pessoa não está na equipe." }, 404);
  } catch (e) {
    if (e instanceof Error && /ficaria sem dono/.test(e.message)) return c.json({ erro: SEM_DONA, motivo: "sem_dona" }, 422);
    throw e;
  }
}

function idDaPessoa(c: Context): string | null {
  const id = c.req.param("id") ?? "";
  return ehUuid(id) ? id : null;
}

function rotaConvidar(banco: Banco, publicUrl?: string): RotaComNegocio {
  return async (c, neg, sessao) => {
    const b = await lerCorpoJson(c, Pessoa);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const fone = telefoneOuErro(b.valor.telefone);
    if (!fone.ok) return c.json({ erro: fone.erro }, 400);
    const { pessoa, tokens } = await transacao(banco, async (t) => {
      const pessoa = await entrarNaEquipe(
        t,
        neg.id,
        { nome: b.valor.nome, telefone: fone.valor ?? undefined },
        b.valor.papel,
        sessao.usuarioId,
      );
      return { pessoa, tokens: await novosLinksDaPessoa(t, neg.id, pessoa.id, "convite da dona") };
    });
    const prontos = conviteDaEquipe(c, publicUrl, tokens, sessao, { nome: pessoa.nome, telefone: pessoa.telefone });
    return c.json({ usuarioId: pessoa.id, ...prontos }, 201);
  };
}

function conviteDaEquipe(
  c: Context,
  publicUrl: string | undefined,
  tokens: TokensDaPessoa,
  sessao: Sessao,
  pessoa: { nome: string | null; telefone: string | null },
): ReturnType<typeof linksProntos> {
  return linksProntos(c, publicUrl, tokens, { negocio: sessao.negocio.nome ?? "nosso caderno", ...pessoa, para: "equipe" });
}

function rotaMudarPapel(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const id = idDaPessoa(c);
    const b = await lerCorpoJson(c, NovoPapel);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    if (!id) return c.json({ erro: "Essa pessoa não está na equipe." }, 404);
    return mudarEquipe(c, banco, (t) => mudarPapel(t, neg.id, id, b.valor.papel));
  };
}

function rotaRemover(banco: Banco): RotaComNegocio {
  return async (c, neg, sessao) => {
    const id = idDaPessoa(c);
    if (!id) return c.json({ erro: "Essa pessoa não está na equipe." }, 404);
    if (id === sessao.usuarioId) return c.json({ erro: "Você não pode se tirar da equipe por aqui.", motivo: "voce" }, 422);
    return mudarEquipe(c, banco, (t) => removerMembro(t, neg.id, id));
  };
}

function rotaNovosLinks(banco: Banco, publicUrl?: string): RotaComNegocio {
  return async (c, neg, sessao) => {
    const id = idDaPessoa(c);
    const pessoa = id ? (await listarEquipe(banco, neg.id)).find((m) => m.usuario.id === id) : undefined;
    if (!pessoa) return c.json({ erro: "Essa pessoa não está na equipe." }, 404);
    const tokens = await transacao(banco, (t) => novosLinksDaPessoa(t, neg.id, pessoa.usuario.id, "pela dona"));
    return c.json(conviteDaEquipe(c, publicUrl, tokens, sessao, pessoa.usuario));
  };
}
