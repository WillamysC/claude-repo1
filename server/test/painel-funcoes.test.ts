import { describe, expect, it } from "vitest";
import { resultadoPeriodo } from "../src/dominio/lucro.js";
import type { Mes } from "../src/dominio/relatorios.js";
import { dadosDaEdicao } from "../src/painel/escrita/clientes.js";
import { dadosDoProduto } from "../src/painel/escrita/produtos.js";
import { telefoneOuErro } from "../src/painel/escrita/validacao.js";
import { itemDaVenda } from "../src/painel/escrita/vendas.js";
import { Recusou } from "../src/dominio/operacoes.js";
import { historicoDoPainel, mesDoPainel, ordemDoFiado, type DevedoraPainel } from "../src/painel/resumo.js";
import { exemploLancamento, exemploProduto } from "./apoio/exemplos.js";

const devedora = (dias: number, saldo: number): DevedoraPainel => ({
  id: `${dias}-${saldo}`,
  nome: "x",
  telefone: null,
  saldo,
  desde: null,
  dias,
  limite: null,
  cobranca: null,
});

describe("resumo do painel", () => {
  it("fiado: quem deve há mais tempo primeiro; empate, quem deve mais", () => {
    const ordem = [devedora(3, 100), devedora(10, 50), devedora(3, 900)].sort(ordemDoFiado).map((d) => d.id);
    expect(ordem).toEqual(["10-50", "3-900", "3-100"]);
  });
  it("histórico: valor sempre positivo, fiado só em compra", () => {
    expect(historicoDoPainel(exemploLancamento({ tipo: "pagamento", valor_centavos: -500, itens: null }))).toMatchObject({
      tipo: "pagamento",
      valor: 500,
      fiado: null,
      itens: [],
    });
    expect(historicoDoPainel(exemploLancamento())).toMatchObject({ fiado: 750, valor: 750 });
  });
  it("mês achatado sem o preço médio (conta interna)", () => {
    const m: Mes = {
      mes: "2026-11",
      nomeMes: "novembro",
      de: "2026-11-01",
      ate: "2026-11-30",
      atual: true,
      dia: 21,
      ultimoDia: 30,
      diasRestantes: 9,
      resultado: resultadoPeriodo([{ qtd: 1, precoCentavos: 1000, custoCentavos: 400 }], 3000),
      noFiado: 0,
      recebido: 1000,
      vendas: 1,
      fixos: [{ id: "f", nome: "Gás", valor_centavos: 3000 }],
      metaFaturamento: null,
    };
    const p = mesDoPainel(m);
    expect(p).toMatchObject({ nome: "novembro", receita: 1000, pontoEquilibrio: 5000, contasFixas: [{ nome: "Gás", valor: 3000 }] });
    expect(p).not.toHaveProperty("precoMedio");
  });
});

describe("escrita do painel", () => {
  const catalogo = new Map([["p1", exemploProduto({ id: "p1" })]]);
  it("item do catálogo (com preço trocado) e item avulso", () => {
    expect(itemDaVenda({ produtoId: "p1", quantidade: 2, precoCentavos: 200 }, catalogo)).toMatchObject({
      nome: "Dudu de morango",
      precoCentavos: 200,
      custoCentavos: 85,
    });
    expect(itemDaVenda({ nome: "Torta", quantidade: 1, precoCentavos: 6000 }, catalogo)).toEqual({
      nome: "Torta",
      qtd: 1,
      precoCentavos: 6000,
      custoCentavos: null,
    });
  });
  it("produto que saiu do catálogo e avulso sem preço são recusados", () => {
    expect(() => itemDaVenda({ produtoId: "sumiu", quantidade: 1 }, catalogo)).toThrow(Recusou);
    expect(() => itemDaVenda({ nome: "Torta", quantidade: 1 }, catalogo)).toThrow("Item avulso precisa de nome e preço.");
  });
  it("edição: telefone ausente não mexe; null apaga", () => {
    expect(dadosDaEdicao({ observacao: "x" }, null)).toMatchObject({ telefone: undefined, observacao: "x" });
    expect(dadosDaEdicao({ telefone: null }, null)).toMatchObject({ telefone: null });
  });
  it("produto: custo ausente não mexe; null apaga", () => {
    expect(dadosDoProduto({ nome: "Bolo", precoCentavos: 800 })).toEqual({ nome: "Bolo", precoCentavos: 800, custoCentavos: undefined });
    expect(dadosDoProduto({ nome: "Bolo", precoCentavos: 800, custoCentavos: null })).toMatchObject({ custoCentavos: null });
  });
  it("telefone: vazio vira null, inválido explica", () => {
    expect(telefoneOuErro("")).toEqual({ ok: true, valor: null });
    expect(telefoneOuErro("81 99999-1234")).toEqual({ ok: true, valor: "5581999991234" });
    expect(telefoneOuErro("123")).toEqual({ ok: false, erro: 'O telefone "123" não parece um celular com DDD.' });
  });
});
