import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import type { ExtratoPainel, ResumoPainel } from "../src/painel/resumo.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { salvarProduto } from "../src/dominio/catalogo.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco });

/** Corpo das respostas de escrita do painel (sucesso ou recusa). */
interface RespostaEscrita {
  mensagem?: string;
  erro?: string;
  motivo?: string;
  clienteId?: string;
  saldo?: number;
  passouLimite?: boolean;
  clienteNova?: boolean;
  produtoId?: string;
  criado?: boolean;
}

async function preparar() {
  const n = await criarNegocio(banco, "Sial Gourmet");
  const token = await criarAcesso(banco, n.id, { escopo: "painel", validadeDias: 30 });
  const { produto: bolo } = await salvarProduto(banco, n.id, { nome: "Bolo de pote", precoCentavos: 800, custoCentavos: 300 });
  const base = `/api/painel/${token}`;
  const enviar = async (metodo: string, caminho: string, corpo: unknown) => {
    const r = await app.request(base + caminho, {
      method: metodo,
      body: JSON.stringify(corpo),
      headers: { "content-type": "application/json" },
    });
    return { status: r.status, json: (await r.json()) as RespostaEscrita };
  };
  return {
    n,
    token,
    bolo,
    base,
    post: (c: string, b: unknown) => enviar("POST", c, b),
    patch: (c: string, b: unknown) => enviar("PATCH", c, b),
    apagar: (c: string) => enviar("DELETE", c, {}),
  };
}

