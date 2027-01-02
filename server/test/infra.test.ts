import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { mascararCaminho } from "../src/app.js";
import { configWhatsApp, lerConfig } from "../src/config.js";
import type { Banco } from "../src/db/banco.js";
import { esperaAntesDeRepetir, Trabalhador } from "../src/fila.js";
import { criarLogJson, serializarErro } from "../src/log.js";
import { erroJsonRpc, urlBaseDaRequisicao } from "../src/mcp/rota.js";
import { carregarPainelWeb } from "../src/painel/estaticos.js";
import { respostaFase0, TEXTO_BOAS_VINDAS } from "../src/processar.js";
import { MensageiroCloudApi, ErroWhatsApp } from "../src/whatsapp/mensageiro.js";
import { converterMensagem, type BaseMensagem } from "../src/whatsapp/webhook.js";
import { GraphApiFalsa, SaidaLogFalsa } from "./apoio/falsos.js";

describe("log JSON", () => {
  it("uma linha JSON por evento; erro vira objeto e nível 'erro'", () => {
    const saida = new SaidaLogFalsa();
    const log = criarLogJson(saida, () => new Date("2026-11-21T12:00:00Z"));
    log("ouvindo", { porta: 3000 });
    log("falhou", { erro: new TypeError("x") });
    expect(saida.linhas.every((l) => l.endsWith("\n"))).toBe(true);
    expect(saida.objetos[0]).toEqual({ hora: "2026-11-21T12:00:00.000Z", nivel: "info", mensagem: "ouvindo", porta: 3000 });
    expect(saida.objetos[1]).toMatchObject({ nivel: "erro", erro: { nome: "TypeError", mensagem: "x" } });
  });
  it("valor que não é Error também é registrado", () => {
    expect(serializarErro("tempo esgotado")).toEqual({ nome: "valor", mensagem: "tempo esgotado" });
  });
  it("esconde o código secreto de qualquer link (regressão: o do painel aparecia inteiro)", () => {
    expect(mascararCaminho("/mcp/AbCdEfGhIjKl")).toBe("/mcp/AbCd…");
    expect(mascararCaminho("/painel/AbCdEfGhIjKl")).toBe("/painel/AbCd…");
    expect(mascararCaminho("/api/painel/AbCdEfGhIjKl/clientes/1")).toBe("/api/painel/AbCd…/clientes/1");
    expect(mascararCaminho("/admin/AbCdEfGhIjKl")).toBe("/admin/AbCd…");
    expect(mascararCaminho("/api/admin/AbCdEfGhIjKl/negocios")).toBe("/api/admin/AbCd…/negocios");
    expect(mascararCaminho("/saude")).toBe("/saude");
  });
});

describe("configuração", () => {
  const base = { DATABASE_URL: "postgres://x" };
  it("robô do WhatsApp desligado sem nenhuma variável", () => {
    expect(configWhatsApp(lerConfig(base))).toBeNull();
  });
  it("faltando parte, o erro diz quais (sem mostrar valores)", () => {
    const cfg = lerConfig({ ...base, WHATSAPP_TOKEN: "segredo", WHATSAPP_APP_SECRET: "outro" });
    expect(() => configWhatsApp(cfg)).toThrow("faltam WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN");
    expect(() => configWhatsApp(cfg)).not.toThrow(/segredo/);
  });
  it("variável inválida aparece na mensagem", () => {
    expect(() => lerConfig({})).toThrow(/DATABASE_URL/);
    expect(lerConfig({ ...base, NUMEROS_PERMITIDOS: "+55 81 9999-1234, ," }).NUMEROS_PERMITIDOS).toEqual(new Set(["558199991234"]));
  });
});

describe("MCP: requisição", () => {
  it("endereço público: PUBLIC_URL, senão o que o proxy informa", () => {
    expect(urlBaseDaRequisicao("https://cad.exemplo/", "http://interno:3000/mcp/t", {})).toBe("https://cad.exemplo");
    expect(urlBaseDaRequisicao(undefined, "http://interno:3000/mcp/t", { proto: "https, http", host: "cad.app" })).toBe("https://cad.app");
    expect(urlBaseDaRequisicao(undefined, "http://interno:3000/mcp/t", {})).toBe("http://interno:3000");
  });
  it("erro JSON-RPC sem id", () => {
    expect(erroJsonRpc(-32001, "x")).toEqual({ jsonrpc: "2.0", error: { code: -32001, message: "x" }, id: null });
  });
});

