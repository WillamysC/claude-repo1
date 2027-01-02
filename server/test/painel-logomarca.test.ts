import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { adicionarMembro, criarUsuario, donoPrincipal } from "../src/dominio/equipe.js";
import { LOGOMARCA_MAX_BYTES, logomarcaDoNegocio, tipoDaImagem, versaoDaLogomarca } from "../src/dominio/logomarca.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { logomarcaOuErro } from "../src/painel/escrita/logomarca.js";
import type { ResumoPainel } from "../src/painel/resumo.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { exemploPng } from "./apoio/exemplos.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco });

const dataUrl = (b: Buffer): string => `data:image/png;base64,${b.toString("base64")}`;

/** Negócio com os endereços do painel da dona e de uma pessoa da equipe. */
async function preparar() {
  const neg = await criarNegocio(banco, "Sial Gourmet");
  const dona = (await donoPrincipal(banco, neg.id))!;
  const bia = await criarUsuario(banco, { nome: "Bia" });
  await adicionarMembro(banco, neg.id, bia.id, "membro", dona.id);
  const painelDe = async (usuarioId: string): Promise<string> =>
    `/api/painel/${await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30, usuarioId })}`;
  return { neg, daDona: await painelDe(dona.id), daBia: await painelDe(bia.id) };
}

const enviarLogo = (base: string, imagem: string) =>
  app.request(`${base}/logomarca`, { method: "PUT", body: JSON.stringify({ imagem }), headers: { "content-type": "application/json" } });
const versaoNoResumo = async (base: string) => ((await (await app.request(base)).json()) as ResumoPainel).negocio.logomarca;

describe("tipo da imagem", () => {
  it("reconhece PNG, JPEG e WebP pelos bytes; recusa o resto", () => {
    expect(tipoDaImagem(exemploPng())).toBe("image/png");
    expect(tipoDaImagem(Buffer.from("ffd8ffe000", "hex"))).toBe("image/jpeg");
    expect(tipoDaImagem(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(tipoDaImagem(Buffer.from("RIFF0000WAVE"))).toBeNull();
    expect(tipoDaImagem(Buffer.alloc(0))).toBeNull();
  });
  it("vale o conteúdo, não o tipo declarado: SVG disfarçado de PNG é recusado", () => {
    expect(logomarcaOuErro(dataUrl(exemploPng()))).toMatchObject({ ok: true, valor: { tipo: "image/png" } });
    expect(logomarcaOuErro(dataUrl(Buffer.from("<svg onload=alert(1)>")))).toMatchObject({ ok: false });
    expect(logomarcaOuErro("oi")).toEqual({ ok: false, erro: 'Imagem inválida (recebi "oi"; esperado PNG, JPEG ou WebP)' });
  });
});

describe("logomarca no painel", () => {
  it("a dona envia; a equipe vê a mesma imagem, que o navegador pode guardar", async () => {
    const { daDona, daBia } = await preparar();
    expect(await versaoNoResumo(daDona)).toBeNull();
    expect((await app.request(`${daDona}/logomarca`)).status).toBe(404);

    expect((await enviarLogo(daDona, dataUrl(exemploPng()))).status).toBe(200);
    const versao = await versaoNoResumo(daBia);
    expect(versao).toEqual(expect.any(String));
    const r = await app.request(`${daBia}/logomarca?v=${versao}`);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await r.arrayBuffer())).toEqual(exemploPng());
  });

  it("trocar muda a versão e não acumula; remover volta ao começo", async () => {
    const { neg, daDona } = await preparar();
    await enviarLogo(daDona, dataUrl(exemploPng()));
    const antes = await versaoDaLogomarca(banco, neg.id);
    await enviarLogo(daDona, dataUrl(exemploPng("outra")));
    expect(await versaoDaLogomarca(banco, neg.id)).not.toBe(antes);
    expect(await contarLinhas(banco, "logomarca")).toBe(1);
    expect((await app.request(`${daDona}/logomarca`, { method: "DELETE" })).status).toBe(200);
    expect(await versaoNoResumo(daDona)).toBeNull();
  });

  it("quem é da equipe não troca nem remove", async () => {
    const { neg, daDona, daBia } = await preparar();
    await enviarLogo(daDona, dataUrl(exemploPng()));
    expect((await enviarLogo(daBia, dataUrl(exemploPng("outra")))).status).toBe(403);
    expect((await app.request(`${daBia}/logomarca`, { method: "DELETE" })).status).toBe(403);
    expect((await logomarcaDoNegocio(banco, neg.id))?.imagem).toEqual(exemploPng());
  });

  it("recusa arquivo que não é imagem e imagem grande demais, sem gravar", async () => {
    const { daDona } = await preparar();
    expect((await enviarLogo(daDona, dataUrl(Buffer.from("texto")))).status).toBe(400);
    const grande = await enviarLogo(daDona, dataUrl(exemploPng("x".repeat(LOGOMARCA_MAX_BYTES + 1000))));
    expect(grande.status).toBe(400);
    expect(((await grande.json()) as { erro: string }).erro).toContain("grande demais");
    expect(await contarLinhas(banco, "logomarca")).toBe(0);
  });

  it("um negócio não vê a logomarca do outro", async () => {
    const a = await preparar();
    const b = await preparar();
    await enviarLogo(a.daDona, dataUrl(exemploPng()));
    expect(await versaoNoResumo(b.daDona)).toBeNull();
    expect((await app.request(`${b.daDona}/logomarca`)).status).toBe(404);
  });
});