describe("painel: anotar", () => {
  it("venda com cliente nova, parte paga, e o resumo reflete", async () => {
    const { bolo, post, base } = await preparar();
    const r = await post("/vendas", {
      clienteNovo: { nome: "Ana Paula", telefone: "81 99999-1234" },
      itens: [{ produtoId: bolo.id, quantidade: 3 }],
      pagoCentavos: 400,
      forma: "pix",
    });
    expect(r.status).toBe(201);
    expect(r.json.mensagem).toBe(
      "✅ Ana Paula: 3 Bolo de pote, R$ 24,00, pagou R$ 4,00, R$ 20,00 no fiado.\nAna Paula deve R$ 20,00 no total.",
    );
    expect(r.json.clienteNova).toBe(true);
    const d = (await (await app.request(base)).json()) as ResumoPainel;
    expect(d.fiado.total).toBe(2000);
    expect(d.mes.receita).toBe(2400);
    expect(d.produtos[0]!.id).toBe(bolo.id);
    const origem = await banco.query("select distinct origem from lancamento");
    expect(origem.rows).toEqual([{ origem: "painel" }]);
  });

  it("item avulso, total combinado e venda repetida pede confirmação", async () => {
    const { post } = await preparar();
    const cli = await post("/clientes", { nome: "Bia" });
    expect(cli.status).toBe(201);
    const venda = {
      clienteId: cli.json.clienteId,
      itens: [{ nome: "Torta inteira", quantidade: 1, precoCentavos: 6000 }],
      totalCombinadoCentavos: 5500,
    };
    expect((await post("/vendas", venda)).json.mensagem).toContain("Torta inteira, R$ 55,00, fiado.");
    const rep = await post("/vendas", venda);
    expect(rep.status).toBe(422);
    expect(rep.json.motivo).toBe("repetida");
    expect((await post("/vendas", { ...venda, confirmarRepeticao: true })).status).toBe(201);
  });

  it("recusas: sem cliente, nome repetido, pago maior, data futura, avulso sem preço; nada fica gravado", async () => {
    const { bolo, post } = await preparar();
    await post("/clientes", { nome: "Ana Paula" });
    const it = [{ produtoId: bolo.id, quantidade: 1 }];
    expect((await post("/vendas", { itens: it })).status).toBe(400);
    expect((await post("/vendas", { clienteNovo: { nome: "ana paula" }, itens: it })).json.erro).toMatch(/Já existe cliente/);
    expect((await post("/vendas", { clienteNovo: { nome: "Zeca" }, itens: it, pagoCentavos: 5000 })).json.erro).toMatch(
      /maior que a venda/,
    );
    expect((await post("/vendas", { clienteNovo: { nome: "Zeca" }, itens: it, data: "2999-01-01" })).json.erro).toMatch(/futuro/);
    expect((await post("/vendas", { clienteNovo: { nome: "Zeca" }, itens: [{ nome: "Avulso", quantidade: 1 }] })).json.erro).toMatch(
      /nome e preço/,
    );
    expect((await post("/vendas", { clienteNovo: { nome: "Zeca" }, itens: it, telefone: 1 })).status).toBe(201); // campo desconhecido é ignorado
    const nomes = (await banco.query("select nome from cliente order by nome")).rows.map((r) => r.nome);
    expect(nomes).toEqual(["Ana Paula", "Zeca"]); // o Zeca das tentativas recusadas não ficou
  });

  it("pagamento, quitar tudo e desfazer", async () => {
    const { bolo, post } = await preparar();
    const v = await post("/vendas", { clienteNovo: { nome: "Carla" }, itens: [{ produtoId: bolo.id, quantidade: 2 }] });
    const id = v.json.clienteId;
    expect((await post("/pagamentos", { clienteId: id, valorCentavos: 500, forma: "dinheiro" })).json.mensagem).toBe(
      "✅ Carla pagou R$ 5,00.\nCarla deve R$ 11,00 no total.",
    );
    const q = await post("/pagamentos", { clienteId: id, quitar: true, forma: "pix" });
    expect(q.json.saldo).toBe(0);
    expect((await post("/pagamentos", { clienteId: id, quitar: true })).json.motivo).toBe("nada_a_fazer");
    const d = await post("/desfazer", {});
    expect(d.json.mensagem).toBe("↩️ Desfeito: pagamento de R$ 11,00 de Carla.\nCarla deve R$ 11,00 no total.");
    expect((await post("/pagamentos", { clienteId: id })).json.erro).toMatch(/valor/);
  });

  it("editar cliente: telefone, limite e nome", async () => {
    const { post, patch, base } = await preparar();
    const id = (await post("/clientes", { nome: "Rafa" })).json.clienteId;
    await post("/clientes", { nome: "Rafael" });
    expect((await patch(`/clientes/${id}`, { telefone: "(81) 98888-7777", limiteCentavos: 3000 })).status).toBe(200);
    expect((await patch(`/clientes/${id}`, { telefone: "123" })).status).toBe(400);
    expect((await patch(`/clientes/${id}`, { nome: "Rafael" })).status).toBe(409);
    const e = (await (await app.request(`${base}/clientes/${id}`)).json()) as ExtratoPainel;
    expect(e.cliente).toMatchObject({ telefone: "5581988887777", limite: 3000 });
    expect((await patch(`/clientes/${id}`, { endereco: "Rua 7, 120", observacao: "Paga dia 5" })).status).toBe(200);
    const e1 = (await (await app.request(`${base}/clientes/${id}`)).json()) as ExtratoPainel;
    expect(e1.cliente).toMatchObject({ telefone: "5581988887777", endereco: "Rua 7, 120", observacao: "Paga dia 5" });
    const lista = (await (await app.request(base)).json()) as ResumoPainel;
    expect(lista.clientes.find((c) => c.id === id)!.endereco).toBe("Rua 7, 120");
    expect((await patch(`/clientes/${id}`, { telefone: null, limiteCentavos: null, observacao: null })).status).toBe(200);
    const e2 = (await (await app.request(`${base}/clientes/${id}`)).json()) as ExtratoPainel;
    expect(e2.cliente).toMatchObject({ telefone: null, limite: null, endereco: "Rua 7, 120", observacao: null });
    expect((await patch(`/clientes/${id}`, { observacao: "x".repeat(301) })).status).toBe(400);
    const nova = await post("/clientes", { nome: "Lu", endereco: "Centro", observacao: "Prefere maracujá" });
    const e3 = (await (await app.request(`${base}/clientes/${nova.json.clienteId}`)).json()) as ExtratoPainel;
    expect(e3.cliente).toMatchObject({ endereco: "Centro", observacao: "Prefere maracujá" });
  });

  it("isolamento: não grava em cliente nem produto de outro negócio; link do conector não serve", async () => {
    const a = await preparar();
    const outro = await criarNegocio(banco, "Outro");
    const tokOutro = await criarAcesso(banco, outro.id, { escopo: "painel", validadeDias: 30 });
    const cliA = (await a.post("/clientes", { nome: "Ana" })).json.clienteId;
    const r = await app.request(`/api/painel/${tokOutro}/pagamentos`, {
      method: "POST",
      body: JSON.stringify({ clienteId: cliA, valorCentavos: 100 }),
      headers: { "content-type": "application/json" },
    });
    expect(r.status).toBe(404);
    const r2 = await app.request(`/api/painel/${tokOutro}/vendas`, {
      method: "POST",
      body: JSON.stringify({ clienteNovo: { nome: "X" }, itens: [{ produtoId: a.bolo.id, quantidade: 1 }] }),
      headers: { "content-type": "application/json" },
    });
    expect(r2.status).toBe(422);
    const mcp = await criarAcesso(banco, a.n.id);
    expect((await app.request(`/api/painel/${mcp}/desfazer`, { method: "POST" })).status).toBe(401);
    expect(await contarLinhas(banco, "cliente", "negocio_id = $1", [outro.id])).toBe(0);
  });
});

