import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso, criarNegocio } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { criarBanco } from "../src/db/banco.js";

const banco = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://caderninho:caderninho@localhost:5432/caderninho_teste");
afterAll(() => banco.end());
beforeEach(async () => {
  await banco.query("truncate negocio, mensagem, acesso cascade");
});
const app = criarApp({ banco });

describe("registro de uso do piloto", () => {
  it("registra ações do chat e do painel com o resultado, sem conteúdo", async () => {
    const n = await criarNegocio(banco, "Sial Gourmet");
    const t = new StreamableHTTPClientTransport(new URL(`http://x/mcp/${await criarAcesso(banco, n.id)}`), { fetch: (u, i) => app.request(u.toString(), i as RequestInit) });
    const cli = new Client({ name: "t", version: "1" });
    await cli.connect(t);
    await cli.callTool({ name: "salvar_produto", arguments: { nome: "Bolo", preco: 8 } });
    await cli.callTool({ name: "registrar_venda", arguments: { cliente: "Ana Segredo", itens: [{ produto: "Bolo", quantidade: 1 }] } }); // recusa: cliente nova
    await cli.callTool({ name: "registrar_venda", arguments: { cliente: "Ana Segredo", cliente_novo: true, itens: [{ produto: "Bolo", quantidade: 1 }] } });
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
