import type { Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco } from "../../db/banco.js";
import { emailDaPessoa, vincularEmail } from "../../dominio/identidade.js";
import { ehUuid } from "../../dominio/uuid.js";
import type { Log } from "../../log.js";
import { conferirCodigo } from "../../login/codigo.js";
import type { LoginLigado } from "../../login/comum.js";
import { mandarCodigo, PEDIU_DEMAIS } from "../../login/envio.js";
import { CODIGO_NAO_CONFERE } from "../../login/rota.js";
import { abrirSessaoLogin } from "../../login/sessao.js";
import { aplicativosConectados, desconectarAplicativo } from "../../oauth/concessao.js";
import type { ComNegocio, RotaComNegocio } from "../comum.js";
import { CodigoDigitado, Email, lerCorpoJson, Uuid } from "./validacao.js";

/**
 * Tela "Meu acesso" (fase 6d), para qualquer pessoa da equipe: passar do link secreto para o login, e ver os
 * aplicativos conectados. Só existe com o login ligado.
 *   GET    /api/painel/<token>/acesso                    { email, conector, aplicativos }
 *   POST   /api/painel/<token>/acesso/email              { email } → { pedidoId }, e o código vai por e-mail
 *   POST   /api/painel/<token>/acesso/email/confirmar    { pedidoId, codigo } → grava, já entra e diz { irPara }
 *   DELETE /api/painel/<token>/acesso/aplicativos/<id>   desliga o aplicativo na hora
 */
const PedidoEmail = z.object({ email: Email });
const ConfirmacaoEmail = z.object({ pedidoId: Uuid, codigo: CodigoDigitado });
const JA_TEM_EMAIL = "Você já tem um e-mail cadastrado.";

/**
 * Registra as rotas da tela "Meu acesso".
 *
 *   montarMeuAcesso(app, banco, comNegocio, { login, log });
 */
export function montarMeuAcesso(app: Hono, banco: Banco, comNegocio: ComNegocio, d: { login: LoginLigado; log?: Log }): void {
  app.get(
    "/api/painel/:token/acesso",
    comNegocio(async (c, neg, { usuarioId }) =>
      c.json({
        email: await emailDaPessoa(banco, usuarioId),
        conector: `${d.login.urlBase}/mcp`,
        aplicativos: await aplicativosConectados(banco, neg.id, usuarioId),
      }),
    ),
  );
  app.post("/api/painel/:token/acesso/email", comNegocio(rotaPedirCadastro(banco, d.login, d.log)));
  app.post("/api/painel/:token/acesso/email/confirmar", comNegocio(rotaConfirmarCadastro(banco, d.login)));
  app.delete("/api/painel/:token/acesso/aplicativos/:id", comNegocio(rotaDesconectar(banco)));
}

function rotaPedirCadastro(banco: Banco, login: LoginLigado, log?: Log): RotaComNegocio {
  return async (c, _neg, { usuarioId }) => {
    const b = await lerCorpoJson(c, PedidoEmail);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    if (await emailDaPessoa(banco, usuarioId)) return c.json({ erro: JA_TEM_EMAIL }, 409);
    const pedido = { email: b.valor.email, finalidade: "cadastrar" as const, usuarioId };
    const pedidoId = await mandarCodigo({ banco, correio: login.correio, log }, pedido, true);
    return pedidoId ? c.json({ pedidoId }) : c.json({ erro: PEDIU_DEMAIS }, 429);
  };
}

function rotaConfirmarCadastro(banco: Banco, login: LoginLigado): RotaComNegocio {
  return async (c, neg, { usuarioId }) => {
    const b = await lerCorpoJson(c, ConfirmacaoEmail);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const email = await conferirCodigo(banco, { ...b.valor, finalidade: "cadastrar", usuarioId });
    if (!email) return c.json({ erro: CODIGO_NAO_CONFERE }, 422);
    const pessoaId = await transacao(banco, (t) => vincularEmail(t, usuarioId, email));
    if (!pessoaId) return c.json({ erro: JA_TEM_EMAIL }, 409);
    await abrirSessaoLogin(c, banco, pessoaId, login.urlBase);
    return c.json({ irPara: `/painel/${neg.id}` });
  };
}

function rotaDesconectar(banco: Banco): RotaComNegocio {
  return async (c, neg, { usuarioId }) => {
    const id = c.req.param("id") ?? "";
    const desligou = ehUuid(id) && (await desconectarAplicativo(banco, neg.id, usuarioId, id));
    return desligou ? c.json({ ok: true }) : c.json({ erro: "Esse aplicativo já não está conectado." }, 404);
  };
}
