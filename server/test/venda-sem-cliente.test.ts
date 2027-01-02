import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { salvarProduto } from "../src/dominio/catalogo.js";
import { criarCliente } from "../src/dominio/clientes.js";
import { registrarCompra } from "../src/dominio/livro.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { anotarVenda, desfazerUltimo, type PedidoVenda } from "../src/dominio/operacoes.js";
import { calcularMes } from "../src/dominio/relatorios.js";
import { confirmacaoEstorno } from "../src/dominio/textos.js";
import type { ResumoPainel } from "../src/painel/resumo.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { exemploLancamento } from "./apoio/exemplos.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco });

const itens = [{ nome: "coxinha", qtd: 2, precoCentavos: 500, custoCentavos: 200 }];
const pedido = (extra: Partial<PedidoVenda> = {}): PedidoVenda => ({
  cliente: null,
  itens,
  data: new Date().toISOString().slice(0, 10),
  origem: "painel",
  ...extra,
});

describe("venda sem cliente: regras", () => {
  it("sem dizer quanto pagou, vale o total; conta no mês e não no fiado", async () => {
    const neg = await criarNegocio(banco, "Salgados da Lu");
    const mes = (await calcularMes(banco, neg))!;
    const r = await anotarVenda(banco, neg.id, pedido({ data: mes.de }));
    expect(r).toMatchObject({ ok: true, saldo: 0, passouLimite: false, lancamento: { cliente_id: null, pago_na_hora_centavos: 1000 } });
    expect(await calcularMes(banco, neg)).toMatchObject({
      vendas: 1,
      recebido: 1000,
      noFiado: 0,
      resultado: { receita: 1000, margem: 0.6 },
    });
  });

  it("recusa o que não está todo pago", async () => {
    const neg = await criarNegocio(banco, "Salgados da Lu");
    for (const pagoCentavos of [0, 400]) {
      const r = await anotarVenda(banco, neg.id, pedido({ pagoCentavos }));
      expect(r).toMatchObject({ ok: false, motivo: "invalida", mensagem: expect.stringContaining("precisa estar toda paga") });
    }
    expect(await contarLinhas(banco, "lancamento")).toBe(0);
  });

  it("livro e banco também recusam fiado e pagamento sem cliente", async () => {
    const neg = await criarNegocio(banco, "Salgados da Lu");
    await expect(registrarCompra(banco, { negocioId: neg.id, clienteId: null, itens, ocorreuEm: "2026-11-12" })).rejects.toThrow(
      /precisa estar paga/,
    );
    const inserir = (tipo: string, valor: number) =>
      banco.query("insert into lancamento (negocio_id, tipo, valor_centavos, ocorreu_em) values ($1, $2, $3, '2026-11-12')", [
        neg.id,
        tipo,
        valor,
      ]);
    await expect(inserir("compra", 100)).rejects.toThrow(/lancamento_sem_cliente_pago/);
    await expect(inserir("pagamento", 0)).rejects.toThrow(/lancamento_sem_cliente_pago/);
  });

  it("toque duplo pede confirmação, mas a janela é curta; não confunde com a venda igual de uma cliente", async () => {
    const neg = await criarNegocio(banco, "Salgados da Lu");
    const ana = await criarCliente(banco, neg.id, "Ana");
    expect((await anotarVenda(banco, neg.id, pedido({ cliente: ana, pagoCentavos: 1000 }))).ok).toBe(true);
    // Uma venda igual de 30 segundos atrás é outra pessoa no balcão.
    await banco.query(
      `insert into lancamento (negocio_id, tipo, valor_centavos, total_centavos, pago_na_hora_centavos, itens, ocorreu_em, criado_em)
       values ($1, 'compra', 0, 1000, 1000, $2, current_date, now() - interval '30 seconds')`,
      [neg.id, JSON.stringify(itens)],
    );
    expect((await anotarVenda(banco, neg.id, pedido())).ok).toBe(true);
    expect(await anotarVenda(banco, neg.id, pedido())).toMatchObject({ ok: false, motivo: "repetida" });
    expect((await anotarVenda(banco, neg.id, pedido({ confirmarRepeticao: true }))).ok).toBe(true);
  });

  it("desfazer estorna e tira do mês", async () => {
    const neg = await criarNegocio(banco, "Salgados da Lu");
    await anotarVenda(banco, neg.id, pedido());
    expect(await desfazerUltimo(banco, neg.id, "painel")).toMatchObject({ ok: true, cliente: null, saldo: 0 });
    expect(await calcularMes(banco, neg)).toMatchObject({ vendas: 0, recebido: 0 });
    expect(confirmacaoEstorno(null, exemploLancamento(), 0)).toBe("↩️ Desfeito: 3 dudu (R$ 7,50), venda sem cliente.");
  });
});

describe("venda sem cliente: painel", () => {
  async function preparar() {
    const neg = await criarNegocio(banco, "Salgados da Lu");
    const token = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30 });
    const { produto } = await salvarProduto(banco, neg.id, { nome: "Coxinha", precoCentavos: 500 });
    const post = async (caminho: string, corpo: unknown) => {
      const headers = { "content-type": "application/json" };
      const r = await app.request(`/api/painel/${token}${caminho}`, { method: "POST", body: JSON.stringify(corpo), headers });
      return { status: r.status, json: (await r.json()) as Record<string, unknown> };
    };
    const resumo = async () => (await (await app.request(`/api/painel/${token}`)).json()) as ResumoPainel;
    return { post, resumo, itens: [{ produtoId: produto.id, quantidade: 2 }] };
  }

  it("anota, aparece no mês sem criar cliente, e desfaz", async () => {
    const p = await preparar();
    const r = await p.post("/vendas", { semCliente: true, itens: p.itens, pagoCentavos: 1000, forma: "pix" });
    expect(r).toMatchObject({ status: 201, json: { clienteId: null, clienteNova: false, saldo: 0 } });
    expect(r.json.mensagem).toBe("✅ Venda sem cliente: 2 Coxinha, R$ 10,00, pago.");
    expect(await p.resumo()).toMatchObject({ clientes: [], fiado: { total: 0 }, mes: { receita: 1000, vendas: 1 } });
    expect((await p.post("/desfazer", {})).json).toMatchObject({ clienteId: null });
    expect((await p.resumo()).mes.vendas).toBe(0);
  });

  it("precisa escolher exatamente um: cliente, cliente nova ou sem cliente", async () => {
    const p = await preparar();
    expect((await p.post("/vendas", { itens: p.itens })).status).toBe(400);
    expect((await p.post("/vendas", { semCliente: true, clienteNovo: { nome: "Ana" }, itens: p.itens })).status).toBe(400);
    expect(await contarLinhas(banco, "cliente")).toBe(0);
  });
});
