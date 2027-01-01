import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Banco } from "../db/banco.js";
import { negociosDaPessoa, pessoaQueEntra } from "../dominio/identidade.js";
import type { Log } from "../log.js";
import { emitirCodigoOauth } from "../oauth/concessao.js";
import { lerPedidoAutorizacao, urlDeRetorno, type LeituraDoPedido } from "../oauth/autorizacao.js";
import { aplicarCabecalhosSeguros, CSP_PAGINA } from "../painel/comum.js";
import { CodigoDigitado, Email, lerCorpoJson, Uuid } from "../painel/escrita/validacao.js";
import { carregarPainelWeb, servirEstatico, type PaginasPainel } from "../painel/estaticos.js";
import { conferirCodigo } from "./codigo.js";
import { mesmaOrigem, type LoginLigado } from "./comum.js";
import { mandarCodigo, PEDIU_DEMAIS } from "./envio.js";
import { abrirSessaoLogin, encerrarSessaoLogin, pessoaLogada, sessaoNoNegocio } from "./sessao.js";

/**
 * Login por código no e-mail (fase 6d). A mesma página serve para abrir o painel e para autorizar um aplicativo.
 *   GET  /entrar                  a página (HTML; CSS e JS em /entrar-web/, sem build)
 *   GET  /oauth/autorizar?...     a mesma página, aberta pelo Claude ou ChatGPT; no fim pede a permissão
 *   GET  /api/entrar              quem entrou e os negócios dela → { email, negocios }, ou 401
 *   POST /api/entrar/codigo       { email } → { pedidoId } (igual para e-mail sem cadastro)
 *   POST /api/entrar/confirmar    { pedidoId, codigo } → põe o cookie
 *   POST /api/entrar/sair         encerra a sessão
 *   GET  /api/entrar/pedido?...   nome e destino do aplicativo, para a tela de permissão
 *   POST /api/entrar/autorizar?.. { negocioId, permitir } → { irPara }
 */
const PASTA_ENTRAR_WEB = new URL("../../entrar-web/", import.meta.url);

const PedidoCodigo = z.object({ email: Email });
const Confirmacao = z.object({ pedidoId: Uuid, codigo: CodigoDigitado });
const Permissao = z.object({ negocioId: Uuid, permitir: z.boolean() });

export const CODIGO_NAO_CONFERE = "Código errado ou vencido. Confira os números ou peça outro.";

export interface OpcoesRotaLogin {
  login: LoginLigado;
  log?: Log;
  paginas?: PaginasPainel;
}

type RotaDoLogin = (c: Context) => Promise<Response>;

/**
 * Registra a página e a API do login.
 *
 *   montarLogin(app, banco, { login: { correio, urlBase: "https://cad.exemplo" }, log });
 */
export function montarLogin(app: Hono, banco: Banco, { login, log, paginas }: OpcoesRotaLogin): void {
  const arquivos = paginas ?? carregarPainelWeb(PASTA_ENTRAR_WEB);
  const segura = criarRotaSegura(login, log);
  app.get("/entrar-web/:arquivo", (c) => servirEstatico(c, arquivos));
  app.get(
    "/entrar",
    segura(async (c) => paginaDoLogin(c, arquivos.html)),
  );
  app.get("/oauth/autorizar", segura(rotaPaginaAutorizar(banco, login, arquivos.html)));
  app.get("/api/entrar", segura(rotaQuemEntrou(banco, login)));
  app.post("/api/entrar/codigo", segura(rotaPedirCodigo(banco, login, log)));
  app.post("/api/entrar/confirmar", segura(rotaConfirmar(banco, login)));
  app.post(
    "/api/entrar/sair",
    segura(async (c) => {
      await encerrarSessaoLogin(c, banco, login.urlBase);
      return c.json({ ok: true });
    }),
  );
  app.get("/api/entrar/pedido", segura(rotaPedidoDoAplicativo(banco, login)));
  app.post("/api/entrar/autorizar", segura(rotaAutorizar(banco, login)));
}

