import { describe, expect, it } from "vitest";
import { linhaCatalogo, textoCustoEMargem } from "../src/mcp/ferramentas/catalogo.js";
import { centavosOpcionais, descCliente, explicarCliente } from "../src/mcp/ferramentas/comum.js";
import { listaFixos, textoSimulacao } from "../src/mcp/ferramentas/lucro.js";
import { textoLinkPainel, textoNegocio, vencimentoDoPainel } from "../src/mcp/ferramentas/negocio.js";
import {
  detalhesCliente,
  linhaDevedor,
  linhaHistorico,
  textoBuscaClientes,
  textoCobranca,
  textoConsultaCliente,
} from "../src/mcp/ferramentas/textos-clientes.js";
import { itemDoPedido, textoVendaAnotada } from "../src/mcp/ferramentas/vendas.js";
import { exemploCliente, exemploLancamento, exemploNegocio, exemploProduto } from "./apoio/exemplos.js";

const texto = (r: { content: { text: string }[] }): string => r.content.map((c) => c.text).join("\n");

describe("textos do catálogo e do lucro", () => {
  it("custo e margem do produto", () => {
    expect(textoCustoEMargem(exemploProduto())).toBe(" · custo R$ 0,85 · margem R$ 1,65 por unidade (66%)");
    expect(textoCustoEMargem(exemploProduto({ custo_centavos: null }))).toBe("");
    expect(linhaCatalogo(exemploProduto({ custo_centavos: null }))).toBe("- Dudu de morango: R$ 2,50 · custo não informado");
  });
  it("contas fixas e simulação de preço", () => {
    expect(listaFixos([])).toBe("nenhuma");
    expect(listaFixos([{ id: "1", nome: "Luz", valor_centavos: 9000 }])).toBe("Luz R$ 90,00");
    const prejuizo = textoSimulacao({ precoCentavos: 200, custoCentavos: 250, fixosCentavos: 0, margemDesejadaPct: 50 });
    expect(prejuizo).toContain("cada venda dá prejuízo");
    expect(prejuizo).toContain("o preço seria R$ 5,00"); // a sugestão vem mesmo no prejuízo
    expect(textoSimulacao({ precoCentavos: 800, custoCentavos: 299, fixosCentavos: 0 })).toContain("Sem contas fixas informadas");
  });
});

describe("textos do negócio", () => {
  it("ficha mostra o que falta para o Pix", () => {
    expect(textoNegocio(exemploNegocio({ pix_chave: "a@b.c" }))).toBe(
      "Negócio: Dudus da Vila\nRamo: produtos\nPix: a@b.c · — · —\nMeta de lucro: —\nFalta para a cobrança sair com Pix: nome do recebedor do Pix, cidade do Pix.",
    );
  });
  it("vencimento do link em 30 dias, no fuso do negócio", () => {
    expect(vencimentoDoPainel("America/Recife", new Date("2026-11-21T12:00:00Z"))).toBe("21/12");
  });
  it("link do painel por extenso, com validade e aviso de não encaminhar", () => {
    const link = textoLinkPainel(exemploNegocio(), "https://x.app/painel/abc");
    expect(link).toMatch(/^Painel do Dudus da Vila \(vale até \d\d\/\d\d\):\nhttps:\/\/x\.app\/painel\/abc\n/);
    expect(link).toContain("não encaminhe");
  });
});

