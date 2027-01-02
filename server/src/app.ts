import { Hono, type MiddlewareHandler } from "hono";
import type { Banco } from "./db/banco.js";
import type { Log } from "./log.js";
import { montarAdmin } from "./admin/rota.js";
import { montarInicio } from "./inicio.js";
import { levarAoEnderecoOficial, type LoginLigado } from "./login/comum.js";
import { montarLogin } from "./login/rota.js";
import { montarMcp } from "./mcp/rota.js";
import { montarOauth } from "./oauth/rota.js";
import { montarPainel } from "./painel/rota.js";
import { montarWebhook } from "./whatsapp/rota.js";

export interface DepsApp {
  banco: Banco;
  /** Endereço público (https://...), usado nos links que o conector entrega. */
  publicUrl?: string;
  /** Login por e-mail e OAuth; sem isto, só os links secretos funcionam. */
  login?: LoginLigado;
  /** Robô do WhatsApp; sem isto as rotas /webhook não existem. */
  whatsapp?: { appSecret: string; verifyToken: string; phoneNumberId: string };
  /** Chamado depois de gravar mensagens novas, para o trabalhador acordar na hora. */
  aoEnfileirar?: () => void;
  log?: Log;
}

/**
 * Esconde o código secreto do link nos logs: "/mcp/AbCdEfGh..." → "/mcp/AbCd…".
 *
 *   mascararCaminho("/painel/AbCdEfGhIj/x") // "/painel/AbCd…/x"
 */
export function mascararCaminho(caminho: string): string {
  return caminho.replace(/^\/(mcp|painel|admin|api\/painel|api\/admin)\/([^/]{4})[^/]*/, "/$1/$2…");
}

/**
 * Uma linha de log por chamada (menos /ping), com o código do link mascarado.
 * Serve para ver no painel da hospedagem se o Claude/ChatGPT chegou a chamar o servidor.
 */
function logDeRequisicao(log: Log): MiddlewareHandler {
  return async (c, next) => {
    const inicio = Date.now();
    await next();
    if (c.req.path === "/ping") return;
    log("requisição", {
      metodo: c.req.method,
      caminho: mascararCaminho(c.req.path),
      status: c.res.status,
      duracaoMs: Date.now() - inicio,
      agente: (c.req.header("user-agent") ?? "-").slice(0, 60),
    });
  };
}

/**
 * Monta o servidor HTTP: saúde, conector MCP, painel, console do admin, login com OAuth (se configurado) e (se configurado) o webhook do WhatsApp.
 *
 *   const app = criarApp({ banco, publicUrl: cfg.PUBLIC_URL, log: criarLogJson() });
 */
export function criarApp(d: DepsApp): Hono {
  // strict: false aceita os caminhos com ou sem barra no final (alguns clientes MCP acrescentam).
  const app = new Hono({ strict: false });
  if (d.log) app.use("*", logDeRequisicao(d.log));

  if (d.login) app.use("*", levarAoEnderecoOficial(d.login.urlBase));

  // Para verificação de saúde e "mantenha acordado": não toca no banco, então não acorda o Neon.
  app.get("/ping", (c) => c.text("ok"));
  app.get("/saude", async (c) => {
    try {
      await d.banco.query("select 1");
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  montarMcp(app, d.banco, { publicUrl: d.publicUrl, login: d.login, log: d.log });
  montarPainel(app, d.banco, { log: d.log, publicUrl: d.publicUrl, login: d.login });
  montarAdmin(app, d.banco, { publicUrl: d.publicUrl, login: d.login, log: d.log });
  if (d.login) {
    montarInicio(app);
    montarLogin(app, d.banco, { login: d.login, log: d.log });
    montarOauth(app, d.banco, d.login.urlBase);
  }
  if (d.whatsapp) montarWebhook(app, { banco: d.banco, ...d.whatsapp, aoEnfileirar: d.aoEnfileirar, log: d.log });
  return app;
}
