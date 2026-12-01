import { describe, expect, it } from "vitest";
import { margemPct } from "../src/dominio/catalogo.js";
import { colunasCliente, normalizarTelefone } from "../src/dominio/clientes.js";
import { somaFixos } from "../src/dominio/custos-fixos.js";
import { dataBR, dataCurta, diaAnterior, diasEntre, ehDataIso, hojeEm } from "../src/dominio/datas.js";
import { assertCentavos, centavosDeReais } from "../src/dominio/dinheiro.js";
import { ratearTotal, somaItens } from "../src/dominio/livro.js";
import { somarVendas } from "../src/dominio/lucro.js";
import { faltasDoPix, temPix } from "../src/dominio/negocio.js";
import { dataDaOperacao } from "../src/dominio/operacoes.js";
import { pixCopiaECola } from "../src/dominio/pix.js";
import { limitesDoMes, linkWhatsApp, margemReservaCatalogo, metaDeFaturamento } from "../src/dominio/relatorios.js";
import { normalizar, resolverPorRegras, type RegraBusca } from "../src/dominio/resolucao.js";
import { descItens, semRodape, situacaoSaldo, confirmacaoPagamento } from "../src/dominio/textos.js";
import { ehUuid } from "../src/dominio/uuid.js";
import { exemploCliente, exemploNegocio, exemploProduto } from "./apoio/exemplos.js";

describe("datas", () => {
  it("hoje no fuso do negócio, não em UTC", () => {
    // 01:30 UTC ainda é dia 20 no Recife (UTC−3).
    expect(hojeEm("America/Recife", new Date("2026-11-21T01:30:00Z"))).toBe("2026-11-20");
  });
  it("dias entre datas, véspera e formatos brasileiros", () => {
    expect(diasEntre("2026-11-01", "2026-11-21")).toBe(20);
    expect(diaAnterior("2026-03-01")).toBe("2026-02-28");
    expect(dataBR("2026-11-21")).toBe("21/11/2026");
    expect(dataCurta("2026-11-21")).toBe("21/11");
  });
  it("só aceita data que existe no calendário", () => {
    expect(ehDataIso("2026-11-21")).toBe(true);
    expect(ehDataIso("2026-02-30")).toBe(false);
    expect(ehDataIso("21/11/2026")).toBe(false);
  });
});

