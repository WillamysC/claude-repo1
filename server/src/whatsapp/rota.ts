import type { Context, Hono } from "hono";
import type { Banco } from "../db/banco.js";
import { enfileirar } from "../fila.js";
import type { Log } from "../log.js";
import { assinaturaValida } from "./assinatura.js";
import { extrairMensagens, type MensagemRecebida } from "./webhook.js";

export interface DepsWebhook {
  banco: Banco;
  appSecret: string;
  verifyToken: string;
  phoneNumberId: string;
  /** Chamado depois de gravar mensagens novas, para o trabalhador acordar na hora. */
  aoEnfileirar?: () => void;
  log?: Log;
}

/**
 * Rotas /webhook do robô do WhatsApp: verificação da Meta (GET) e mensagens (POST).
 *
 *   montarWebhook(app, { banco, appSecret, verifyToken, phoneNumberId, aoEnfileirar, log });
 */
export function montarWebhook(app: Hono, d: DepsWebhook): void {
  // Verificação feita pela Meta quando você cadastra a URL do webhook.
  app.get("/webhook", (c) => {
    const ok = c.req.query("hub.mode") === "subscribe" && c.req.query("hub.verify_token") === d.verifyToken;
    const challenge = c.req.query("hub.challenge");
    return ok && challenge ? c.text(challenge) : c.text("token inválido", 403);
  });
  // Mensagens: valida a assinatura, grava e responde 200 rápido. O processamento é na fila.
  app.post("/webhook", (c) => receberMensagens(c, d));
}

async function receberMensagens(c: Context, d: DepsWebhook): Promise<Response> {
  const bruto = Buffer.from(await c.req.arrayBuffer());
  if (!assinaturaValida(bruto, c.req.header("x-hub-signature-256"), d.appSecret)) {
    d.log?.("webhook com assinatura inválida recusado");
    return c.text("assinatura inválida", 401);
  }
  const json = lerJson(bruto);
  if (json === undefined) return c.text("json inválido", 400);
  try {
    await gravarNovas(d, extrairMensagens(json, d.phoneNumberId));
  } catch (e) {
    d.log?.("falha ao gravar mensagem; a Meta vai reenviar", { erro: e });
    return c.text("erro", 500);
  }
  return c.text("ok");
}

function lerJson(bruto: Buffer): unknown {
  try {
    return JSON.parse(bruto.toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}

async function gravarNovas(d: DepsWebhook, msgs: MensagemRecebida[]): Promise<void> {
  let novas = 0;
  for (const m of msgs) if (await enfileirar(d.banco, m)) novas++;
  if (novas) d.aoEnfileirar?.();
}