describe("painel: produtos", () => {
  it("cadastra, aparece no resumo, vende com um toque e atualiza pelo nome", async () => {
    const { post, base } = await preparar();
    const r = await post("/produtos", { nome: "Dudu de morango", precoCentavos: 250, custoCentavos: 85 });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ mensagem: "✅ Produto cadastrado: Dudu de morango", criado: true });
    const d = (await (await app.request(base)).json()) as ResumoPainel;
    expect(d.produtos.find((p) => p.id === r.json.produtoId)).toMatchObject({ nome: "Dudu de morango", preco: 250, custo: 85 });
    const v = await post("/vendas", { clienteNovo: { nome: "Ana" }, itens: [{ produtoId: r.json.produtoId, quantidade: 4 }] });
    expect(v.json.mensagem).toContain("4 Dudu de morango, R$ 10,00");
    const alt = await post("/produtos", { nome: "dudu de MORANGO", precoCentavos: 300, custoCentavos: null });
    expect(alt.status).toBe(200);
    expect(alt.json).toMatchObject({ produtoId: r.json.produtoId, criado: false, mensagem: "✅ Produto atualizado: Dudu de morango" });
    const d2 = (await (await app.request(base)).json()) as ResumoPainel;
    expect(d2.produtos.find((p) => p.id === r.json.produtoId)).toMatchObject({ preco: 300, custo: null });
  });

  it("edita pelo id: renomeia, recusa nome repetido e produto inexistente", async () => {
    const { bolo, post, patch, base } = await preparar();
    await post("/produtos", { nome: "Dudu", precoCentavos: 250 });
    const r = await patch(`/produtos/${bolo.id}`, { nome: "Bolo no pote", precoCentavos: 900, custoCentavos: 350 });
    expect(r.status).toBe(200);
    expect(r.json.mensagem).toBe("✅ Produto atualizado: Bolo no pote");
    const d = (await (await app.request(base)).json()) as ResumoPainel;
    expect(d.produtos.find((p) => p.id === bolo.id)).toMatchObject({ nome: "Bolo no pote", preco: 900, custo: 350 });
    expect((await patch(`/produtos/${bolo.id}`, { nome: "dudu", precoCentavos: 900 })).status).toBe(409);
    expect((await patch("/produtos/00000000-0000-4000-8000-000000000000", { nome: "X", precoCentavos: 1 })).status).toBe(404);
    expect((await patch("/produtos/nao-e-id", { nome: "X", precoCentavos: 1 })).status).toBe(400);
  });

  it("recusas: sem nome, sem preço, preço negativo; nada fica gravado", async () => {
    const { n, post } = await preparar();
    expect((await post("/produtos", { nome: " ", precoCentavos: 100 })).status).toBe(400);
    expect((await post("/produtos", { nome: "Bolo" })).json.erro).toMatch(/precoCentavos/);
    expect((await post("/produtos", { nome: "Bolo", precoCentavos: -1 })).status).toBe(400);
    expect(await contarLinhas(banco, "produto", "negocio_id = $1", [n.id])).toBe(1); // só o bolo de pote do preparar()
  });

  it("remove do catálogo, e não remove produto de outro negócio", async () => {
    const { bolo, apagar, base } = await preparar();
    const outro = await criarNegocio(banco, "Outro");
    const tokOutro = await criarAcesso(banco, outro.id, { escopo: "painel", validadeDias: 30 });
    expect((await app.request(`/api/painel/${tokOutro}/produtos/${bolo.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await apagar("/produtos/nao-e-id")).status).toBe(400);
    expect((await apagar(`/produtos/${bolo.id}`)).status).toBe(200);
    expect((await apagar(`/produtos/${bolo.id}`)).status).toBe(404);
    const d = (await (await app.request(base)).json()) as ResumoPainel;
    expect(d.produtos).toEqual([]);
  });
});
