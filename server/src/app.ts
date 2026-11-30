import { Hono } from "hono";
import type { Banco } from "./db/banco.js";
import { enfileirar } from "./fila.js";
import { montarMcp } from "./mcp/rota.js";
import { montarPainel } from "./painel/rota.js";
import { assinaturaValida } from "./whatsapp/assinatura.js";
import { extrairMensagens } from "./whatsapp/webhook.js";

export interface DepsApp {
  banco: Banco;
  /** Endereço público (https://...), usado nos links que o conector entrega. */
  publicUrl?: string;
  /** Robô do WhatsApp; sem isto as rotas /webhook não existem. */
  whatsapp?: { appSecret: string; verifyToken: string; phoneNumberId: string };
  /** Chamado depois de gravar mensagens novas, para o trabalhador acordar na hora. */
  aoEnfileirar?: () => void;
  log?: (m: string, e?: unknown) => void;
}

export function criarApp(d: DepsApp) {
  // strict: false aceita os caminhos com ou sem barra no final (alguns clientes MCP acrescentam).
  const app = new Hono({ strict: false });

  // Uma linha de log por chamada (menos /ping), com o código do link mascarado.
  // Serve para ver no painel da hospedagem se o Claude/ChatGPT chegou a chamar o servidor.
  if (d.log)
    app.use("*", async (c, next) => {
      const ini = Date.now();
      await next();
      if (c.req.path === "/ping") return;
      const caminho = c.req.path.replace(/^\/mcp\/([^/]{4})[^/]*/, "/mcp/$1…");
      const quem = (c.req.header("user-agent") ?? "-").slice(0, 60);
      d.log!(`${c.req.method} ${caminho} → ${c.res.status} (${Date.now() - ini} ms) ${quem}`);
    });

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

  montarMcp(app, d.banco, { publicUrl: d.publicUrl, log: d.log });
  montarPainel(app, d.banco, d.log);

  const w = d.whatsapp;
  if (!w) return app;

  // Verificação feita pela Meta quando você cadastra a URL do webhook.
  app.get("/webhook", (c) => {
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token");
    const challenge = c.req.query("hub.challenge");
    if (mode === "subscribe" && token === w.verifyToken && challenge) return c.text(challenge);
    return c.text("token inválido", 403);
  });

  // Mensagens: valida a assinatura, grava e responde 200 rápido. O processamento é na fila.
  app.post("/webhook", async (c) => {
    const bruto = Buffer.from(await c.req.arrayBuffer());
    if (!assinaturaValida(bruto, c.req.header("x-hub-signature-256"), w.appSecret)) {
      d.log?.("webhook com assinatura inválida recusado");
      return c.text("assinatura inválida", 401);
    }
    let json: unknown;
    try {
      json = JSON.parse(bruto.toString("utf8"));
    } catch {
      return c.text("json inválido", 400);
    }
    const msgs = extrairMensagens(json, w.phoneNumberId);
    try {
      let novas = 0;
      for (const m of msgs) if (await enfileirar(d.banco, m)) novas++;
      if (novas) d.aoEnfileirar?.();
    } catch (e) {
      d.log?.("falha ao gravar mensagem; a Meta vai reenviar", e);
      return c.text("erro", 500);
    }
    return c.text("ok");
  });

  return app;
}
