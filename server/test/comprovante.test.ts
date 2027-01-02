import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { vendaPorId } from "../src/dominio/livro.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { montarComprovante } from "../src/dominio/relatorios.js";
import { mensagemComprovante } from "../src/dominio/textos.js";
import type { ExtratoPainel } from "../src/painel/resumo.js";
import { criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { exemploCliente, exemploLancamento, exemploNegocio } from "./apoio/exemplos.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco });

interface Resposta {
  texto: string;
  link: string;
  clienteId: string;
  temTelefone: boolean;
  comprovante: { texto: string; link: string };
}

async function painelNovo(nome = "Dudus da Vila") {
  const neg = await criarNegocio(banco, nome);
  const token = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30 });
  const pedir = async <T = Resposta>(metodo: string, caminho: string, corpo?: unknown) => {
    const envio = corpo === undefined ? {} : { body: JSON.stringify(corpo), headers: { "content-type": "application/json" } };
    const r = await app.request(`/api/painel/${token}${caminho}`, { method: metodo, ...envio });
    return { status: r.status, json: (await r.json()) as T };
  };
  return { neg, pedir };
}

const vendaPara = (telefone?: string) => ({
  clienteNovo: { nome: "Ana Paula", telefone },
  itens: [{ nome: "dudu", quantidade: 3, precoCentavos: 250 }],
});

describe("texto do comprovante", () => {
  const texto = (venda = exemploLancamento(), saldo = 2000, modelo?: string) =>
    mensagemComprovante({ cliente: exemploCliente(), negocio: "Dudus da Vila", venda, saldo, modelo });

  it("fiado, com o saldo total", () => {
    expect(texto()).toBe(
      "Oi, Ana! Anotei sua compra de 12/11:\n• 3 dudu: R$ 7,50\nTotal: *R$ 7,50*\nFicou anotado no fiado. Saldo total: R$ 20,00.\n\n" +
        "Obrigado(a) pela preferência! — Dudus da Vila",
    );
  });

  it("paga na hora não fala do que ela deve de outras compras", () => {
    const paga = texto(exemploLancamento({ valor_centavos: 0, pago_na_hora_centavos: 750 }));
    expect(paga).toContain("\nPago ✅\n");
    expect(paga).not.toContain("Saldo");
  });

  it("parte paga; mandado depois de quitar, diz que está quitado", () => {
    const parte = exemploLancamento({ valor_centavos: 250, pago_na_hora_centavos: 500 });
    expect(texto(parte, 250)).toContain("Pagou R$ 5,00, ficou R$ 2,50 anotado. Saldo total: R$ 2,50.");
    expect(texto(parte, 0)).toContain("ficou R$ 2,50 anotado. Hoje está tudo quitado ✅");
  });

  it("valor combinado: o preço do item não aparece, porque não bate com o total", () => {
    expect(texto(exemploLancamento({ total_centavos: 500, valor_centavos: 500 }))).toContain("\n• 3 dudu\nTotal: *R$ 5,00*");
  });

  it("texto da dona, e o link com o telefone", () => {
    const neg = exemploNegocio({ modelo_comprovante: "{nome}: {total}" });
    const c = montarComprovante(neg, exemploCliente({ telefone: "5581999991234" }), exemploLancamento(), 750);
    expect(c).toEqual({ texto: "Ana: R$ 7,50", link: `https://wa.me/5581999991234?text=${encodeURIComponent("Ana: R$ 7,50")}` });
  });
});

describe("comprovante no painel", () => {
  it("vem na resposta da venda e sai igual pelo histórico", async () => {
    const { pedir } = await painelNovo();
    const venda = (await pedir("POST", "/vendas", vendaPara("81 99999-1234"))).json;
    expect(venda.temTelefone).toBe(true);
    expect(venda.comprovante.link).toMatch(/^https:\/\/wa\.me\/5581999991234\?text=Oi/);
    const extrato = (await pedir<ExtratoPainel>("GET", `/clientes/${venda.clienteId}`)).json;
    expect((await pedir("GET", `/vendas/${extrato.historico[0]!.id}/comprovante`)).json).toEqual(venda.comprovante);
  });

  it("sem telefone avisa a tela; texto de Ajustes vale na próxima venda", async () => {
    const { pedir } = await painelNovo();
    await pedir("PATCH", "/ajustes", { modeloComprovante: "Valeu, {nome}!" });
    expect((await pedir("POST", "/vendas", vendaPara())).json).toMatchObject({
      temTelefone: false,
      comprovante: { texto: "Valeu, Ana!", link: expect.stringMatching(/^https:\/\/wa\.me\/\?text=/) },
    });
  });

  it("404 para venda desfeita, de outro negócio, pagamento e id malformado", async () => {
    const { neg, pedir } = await painelNovo();
    const outro = await painelNovo("Outro");
    const { clienteId } = (await pedir("POST", "/vendas", vendaPara())).json;
    await pedir("POST", "/pagamentos", { clienteId, valorCentavos: 100 });
    const [pagamento, venda] = (await pedir<ExtratoPainel>("GET", `/clientes/${clienteId}`)).json.historico;
    const comprovante = (id: string, p = pedir) => p("GET", `/vendas/${id}/comprovante`).then((r) => r.status);
    expect(await comprovante(venda!.id)).toBe(200);
    expect(await comprovante(venda!.id, outro.pedir)).toBe(404);
    expect(await comprovante(pagamento!.id)).toBe(404);
    expect(await comprovante("nao-e-uuid")).toBe(404);
    await pedir("POST", "/desfazer");
    await pedir("POST", "/desfazer");
    expect(await vendaPorId(banco, neg.id, venda!.id)).toBeNull();
    expect(await comprovante(venda!.id)).toBe(404);
  });
});
