import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso, revogarAcessos } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import type { ExtratoPainel, ResumoPainel } from "../src/painel/resumo.js";
import { criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { hojeEm } from "../src/dominio/datas.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));

const app = criarApp({ banco, publicUrl: "https://caderninho.exemplo" });

async function conectar(token: string) {
  const t = new StreamableHTTPClientTransport(new URL(`http://caderninho.test/mcp/${token}`), {
    fetch: async (url, init) => app.request(url.toString(), init),
  });
  const cli = new Client({ name: "teste", version: "1" });
  await cli.connect(t);
  return async (name: string, args: Record<string, unknown> = {}) =>
    ((await cli.callTool({ name, arguments: args })).content as { text: string }[]).map((c) => c.text).join("\n");
}

/** Negócio com dados: duas clientes, vendas, um pagamento, custos. Devolve o token do painel pedido pelo chat. */
async function negocioComDados() {
  const n = await criarNegocio(banco, "Sial Gourmet");
  const chamar = await conectar(await criarAcesso(banco, n.id));
  await chamar("configurar_negocio", { pix_chave: "sial@exemplo.com", pix_nome: "Lais Silva", pix_cidade: "Camaragibe" });
  await chamar("salvar_produto", { nome: "Bolo de pote", preco: 8, custo: 3 });
  await chamar("salvar_produto", { nome: "Brigadeiro", preco: 2.5 });
  await chamar("cadastrar_cliente", { nome: "Ana Paula", telefone: "81 99999-1234", limite_fiado: 10 });
  await chamar("registrar_venda", { cliente: "Ana Paula", itens: [{ produto: "bolo", quantidade: 2 }] }); // 16,00 fiado
  await chamar("registrar_venda", {
    cliente: "Bia",
    cliente_novo: true,
    itens: [{ produto: "brigadeiro", quantidade: 4 }],
    pago_agora: 4,
    forma_pagamento: "pix",
  }); // 10,00, 6,00 fiado
  await chamar("registrar_pagamento", { cliente: "Ana Paula", valor: 5, forma_pagamento: "dinheiro" });
  await chamar("definir_custo_fixo", { nome: "Gás", valor_mensal: 60 });
  const resp = await chamar("link_painel");
  const token = resp.match(/\/painel\/([A-Za-z0-9_-]+)/)![1]!;
  return { negocio: n, chamar, resp, token };
}

describe("painel", () => {
  it("o conector entrega o link do painel com o endereço público e a validade", async () => {
    const { resp } = await negocioComDados();
    expect(resp).toMatch(/^Painel do Sial Gourmet \(vale até \d{2}\/\d{2}\):\nhttps:\/\/caderninho\.exemplo\/painel\/[A-Za-z0-9_-]{32}\n/);
    expect(resp).toContain("também anotar vendas e pagamentos");
    expect(resp).toContain("não encaminhe");
  });

  it("serve a página com cabeçalhos de proteção, e recusa link errado", async () => {
    const { token } = await negocioComDados();
    const r = await app.request(`/painel/${token}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/text\/html/);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await r.text()).toContain("<title>Caderninho</title>");
    expect(r.headers.get("content-security-policy")).toContain("script-src 'self';"); // nenhum script embutido
    for (const f of ["painel.css", "util.js", "telas.js", "app.js"]) {
      const a = await app.request(`/painel-web/${f}`);
      expect(a.status).toBe(200);
      expect(a.headers.get("content-type")).toMatch(f.endsWith(".css") ? /text\/css/ : /javascript/);
    }
    expect((await app.request("/painel-web/..%2Fpackage.json")).status).toBe(404);
    expect((await app.request("/painel-web/index.html")).status).toBe(404);
    const ruim = await app.request("/painel/link-que-nao-existe-1234567890");
    expect(ruim.status).toBe(401);
    expect(await ruim.text()).toContain("Link vencido ou inválido");
  });

  it("resumo com os mesmos números do conector", async () => {
    const { token, chamar } = await negocioComDados();
    const r = await app.request(`/api/painel/${token}`);
    expect(r.status).toBe(200);
    const d = (await r.json()) as ResumoPainel;
    expect(d.negocio).toEqual({ nome: "Sial Gourmet", ramo: "produtos", temPix: true, metaLucro: null, diasCobrar: 7, logomarca: null });
    expect(d.hoje).toBe(hojeEm("America/Recife"));
    // vendas: 16,00 (Ana) + 10,00 (Bia); recebido: 4,00 na hora + 5,00 de pagamento
    expect(d.mes).toMatchObject({ receita: 2600, vendas: 2, recebido: 900, noFiado: 2200, fixos: 6000 });
    expect(d.fiado.total).toBe(1700); // Ana 11,00 + Bia 6,00
    expect(d.fiado.devedores.map((x) => [x.nome, x.saldo])).toEqual(
      expect.arrayContaining([
        ["Ana Paula", 1100],
        ["Bia", 600],
      ]),
    );
    const ana = d.fiado.devedores.find((x) => x.nome === "Ana Paula")!;
    expect(ana.limite).toBe(1000);
    expect(ana.cobranca!.link).toMatch(/^https:\/\/wa\.me\/5581999991234\?text=/);
    expect(decodeURIComponent(ana.cobranca!.link)).toContain("Total em aberto: *R$ 11,00*");
    expect(ana.cobranca!.texto).toContain("540511.00"); // Pix com o valor
    expect(d.clientes.map((c) => c.nome)).toEqual(["Ana Paula", "Bia"]);
    expect(d.produtos).toEqual([
      { id: expect.any(String), nome: "Bolo de pote", preco: 800, custo: 300 },
      { id: expect.any(String), nome: "Brigadeiro", preco: 250, custo: null },
    ]);
    // O resumo do conector diz o mesmo ponto de equilíbrio.
    const resumo = await chamar("resumo_do_mes");
    expect(resumo).toContain(
      `Ponto de equilíbrio: ${(d.mes.pontoEquilibrio! / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ")}`,
    );
  });

  it("extrato de um cliente, e nada de cliente de outro negócio", async () => {
    const { token } = await negocioComDados();
    const d = (await (await app.request(`/api/painel/${token}`)).json()) as ResumoPainel;
    const ana = d.clientes.find((c) => c.nome === "Ana Paula")!;
    const e = (await (await app.request(`/api/painel/${token}/clientes/${ana.id}`)).json()) as ExtratoPainel;
    expect(e.saldo).toBe(1100);
    expect(e.abertos).toEqual([
      { data: expect.any(String), itens: [expect.objectContaining({ nome: "Bolo de pote", qtd: 2 })], resta: 1100 },
    ]);
    expect(e.historico.map((h) => h.tipo)).toEqual(["pagamento", "compra"]);
    expect(e.cobranca!.texto).toContain("Oi, Ana!");

    const outro = await criarNegocio(banco, "Outro");
    const tokOutro = await criarAcesso(banco, outro.id, { escopo: "painel", validadeDias: 30 });
    expect((await app.request(`/api/painel/${tokOutro}/clientes/${ana.id}`)).status).toBe(404);
    expect((await app.request(`/api/painel/${token}/clientes/nao-e-uuid`)).status).toBe(404);
  });

  it("link do painel não abre o conector, link do conector não abre o painel", async () => {
    const n = await criarNegocio(banco, "Teste");
    const mcp = await criarAcesso(banco, n.id);
    const painel = await criarAcesso(banco, n.id, { escopo: "painel", validadeDias: 30 });
    expect((await app.request(`/api/painel/${mcp}`)).status).toBe(401);
    expect((await app.request(`/mcp/${painel}`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await app.request(`/api/painel/${painel}`)).status).toBe(200);
  });

  it("link vencido ou revogado para de funcionar", async () => {
    const n = await criarNegocio(banco, "Teste");
    const painel = await criarAcesso(banco, n.id, { escopo: "painel", validadeDias: 30 });
    await banco.query("update acesso set expira_em = now() - interval '1 minute' where escopo = 'painel'");
    expect((await app.request(`/api/painel/${painel}`)).status).toBe(401);
    const outro = await criarAcesso(banco, n.id, { escopo: "painel", validadeDias: 30 });
    await revogarAcessos(banco, n.id, "painel");
    expect((await app.request(`/api/painel/${outro}`)).status).toBe(401);
  });
});
