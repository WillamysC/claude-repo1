import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { naoAnotado, responderTexto } from "../src/mcp/ferramentas/comum.js";
import { medirUso, resultadoFerramenta, resultadoHttp } from "../src/uso.js";
import { criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco });

describe("registro de uso do piloto", () => {
  it("registra ações do chat e do painel com o resultado, sem conteúdo", async () => {
    const n = await criarNegocio(banco, "Sial Gourmet");
    const t = new StreamableHTTPClientTransport(new URL(`http://x/mcp/${await criarAcesso(banco, n.id)}`), {
      fetch: async (u, i) => app.request(u.toString(), i),
    });
    const cli = new Client({ name: "t", version: "1" });
    await cli.connect(t);
    await cli.callTool({ name: "salvar_produto", arguments: { nome: "Bolo", preco: 8 } });
    await cli.callTool({ name: "registrar_venda", arguments: { cliente: "Ana Segredo", itens: [{ produto: "Bolo", quantidade: 1 }] } }); // recusa: cliente nova
    await cli.callTool({
      name: "registrar_venda",
      arguments: { cliente: "Ana Segredo", cliente_novo: true, itens: [{ produto: "Bolo", quantidade: 1 }] },
    });
    await cli.callTool({ name: "registrar_venda", arguments: { cliente: "Ana", itens: [{ produto: "Bolo", quantidade: -1 }] } }); // dados inválidos

    const painel = await criarAcesso(banco, n.id, { escopo: "painel", validadeDias: 30 });
    await app.request(`/api/painel/${painel}`);
    await app.request(`/api/painel/${painel}/desfazer`, { method: "POST" });
    await app.request(`/api/painel/${painel}/desfazer`, { method: "POST" }); // nada mais para desfazer

    const r = await banco.query("select canal, acao, resultado from uso where negocio_id = $1 order by id", [n.id]);
    expect(r.rows).toEqual([
      { canal: "mcp", acao: "salvar_produto", resultado: "ok" },
      { canal: "mcp", acao: "registrar_venda", resultado: "recusado" },
      { canal: "mcp", acao: "registrar_venda", resultado: "ok" },
      // a chamada com quantidade -1 não aparece: o SDK recusa os dados antes de a ferramenta rodar
      { canal: "painel", acao: "GET /", resultado: "ok" },
      { canal: "painel", acao: "POST /desfazer", resultado: "ok" },
      { canal: "painel", acao: "POST /desfazer", resultado: "recusado" },
    ]);
    const tudo = JSON.stringify((await banco.query("select * from uso")).rows);
    expect(tudo).not.toContain("Segredo");
    expect(tudo).not.toContain("Bolo");
  });
});

describe("classificação do uso", () => {
  it("ferramenta: ok, recusa (NADA FOI ANOTADO) e erro", () => {
    expect(resultadoFerramenta(responderTexto("✅"))).toBe("ok");
    expect(resultadoFerramenta(naoAnotado("falta o valor"))).toBe("recusado");
    expect(resultadoFerramenta({ isError: true, content: [] })).toBe("erro");
  });
  it("painel pelo status HTTP", () => {
    expect([200, 201, 404, 422, 500].map(resultadoHttp)).toEqual(["ok", "ok", "recusado", "recusado", "erro"]);
  });
  it("exceção conta como erro e é relançada", async () => {
    const n = await criarNegocio(banco, "Teste");
    const alvo = { banco, negocioId: n.id, canal: "mcp" as const };
    await expect(
      medirUso(
        alvo,
        "quebra",
        () => Promise.reject(new Error("x")),
        () => "ok",
      ),
    ).rejects.toThrow("x");
    expect(
      await medirUso(
        alvo,
        "funciona",
        async () => 7,
        () => "ok",
      ),
    ).toBe(7);
    const r = await banco.query<{ acao: string; resultado: string }>("select acao, resultado from uso order by id");
    expect(r.rows).toEqual([
      { acao: "quebra", resultado: "erro" },
      { acao: "funciona", resultado: "ok" },
    ]);
  });
});
