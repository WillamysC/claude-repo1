import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { cpfValido, normalizarChavePix } from "../src/dominio/chave-pix.js";
import { criarCliente } from "../src/dominio/clientes.js";
import { adicionarMembro, criarUsuario, donoPrincipal } from "../src/dominio/equipe.js";
import { camposDesconhecidos, MODELO_COBRANCA_PADRAO, modeloParaGravar, preencherCobranca } from "../src/dominio/modelo-cobranca.js";
import { ajustarNegocio, criarNegocio } from "../src/dominio/negocio.js";
import { mensagemCobranca } from "../src/dominio/textos.js";
import { ajusteDoPedido, contaRepetida, type AjustesPainel } from "../src/painel/escrita/ajustes.js";
import type { ExtratoPainel, ResumoPainel } from "../src/painel/resumo.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { exemploCliente, exemploLancamento } from "./apoio/exemplos.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco });

async function preparar() {
  const neg = await criarNegocio(banco, "Sial Gourmet");
  const token = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30 });
  const pedir = async <T = AjustesPainel & { erro?: string }>(metodo: string, caminho: string, corpo?: unknown, tk = token) => {
    const r = await app.request(`/api/painel/${tk}${caminho}`, {
      method: metodo,
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo), headers: { "content-type": "application/json" } }),
    });
    return { status: r.status, json: (await r.json()) as T };
  };
  return { neg, pedir, salvar: (corpo: unknown) => pedir("PATCH", "/ajustes", corpo) };
}

describe("chave Pix", () => {
  it.each([
    ["(81) 99999-1234", "+5581999991234"],
    ["81 99999-1234", "+5581999991234"],
    ["81999991234", "+5581999991234"],
    ["+55 81 99999-1234", "+5581999991234"],
    ["529.982.247-25", "52998224725"],
    ["11144477735", "11144477735"],
    ["12.345.678/0001-95", "12345678000195"],
    [" Dudus@Exemplo.com ", "dudus@exemplo.com"],
    ["123E4567-E89B-12D3-A456-426614174000", "123e4567-e89b-12d3-a456-426614174000"],
  ])("%s → %s", (digitada, chave) => expect(normalizarChavePix(digitada)).toEqual({ ok: true, chave }));

  it("recusa o que não é chave, dizendo o que recebeu", () => {
    for (const ruim of ["minha chave", "123", "111.111.111-11", "12345678901"])
      expect(normalizarChavePix(ruim)).toEqual({ ok: false, erro: expect.stringContaining(`recebi "${ruim}"`) });
  });

  it("11 números que servem para CPF e celular: pergunta em vez de escolher", () => {
    expect(cpfValido("11987654390")).toBe(false);
    const ambiguo = Array.from({ length: 100 }, (_, i) => `119876543${String(i).padStart(2, "0")}`).find(cpfValido)!;
    expect(normalizarChavePix(ambiguo)).toMatchObject({ ok: false, erro: expect.stringContaining("CPF ou celular") });
    expect(normalizarChavePix(`+55${ambiguo}`)).toEqual({ ok: true, chave: `+55${ambiguo}` });
    const pontuado = ambiguo.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
    expect(normalizarChavePix(pontuado)).toEqual({ ok: true, chave: ambiguo });
  });
});

describe("texto da cobrança", () => {
  const base = {
    cliente: exemploCliente(),
    negocio: "Dudus",
    abertos: [{ lancamento: exemploLancamento(), restaCentavos: 750 }],
    saldo: 750,
  };

  it("o padrão sai igual ao de antes da tela Ajustes, com e sem Pix", () => {
    const comeco =
      "Oi, Ana! Tudo bem? 😊\nPassando pra lembrar do que ficou anotado aqui no Dudus:\n• 12/11: 3 dudu (R$ 7,50)\nTotal em aberto: *R$ 7,50*\n\n";
    const fim = "Qualquer coisa me chama. Obrigado(a)!";
    expect(mensagemCobranca(base)).toBe(comeco + fim);
    expect(mensagemCobranca({ ...base, pix: "0002" })).toBe(`${comeco}Pix copia e cola (já com o valor):\n0002\n\n${fim}`);
  });

  it("texto da dona; nome com cifrão ou chaves sai como foi escrito", () => {
    expect(mensagemCobranca({ ...base, modelo: "{nome}, são {valor}" })).toBe("Ana, são R$ 7,50");
    const valores = { nome: "$& {pix}", negocio: "", itens: "", valor: "", pix: "P" };
    expect(preencherCobranca("Oi, {nome}!", valores)).toBe("Oi, $& {pix}!");
  });

  it("campo desconhecido é achado; padrão ou vazio grava null", () => {
    expect(camposDesconhecidos("{nome} {nmoe} {}")).toEqual(["{nmoe}", "{}"]);
    expect([modeloParaGravar(MODELO_COBRANCA_PADRAO.replace(/\n/g, "\r\n")), modeloParaGravar("  "), modeloParaGravar(" Oi ")]).toEqual([
      null,
      null,
      "Oi",
    ]);
  });
});

