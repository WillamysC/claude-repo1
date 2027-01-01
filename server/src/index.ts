import { serve } from "@hono/node-server";
import { criarApp } from "./app.js";
import { configLogin, configWhatsApp, lerConfig, type Config, type ConfigWhatsApp } from "./config.js";
import { CorreioResend } from "./correio/correio.js";
import { criarBanco, migrar, type Banco } from "./db/banco.js";
import { recuperarTravadas, Trabalhador } from "./fila.js";
import { criarLogJson, type Log } from "./log.js";
import { criarProcessador } from "./processar.js";
import { ErroWhatsApp, MensageiroCloudApi } from "./whatsapp/mensageiro.js";

/** Composição: o único lugar que lê o ambiente e cria as dependências de verdade. */

const log = criarLogJson();
const cfg = lerConfig();
const wa = configWhatsApp(cfg);
const login = configLogin(cfg);
const banco = criarBanco(cfg.DATABASE_URL, { ca: cfg.DATABASE_SSL_CA });
await migrar(banco, (m) => log(m));

/** Robô do WhatsApp: opcional. No piloto atual a entrada é pelo chat de IA (MCP). */
async function iniciarRobo(banco: Banco, cfg: Config, wa: ConfigWhatsApp, log: Log): Promise<Trabalhador> {
  const recuperadas = await recuperarTravadas(banco);
  if (recuperadas) log("mensagens voltaram para a fila", { quantidade: recuperadas });
  const whatsapp = new MensageiroCloudApi({ token: wa.token, phoneNumberId: wa.phoneNumberId, versao: cfg.GRAPH_API_VERSION });
  const processador = criarProcessador({ banco, whatsapp, numerosPermitidos: cfg.NUMEROS_PERMITIDOS, log });
  const trabalhador = new Trabalhador(banco, processador, { log, ehTemporario: (e) => !(e instanceof ErroWhatsApp) || e.temporario });
  trabalhador.iniciar();
  if (cfg.NUMEROS_PERMITIDOS.size === 0) log("atenção: NUMEROS_PERMITIDOS está vazio, o robô do WhatsApp não vai responder ninguém");
  return trabalhador;
}

const trabalhador = wa ? await iniciarRobo(banco, cfg, wa, log) : null;

const app = criarApp({
  banco,
  publicUrl: cfg.PUBLIC_URL,
  login: login ? { correio: new CorreioResend(login), urlBase: login.urlBase } : undefined,
  whatsapp: wa ? { appSecret: wa.appSecret, verifyToken: wa.verifyToken, phoneNumberId: wa.phoneNumberId } : undefined,
  aoEnfileirar: () => trabalhador?.avisar(),
  log,
});

const servidor = serve({ fetch: app.fetch, port: cfg.PORT }, (i) =>
  log(
    `ouvindo · MCP em /mcp/<token>${login ? " · login em /entrar e OAuth em /mcp" : ""}${wa ? " · webhook do WhatsApp em /webhook" : ""}`,
    { porta: i.port },
  ),
);

async function desligar(sinal: string): Promise<void> {
  log(`${sinal}: desligando`);
  servidor.close();
  await trabalhador?.parar();
  await banco.encerrar();
  process.exit(0);
}
process.on("SIGTERM", () => void desligar("SIGTERM"));
process.on("SIGINT", () => void desligar("SIGINT"));