/** Cabeçalhos de proteção, origem conferida no que grava, e erro inesperado vira 500 com mensagem simples. */
function criarRotaSegura(login: LoginLigado, log?: Log): (fn: RotaDoLogin) => RotaDoLogin {
  return (fn) => async (c) => {
    aplicarCabecalhosSeguros(c);
    if (c.req.method !== "GET" && !mesmaOrigem(c, login.urlBase)) return c.json({ erro: "Pedido vindo de outra página." }, 403);
    try {
      return await fn(c);
    } catch (e) {
      log?.("erro no login", { erro: e, caminho: c.req.path });
      return c.json({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
    }
  };
}

function paginaDoLogin(c: Context, html: string): Response | Promise<Response> {
  c.header("Content-Security-Policy", CSP_PAGINA);
  return c.html(html);
}

/** Pedido que não vale: o erro volta ao aplicativo, ou fica na nossa página se o endereço dele não é confiável. */
function rotaPaginaAutorizar(banco: Banco, login: LoginLigado, html: string): RotaDoLogin {
  return async (c) => {
    const leitura = await lerPedidoAutorizacao(banco, c.req.query(), login.urlBase);
    if (leitura.tipo === "devolver") return c.redirect(leitura.url);
    return paginaDoLogin(c, html); // "recusar" também: a página busca o motivo em /api/entrar/pedido
  };
}

function rotaQuemEntrou(banco: Banco, login: LoginLigado): RotaDoLogin {
  return async (c) => {
    const pessoa = await pessoaLogada(c, banco, login.urlBase);
    if (!pessoa) return c.json({ erro: "Entre com o seu e-mail." }, 401);
    return c.json({ email: pessoa.email, negocios: await negociosDaPessoa(banco, pessoa.usuarioId) });
  };
}

function rotaPedirCodigo(banco: Banco, login: LoginLigado, log?: Log): RotaDoLogin {
  return async (c) => {
    const b = await lerCorpoJson(c, PedidoCodigo);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const temCadastro = (await pessoaQueEntra(banco, b.valor.email)) !== null;
    const pedido = { email: b.valor.email, finalidade: "entrar" as const };
    const pedidoId = await mandarCodigo({ banco, correio: login.correio, log }, pedido, temCadastro);
    return pedidoId ? c.json({ pedidoId }) : c.json({ erro: PEDIU_DEMAIS }, 429);
  };
}

function rotaConfirmar(banco: Banco, login: LoginLigado): RotaDoLogin {
  return async (c) => {
    const b = await lerCorpoJson(c, Confirmacao);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const email = await conferirCodigo(banco, { ...b.valor, finalidade: "entrar" });
    const usuarioId = email ? await pessoaQueEntra(banco, email) : null;
    if (!usuarioId) return c.json({ erro: CODIGO_NAO_CONFERE }, 422);
    await abrirSessaoLogin(c, banco, usuarioId, login.urlBase);
    return c.json({ ok: true });
  };
}

function responderPedidoInvalido(c: Context, leitura: Exclude<LeituraDoPedido, { tipo: "valido" }>): Response {
  if (leitura.tipo === "recusar") return c.json({ erro: leitura.motivo }, 400);
  return c.json({ irPara: leitura.url });
}

function rotaPedidoDoAplicativo(banco: Banco, login: LoginLigado): RotaDoLogin {
  return async (c) => {
    const leitura = await lerPedidoAutorizacao(banco, c.req.query(), login.urlBase);
    if (leitura.tipo !== "valido") return responderPedidoInvalido(c, leitura);
    return c.json({ aplicativo: leitura.pedido.cliente.nome, destino: new URL(leitura.pedido.redirectUri).host });
  };
}

function rotaAutorizar(banco: Banco, login: LoginLigado): RotaDoLogin {
  return async (c) => {
    const b = await lerCorpoJson(c, Permissao);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const leitura = await lerPedidoAutorizacao(banco, c.req.query(), login.urlBase);
    if (leitura.tipo !== "valido") return responderPedidoInvalido(c, leitura);
    const { pedido } = leitura;
    if (!b.valor.permitir) return c.json({ irPara: urlDeRetorno(pedido, login.urlBase, { error: "access_denied" }) });
    const pessoa = await pessoaLogada(c, banco, login.urlBase);
    if (!pessoa) return c.json({ erro: "Entre com o seu e-mail." }, 401);
    const { negocioId } = b.valor;
    if (!(await sessaoNoNegocio(banco, pessoa.usuarioId, negocioId)))
      return c.json({ erro: "Você não está na equipe desse negócio." }, 403);
    const code = await emitirCodigoOauth(banco, pedido, { usuarioId: pessoa.usuarioId, negocioId });
    return c.json({ irPara: urlDeRetorno(pedido, login.urlBase, { code }) });
  };
}
