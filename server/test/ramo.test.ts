import { describe, expect, it } from "vitest";
import { resultadoPeriodo } from "../src/dominio/lucro.js";
import { vocabularioDo } from "../src/dominio/ramo.js";
import { resumoMes } from "../src/dominio/textos.js";
import { textoCustoEMargem } from "../src/mcp/ferramentas/catalogo.js";
import { textoSimulacao } from "../src/mcp/ferramentas/lucro.js";
import { textoNegocio } from "../src/mcp/ferramentas/negocio.js";
import { instrucoesPara } from "../src/mcp/servidor.js";
import { exemploNegocio, exemploProduto } from "./apoio/exemplos.js";

describe("ramo do negócio", () => {
  const opts = { mes: "Novembro", diaHoje: 20, diasRestantes: 10, ramo: "servicos", noFiado: 0 } as const;

  it("serviços: o resumo do mês fala em serviços, com as mesmas contas", () => {
    const r = resultadoPeriodo([{ qtd: 1, precoCentavos: 5000, custoCentavos: 1000 }], 40000);
    const servicos = resumoMes(r, opts);
    expect(servicos).toContain("(≈ 10 serviços no mês)");
    expect(servicos.replaceAll("serviços", "unidades")).toBe(resumoMes(r, { ...opts, ramo: "produtos" }));
  });

  it("serviços: os exemplos não falam de dudu nem de freezer", () => {
    const semCusto = resumoMes(resultadoPeriodo([], 0), opts);
    const textos = [semCusto, instrucoesPara("dono", "servicos"), instrucoesPara("membro", "servicos")];
    for (const t of textos) expect(t).not.toMatch(/dudu|freezer|EXEMPLO_VENDA|QUEM_CONVERSA/);
    expect(semCusto).toContain(vocabularioDo("servicos").exemploConta);
    expect(instrucoesPara("dono")).toContain("3 dudu de morango");
  });

  it("serviços: simulação, margem e ficha do negócio", () => {
    expect(textoSimulacao({ precoCentavos: 800, custoCentavos: 299, fixosCentavos: 100000 }, "servicos")).toContain(
      "≈ 200 serviços no mês",
    );
    expect(textoCustoEMargem(exemploProduto(), "servicos")).toContain("por serviço (66%)");
    expect(textoNegocio(exemploNegocio({ ramo: "servicos" }))).toContain("\nRamo: serviços\n");
  });
});