describe("textos de clientes", () => {
  const ana = exemploCliente({ telefone: "5581999991234", observacao: "paga dia 5", apelidos: ["Aninha"], limite_centavos: 3000 });
  it("descrição, busca e detalhes", () => {
    expect(descCliente(exemploCliente({ endereco: "Rua 7" }))).toBe("Ana Paula · Rua 7 [id: c1]");
    expect(textoBuscaClientes([{ ...ana, saldo: -200 }])).toBe("- Ana Paula (tel. 5581999991234) [id: c1]: tem crédito de R$ 2,00");
    expect(detalhesCliente(ana)).toBe("\nObservação: paga dia 5\nApelidos: Aninha\nLimite de fiado: R$ 30,00");
  });
  it("histórico, ficha e devedora", () => {
    expect(linhaHistorico(exemploLancamento())).toBe("- 12/11/2026 compra 3 dudu: R$ 7,50 (R$ 7,50 no fiado)");
    expect(linhaHistorico(exemploLancamento({ tipo: "pagamento", valor_centavos: -500 }))).toBe("- 12/11/2026 pagamento: R$ 5,00");
    const ficha = textoConsultaCliente(ana, 750, [], [exemploLancamento()]);
    expect(ficha).toContain("\nDeve R$ 7,50 · limite R$ 30,00");
    expect(ficha).toContain("Últimos registros:\n- 12/11/2026 compra");
    expect(textoConsultaCliente(exemploCliente(), 0, [], [])).toContain("Em dia\n\nNenhum registro ainda.");
    expect(linhaDevedor("Ana", 1150, "2026-11-05", "2026-11-21")).toBe("- Ana: R$ 11,50 (desde 05/11, 16 dias)");
    expect(linhaDevedor("Ana", 1150, undefined, "2026-11-21")).toBe("- Ana: R$ 11,50");
  });
  it("cobrança sem Pix e sem telefone dá as duas dicas", () => {
    const t = textoCobranca(exemploCliente(), { saldo: 750, abertos: [], texto: "Oi", link: "https://wa.me/?text=Oi", temPix: false });
    expect(t).toContain("(escolha o contato)");
    expect(t).toContain("Sem Pix");
    expect(t).toContain("cadastre o telefone");
  });
  it("cliente não achada: pergunta muda conforme a operação", () => {
    const nenhum = { tipo: "nenhum" as const, parecidos: [] };
    expect(texto(explicarCliente(nenhum, "Zé", "venda"))).toContain("cliente_novo=true");
    expect(texto(explicarCliente(nenhum, "Zé", "pagamento"))).toContain("só se anota para quem já está no caderno");
    expect(texto(explicarCliente(nenhum, "Zé", "consulta"))).toBe('Não achei cliente "Zé". Pergunte se está anotada com outro nome.');
    expect(texto(explicarCliente({ tipo: "ambiguo", opcoes: [ana] }, "Ana", "venda"))).toMatch(/^NADA FOI ANOTADO\. Tem mais de um/);
  });
});

describe("venda pelo chat", () => {
  const dudu = exemploProduto();
  it("item: catálogo, preço informado, ambíguo e fora do catálogo", () => {
    expect(itemDoPedido({ produto: "morango", quantidade: 2 }, { tipo: "unico", item: dudu, como: "trecho" })).toEqual({
      produtoId: "p1",
      nome: "Dudu de morango",
      qtd: 2,
      precoCentavos: 250,
      custoCentavos: 85,
    });
    expect(itemDoPedido({ produto: "açaí", quantidade: 1, preco_unitario: 7 }, { tipo: "nenhum", parecidos: [] })).toMatchObject({
      nome: "açaí",
      precoCentavos: 700,
      custoCentavos: null,
    });
    expect(itemDoPedido({ produto: "dudu", quantidade: 1 }, { tipo: "ambiguo", opcoes: [dudu] })).toBe(
      '"dudu" pode ser: Dudu de morango (R$ 2,50). Qual?',
    );
    expect(itemDoPedido({ produto: "açaí", quantidade: 1 }, { tipo: "nenhum", parecidos: [] })).toMatch(/não está no catálogo/);
  });
  it("confirmação com avisos de cliente nova, limite e data", () => {
    const venda = { lancamento: exemploLancamento(), saldo: 4000, passouLimite: true };
    const t = textoVendaAnotada(exemploCliente({ limite_centavos: 3000 }), venda, { nova: true, data: "2026-11-20", hoje: "2026-11-21" });
    expect(t).toContain("(Cliente nova cadastrada: Ana Paula.)");
    expect(t).toContain("Passou do limite de fiado de R$ 30,00");
    expect(t).toContain("(Data da venda: 20/11/2026.)");
    expect(t).not.toContain("Errou?");
    expect(t.endsWith("Se errou, é só pedir para desfazer.")).toBe(true);
  });
  it("reais opcionais", () => {
    expect([centavosOpcionais(2.5), centavosOpcionais(undefined)]).toEqual([250, undefined]);
  });
});