describe("validações simples", () => {
  it("uuid", () => {
    expect(ehUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(ehUuid("123e4567-e89b-12d3-a456-42661417400z")).toBe(false);
    expect(ehUuid("------------------------------------")).toBe(false); // passava no filtro antigo do clientePorId
  });
  it("centavos", () => {
    expect(centavosDeReais(2.5)).toBe(250);
    expect(centavosDeReais(0.1 + 0.2)).toBe(30);
    expect(() => assertCentavos(2.5, "preço")).toThrow("preço precisa ser um número inteiro de centavos (recebi 2.5)");
  });
  it("telefone com DDD vira 55 + número; o resto é recusado", () => {
    expect(normalizarTelefone("(81) 99999-1234")).toBe("5581999991234");
    expect(normalizarTelefone("081 3333-4444")).toBe("558133334444");
    expect(normalizarTelefone("123")).toBeNull();
  });
  it("data da operação: hoje, passada, futura e inexistente", () => {
    const agora = new Date("2026-11-21T15:00:00Z");
    expect(dataDaOperacao("America/Recife", undefined, agora)).toEqual({ ok: true, data: "2026-11-21" });
    expect(dataDaOperacao("America/Recife", "2026-11-20", agora)).toEqual({ ok: true, data: "2026-11-20" });
    expect(dataDaOperacao("America/Recife", "2026-11-22", agora)).toMatchObject({ ok: false, mensagem: expect.stringContaining("futuro") });
    // Regressão: Date.parse aceitava 30 de fevereiro e a venda caía em março.
    expect(dataDaOperacao("America/Recife", "2026-02-30", agora)).toMatchObject({ ok: false, motivo: "invalida" });
  });
});

describe("resolução por regras", () => {
  const regras: RegraBusca<string>[] = [
    { como: "nome", casa: (x, alvo) => x === alvo, seVarios: "continuar" },
    { como: "trecho", casa: (x, alvo) => x.includes(alvo), seVarios: "ambiguo" },
  ];
  it("primeira regra que decide vence; várias respostas perguntam ou seguem", () => {
    expect(resolverPorRegras(["ana", "ana paula"], "ana", regras)).toEqual({ tipo: "unico", item: "ana", como: "nome" });
    expect(resolverPorRegras(["ana", "ana"], "ana", regras)).toEqual({ tipo: "ambiguo", opcoes: ["ana", "ana"] });
    expect(resolverPorRegras(["bia"], "ana", regras)).toBeNull();
  });
  it("normaliza acento, caixa e espaços", () => {
    expect(normalizar("  Ação   Já ")).toBe("acao ja");
  });
});

describe("contas", () => {
  it("soma de itens arredonda item a item; rateio do valor combinado", () => {
    expect(
      somaItens([
        { qtd: 3, precoCentavos: 250 },
        { qtd: 0.5, precoCentavos: 333 },
      ]),
    ).toBe(750 + 167);
    expect(ratearTotal([{ nome: "dudu", qtd: 3, precoCentavos: 250 }], 500)[0]!.precoCentavos).toBe(167);
    expect(ratearTotal([], 900)).toEqual([{ nome: "Venda", qtd: 1, precoCentavos: 900, custoCentavos: null }]);
  });
  it("somatórios separam vendas com e sem custo", () => {
    expect(
      somarVendas([
        { qtd: 2, precoCentavos: 300, custoCentavos: 100 },
        { qtd: 1, precoCentavos: 500 },
      ]),
    ).toEqual({
      receita: 1100,
      custo: 200,
      receitaComCusto: 600,
      receitaSemCusto: 500,
      unidades: 3,
    });
  });
  it("margem do produto, contas fixas e margem reserva do catálogo", () => {
    expect(margemPct(exemploProduto())).toBe(66);
    expect(margemPct(exemploProduto({ custo_centavos: null }))).toBeNull();
    expect(margemPct(exemploProduto({ preco_centavos: 0 }))).toBe(0);
    expect(somaFixos([{ valor_centavos: 9000 }, { valor_centavos: 5000 }])).toBe(14000);
    expect(
      margemReservaCatalogo([exemploProduto({ preco_centavos: 1000, custo_centavos: 400 }), exemploProduto({ custo_centavos: null })]),
    ).toBe(0.6);
    expect(margemReservaCatalogo([])).toBeNull();
    expect(metaDeFaturamento(10000, 14000, 0.6)).toBe(40000);
    expect(metaDeFaturamento(null, 14000, 0.6)).toBeNull();
    expect(metaDeFaturamento(10000, 14000, -0.1)).toBeNull();
  });
  it("limites do mês, inclusive fevereiro e mês inválido", () => {
    expect(limitesDoMes("2026-02")).toEqual({ mes: "2026-02", numero: 2, de: "2026-02-01", ate: "2026-02-28", ultimoDia: 28 });
    expect(() => limitesDoMes("2026-13")).toThrow('Mês inválido: "2026-13" (esperado AAAA-MM)');
  });
});

describe("negócio e textos", () => {
  it("Pix só com chave, nome e cidade", () => {
    expect(temPix(exemploNegocio())).toBe(false);
    expect(faltasDoPix(exemploNegocio({ pix_chave: "x", pix_nome: "y" }))).toEqual(["cidade do Pix"]);
    expect(temPix(exemploNegocio({ pix_chave: "x", pix_nome: "y", pix_cidade: "z" }))).toBe(true);
  });
  it("erro do Pix mostra o valor recebido", () => {
    expect(() => pixCopiaECola({ chave: "  ", nome: "a", cidade: "b" })).toThrow('Chave Pix vazia (recebi "  "');
  });
  it("rodapé, situação do saldo e itens", () => {
    const ana = exemploCliente();
    expect(semRodape(confirmacaoPagamento(ana, 500, 0))).toBe("✅ Ana Paula pagou R$ 5,00.\nAna Paula não deve nada. ✅");
    expect(semRodape("sem rodapé")).toBe("sem rodapé");
    expect([situacaoSaldo(1500), situacaoSaldo(-200), situacaoSaldo(0)]).toEqual(["deve R$ 15,00", "tem crédito de R$ 2,00", "em dia"]);
    expect(descItens([{ nome: "dudu", qtd: 1.5, precoCentavos: 1 }])).toBe("1,5 dudu");
    expect(descItens(null)).toBe("compra");
  });
  it("link do WhatsApp, com e sem telefone", () => {
    expect(linkWhatsApp("5581999991234", "Oi, Ana!")).toBe("https://wa.me/5581999991234?text=Oi%2C%20Ana!");
    expect(linkWhatsApp(null, "x")).toBe("https://wa.me/?text=x");
  });
  it("colunas da cliente com prefixo", () => {
    expect(colunasCliente("c").startsWith("c.id, c.negocio_id, c.nome")).toBe(true);
  });
});