describe("robô do WhatsApp", () => {
  const base: BaseMensagem = { waMessageId: "w1", de: "5581", recebidaEm: new Date(0) };
  it("converte cada tipo de mensagem da Meta", () => {
    const m = { from: "5581", id: "w1", timestamp: "0" };
    expect(converterMensagem({ ...m, type: "button", button: { text: "Sim", payload: "ok" } }, base)).toMatchObject({
      tipo: "botao",
      conteudo: "ok",
    });
    expect(converterMensagem({ ...m, type: "image" }, base)).toMatchObject({ tipo: "outro" });
  });
  it("respostas da fase 0", () => {
    expect(respostaFase0({ tipo: "texto", conteudo: "oi" }, true)).toBe(TEXTO_BOAS_VINDAS);
    expect(respostaFase0({ tipo: "audio", conteudo: null }, false)).toMatch(/áudio/);
    expect(respostaFase0({ tipo: "outro", conteudo: null }, false)).toBe("Por enquanto eu entendo só texto. 🙂");
  });
  it("espera crescente entre tentativas", () => {
    expect([1, 2, 3].map(esperaAntesDeRepetir)).toEqual([10, 40, 160]);
  });
  it("Cloud API: envia e devolve o id; erro guarda status e diz se é temporário", async () => {
    const ok = new GraphApiFalsa(200, { messages: [{ id: "wamid.X" }] });
    const m = new MensageiroCloudApi({ token: "t", phoneNumberId: "PN", versao: "v21.0", fetch: ok.fetch });
    expect(await m.enviarTexto("5581", "oi")).toBe("wamid.X");
    expect(ok.pedidos[0]).toMatchObject({
      url: "https://graph.facebook.com/v21.0/PN/messages",
      corpo: { to: "5581", text: { body: "oi" } },
    });
    const fora = new GraphApiFalsa(503, { error: { message: "indisponível" } });
    const erro = await new MensageiroCloudApi({ token: "t", phoneNumberId: "PN", versao: "v21.0", fetch: fora.fetch })
      .marcarLida("w")
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroWhatsApp);
    expect((erro as ErroWhatsApp).message).toBe("Cloud API 503: indisponível");
    expect((erro as ErroWhatsApp).temporario).toBe(true);
  });
});

/** Banco que nunca tem mensagem pendente: o trabalhador só dorme e acorda. */
class BancoSemMensagens implements Banco {
  async query<T>(): Promise<{ rows: T[]; rowCount: number }> {
    return { rows: [], rowCount: 0 };
  }
  reservar(): never {
    throw new Error("BancoSemMensagens não abre transação");
  }
  async encerrar(): Promise<void> {}
}

describe("trabalhador da fila", () => {
  it("não acumula ouvintes enquanto espera (regressão: 1 ouvinte a mais por volta ocioso)", async () => {
    const t = new Trabalhador(new BancoSemMensagens(), async () => {}, { intervaloMs: 1 });
    t.iniciar();
    await new Promise((r) => setTimeout(r, 60));
    // Campo privado lido só aqui, para medir o vazamento.
    const sinal = (t as unknown as { sinal: EventEmitter }).sinal;
    expect(sinal.listenerCount("acorda")).toBeLessThanOrEqual(1);
    await t.parar();
  });
});

describe("estáticos do painel", () => {
  it("carrega só css/js com nome simples, além do index.html", () => {
    const p = carregarPainelWeb(new URL("../painel-web/", import.meta.url));
    expect(p.html).toContain("<title>Caderninho</title>");
    expect([...p.estaticos.keys()].sort()).toEqual([
      "acesso.js",
      "acoes.js",
      "ajustes.js",
      "app.js",
      "comprovante.js",
      "equipe.js",
      "logomarca.js",
      "painel.css",
      "telas.js",
      "util.js",
    ]);
    expect(p.estaticos.get("painel.css")!.tipo).toMatch(/text\/css/);
  });
});