describe("tela Ajustes", () => {
  it("negócio novo abre com os padrões", async () => {
    const { pedir } = await preparar();
    expect((await pedir("GET", "/ajustes")).json).toEqual({
      nome: "Sial Gourmet",
      ramo: "produtos",
      pixChave: null,
      pixNome: null,
      pixCidade: null,
      faltasDoPix: ["chave Pix", "nome do recebedor do Pix", "cidade do Pix"],
      diasCobrar: 7,
      metaLucro: null,
      modeloCobranca: MODELO_COBRANCA_PADRAO,
      modeloPadrao: MODELO_COBRANCA_PADRAO,
      contasFixas: [],
    });
  });

  it("salvar um cartão não mexe nos outros, e vazio apaga", async () => {
    const { salvar } = await preparar();
    const pix = { nome: "Sial Doces", pixChave: "(81) 99999-1234", pixNome: "Lucia", pixCidade: "Recife", diasCobrar: 15 };
    expect((await salvar(pix)).json).toMatchObject({ ...pix, pixChave: "+5581999991234", faltasDoPix: [] });
    expect((await salvar({ metaLucroCentavos: 50000 })).json).toMatchObject({ metaLucro: 50000, pixCidade: "Recife", diasCobrar: 15 });
    expect((await salvar({ metaLucroCentavos: null, pixCidade: "" })).json).toMatchObject({
      metaLucro: null,
      pixCidade: null,
      pixNome: "Lucia",
      faltasDoPix: ["cidade do Pix"],
    });
  });

  it("contas fixas: cadastra, muda o valor e encerra com 0; as que não vieram ficam", async () => {
    const { salvar } = await preparar();
    const conta = (nome: string, valorCentavos: number) => ({ nome, valorCentavos });
    await salvar({ contasFixas: [conta("Luz", 9000), conta("Gás", 12000)] });
    const r = await salvar({ contasFixas: [conta("luz", 9500), conta("Gás", 0), conta("MEI", 7600)] });
    expect(r.json.contasFixas).toEqual([
      { nome: "Luz", valor: 9500 },
      { nome: "MEI", valor: 7600 },
    ]);
    expect((await salvar({ contasFixas: [] })).json.contasFixas).toHaveLength(2);
  });

  it("prazo e texto novos valem no início e na cobrança", async () => {
    const { neg, pedir, salvar } = await preparar();
    const ana = await criarCliente(banco, neg.id, "Ana Paula");
    await pedir("POST", "/vendas", { clienteId: ana.id, itens: [{ nome: "dudu", quantidade: 1, precoCentavos: 250 }] });
    await salvar({ diasCobrar: 20, modeloCobranca: "{nome}, faltam {valor}" });
    expect((await pedir<ResumoPainel>("GET", "")).json.negocio.diasCobrar).toBe(20);
    expect((await pedir<ExtratoPainel>("GET", `/clientes/${ana.id}`)).json.cobranca!.texto).toBe("Ana, faltam R$ 2,50");
  });

  it("ramo: salva, chega no resumo e recusa o que não existe", async () => {
    const { pedir, salvar } = await preparar();
    expect((await salvar({ ramo: "servicos" })).json.ramo).toBe("servicos");
    expect((await pedir<ResumoPainel>("GET", "")).json.negocio.ramo).toBe("servicos");
    expect((await salvar({ ramo: "igreja" })).status).toBe(400);
  });

  it("pedido com erro não grava nada", async () => {
    const { salvar } = await preparar();
    const contasFixas = [{ nome: "Luz", valorCentavos: 9000 }];
    const ruins = [
      { contasFixas, pixChave: "abc" },
      { contasFixas, modeloCobranca: "Oi {fulana}" },
      { contasFixas: [...contasFixas, { nome: " LUZ", valorCentavos: 1 }] },
      { contasFixas, diasCobrar: 0 },
      { contasFixas, nome: " " },
    ];
    for (const ruim of ruins) expect((await salvar(ruim)).status).toBe(400);
    expect(await contarLinhas(banco, "custo_fixo")).toBe(0);
  });

  it("quem é da equipe não vê nem muda", async () => {
    const { neg, pedir } = await preparar();
    const bia = await criarUsuario(banco, { nome: "Bia" });
    await adicionarMembro(banco, neg.id, bia.id, "membro", (await donoPrincipal(banco, neg.id))!.id);
    const daBia = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30, usuarioId: bia.id });
    expect((await pedir("GET", "/ajustes", undefined, daBia)).status).toBe(403);
    expect((await pedir("PATCH", "/ajustes", { pixChave: "golpe@exemplo.com" }, daBia)).status).toBe(403);
  });

  it("chave antiga fora do formato não trava os outros campos", () => {
    const r = ajusteDoPedido({ pixChave: "chave antiga", pixNome: "Lucia" }, { pix_chave: "chave antiga" });
    expect(r).toMatchObject({ ok: true, valor: { pixChave: undefined, pixNome: "Lucia" } });
  });

  it("conta repetida, sem ligar para acento e maiúscula", () => {
    expect(contaRepetida([{ nome: "Gás" }, { nome: "gas" }])).toBe("gas");
    expect(contaRepetida([{ nome: "Gás" }, { nome: "Luz" }])).toBeUndefined();
  });

  it("ajustarNegocio sem nenhum campo só devolve o negócio", async () => {
    const { neg } = await preparar();
    expect((await ajustarNegocio(banco, neg.id, {})).nome).toBe("Sial Gourmet");
  });
});
