import { serve } from "@hono/node-server";
import { criarApp } from "./app.js";
import { configWhatsApp, lerConfig } from "./config.js";
import { criarBanco, migrar } from "./db/banco.js";
import { recuperarTravadas, Trabalhador } from "./fila.js";
import { criarProcessador } from "./processar.js";
import { ErroWhatsApp, MensageiroCloudApi } from "./whatsapp/mensageiro.js";

const log = (m: string, e?: unknown) => (e ? console.error(`[caderninho] ${m}`, e) : console.log(`[caderninho] ${m}`));

const cfg = lerConfig();
const wa = configWhatsApp(cfg);
const banco = criarBanco(cfg.DATABASE_URL);
await migrar(banco, log);

// Robô do WhatsApp: opcional. No piloto atual a entrada é pelo chat de IA (MCP).
let trabalhador: Trabalhador | null = null;
if (wa) {
  const recuperadas = await recuperarTravadas(banco);
  if (recuperadas) log(`${recuperadas} mensagem(ns) voltaram para a fila`);
  const whatsapp = new MensageiroCloudApi({ token: wa.token, phoneNumberId: wa.phoneNumberId, versao: cfg.GRAPH_API_VERSION });
  trabalhador = new Trabalhador(banco, criarProcessador({ banco, whatsapp, numerosPermitidos: cfg.NUMEROS_PERMITIDOS, log }), {
    log,
    ehTemporario: (e) => !(e instanceof ErroWhatsApp) || e.temporario,
  });
  trabalhador.iniciar();
  if (cfg.NUMEROS_PERMITIDOS.size === 0) log("atenção: NUMEROS_PERMITIDOS está vazio, o robô do WhatsApp não vai responder ninguém");
}

const app = criarApp({
  banco,
  publicUrl: cfg.PUBLIC_URL,
  whatsapp: wa ? { appSecret: wa.appSecret, verifyToken: wa.verifyToken, phoneNumberId: wa.phoneNumberId } : undefined,
  aoEnfileirar: () => trabalhador?.avisar(),
  log,
});

const servidor = serve({ fetch: app.fetch, port: cfg.PORT }, (i) =>
  log(`ouvindo na porta ${i.port} · MCP em /mcp/<token>${wa ? " · webhook do WhatsApp em /webhook" : ""}`),
);

async function desligar(sinal: string) {
  log(`${sinal}: desligando`);
  servidor.close();
  await trabalhador?.parar();
  await banco.end();
  process.exit(0);
}
process.on("SIGTERM", () => void desligar("SIGTERM"));
process.on("SIGINT", () => void desligar("SIGINT"));
