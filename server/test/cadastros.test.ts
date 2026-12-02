import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { editarProduto, resolverProduto, salvarProduto } from "../src/dominio/catalogo.js";
import {
  atualizarCliente,
  buscarClientesComSaldo,
  clientePorId,
  clientesComNome,
  criarCliente,
  nomeJaExiste,
  resolverCliente,
} from "../src/dominio/clientes.js";
import { custosFixosVigentes, definirCustoFixo } from "../src/dominio/custos-fixos.js";
import { registrarCompra } from "../src/dominio/livro.js";
import { ajustarNegocio, criarNegocio, garantirNegocio } from "../src/dominio/negocio.js";
import { criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));

describe("clientes", () => {
  it("cria com todos os dados; texto vazio e limite 0 viram nada", async () => {
    const n = await criarNegocio(banco, "Teste");
    const c = await criarCliente(banco, n.id, " Ana ", {
      telefone: "5581999991234",
      apelidosNovos: ["Aninha"],
      limiteCentavos: 0,
      endereco: " ",
      observacao: "paga dia 5",
    });
    expect(c).toMatchObject({ nome: "Ana", apelidos: ["Aninha"], limite_centavos: null, endereco: null, observacao: "paga dia 5" });
    await expect(criarCliente(banco, n.id, "   ")).rejects.toThrow('Nome do cliente vazio (recebi "   "');
  });

  it("atualiza só o que veio; null apaga; apelidos somam", async () => {
    const n = await criarNegocio(banco, "Teste");
    const c = await criarCliente(banco, n.id, "Ana", { telefone: "5581999991234", apelidosNovos: ["Aninha"], observacao: "x" });
    const a = await atualizarCliente(banco, c.id, { apelidosNovos: ["Ana da rua 7", "Aninha"], limiteCentavos: 3000 });
    expect(a).toMatchObject({ telefone: "5581999991234", limite_centavos: 3000, observacao: "x" });
    expect([...a.apelidos].sort()).toEqual(["Ana da rua 7", "Aninha"]);
    const b = await atualizarCliente(banco, c.id, { telefone: null, observacao: "", nome: "Ana Paula" });
    expect(b).toMatchObject({ nome: "Ana Paula", telefone: null, observacao: null, limite_centavos: 3000 });
  });

  it("busca por id só no próprio negócio; nome sem acento; nome repetido", async () => {
    const n = await criarNegocio(banco, "A");
    const outro = await criarNegocio(banco, "B");
    const c = await criarCliente(banco, n.id, "Josué");
    expect(await clientePorId(banco, n.id, c.id)).toMatchObject({ nome: "Josué" });
    expect(await clientePorId(banco, outro.id, c.id)).toBeNull();
    expect(await clientePorId(banco, n.id, "nao-e-uuid")).toBeNull();
    expect((await clientesComNome(banco, n.id, "josue")).map((x) => x.id)).toEqual([c.id]);
    expect(await nomeJaExiste(banco, n.id, "JOSUÉ")).toBe(true);
    expect(await nomeJaExiste(banco, n.id, "Josué", c.id)).toBe(false); // renomear a própria cliente pode
  });

  it("arquivada some da busca, mas o extrato ainda acha", async () => {
    const n = await criarNegocio(banco, "A");
    const c = await criarCliente(banco, n.id, "Bia");
    await banco.query("update cliente set arquivado = true where id = $1", [c.id]);
    expect(await clientePorId(banco, n.id, c.id)).toBeNull();
    expect(await clientePorId(banco, n.id, c.id, true)).toMatchObject({ nome: "Bia" });
  });

  it("busca com saldo, por trecho e por apelido", async () => {
    const n = await criarNegocio(banco, "A");
    const ana = await criarCliente(banco, n.id, "Ana Paula", { apelidosNovos: ["Aninha"] });
    await criarCliente(banco, n.id, "Bia");
    await registrarCompra(banco, {
      negocioId: n.id,
      clienteId: ana.id,
      ocorreuEm: "2026-11-01",
      itens: [{ nome: "dudu", qtd: 2, precoCentavos: 250 }],
    });
    expect((await buscarClientesComSaldo(banco, n.id)).map((c) => [c.nome, c.saldo])).toEqual([
      ["Ana Paula", 500],
      ["Bia", 0],
    ]);
    expect((await buscarClientesComSaldo(banco, n.id, "paula")).map((c) => c.nome)).toEqual(["Ana Paula"]);
    expect((await buscarClientesComSaldo(banco, n.id, "aninha")).map((c) => c.nome)).toEqual(["Ana Paula"]);
  });

  it("resolve por nome, apelido, primeiro nome e trecho; parecido só sugere", async () => {
    const n = await criarNegocio(banco, "A");
    await criarCliente(banco, n.id, "Ana Paula", { apelidosNovos: ["Aninha"] });
    await criarCliente(banco, n.id, "Marcos");
    expect(await resolverCliente(banco, n.id, "ana paula")).toMatchObject({ tipo: "unico", como: "nome" });
    expect(await resolverCliente(banco, n.id, "Aninha")).toMatchObject({ tipo: "unico", como: "apelido" });
    expect(await resolverCliente(banco, n.id, "ana")).toMatchObject({ tipo: "unico", como: "primeiro_nome" });
    expect(await resolverCliente(banco, n.id, "paula")).toMatchObject({ tipo: "ambiguo" }); // trecho nunca grava sozinho
    expect(await resolverCliente(banco, n.id, "Marco")).toMatchObject({ tipo: "ambiguo" });
    expect(await resolverCliente(banco, n.id, "Zeca")).toEqual({ tipo: "nenhum", parecidos: [] });
  });
});

describe("negócio", () => {
  it("garante pelo número do WhatsApp, uma vez só", async () => {
    const a = await garantirNegocio(banco, "5581999990000");
    const b = await garantirNegocio(banco, "5581999990000");
    expect([a.novo, b.novo]).toEqual([true, false]);
    expect(b.negocio.id).toBe(a.negocio.id);
  });
  it("ajusta só os campos informados", async () => {
    const n = await criarNegocio(banco, "Dudus");
    await ajustarNegocio(banco, n.id, { pixChave: "a@b.c", metaLucroCentavos: 100000 });
    const r = await ajustarNegocio(banco, n.id, { pixCidade: "Recife" });
    expect(r).toMatchObject({ nome: "Dudus", pix_chave: "a@b.c", pix_cidade: "Recife", meta_lucro_centavos: 100000 });
  });
});

describe("catálogo e contas fixas", () => {
  it("produto: cria, atualiza pelo nome sem acento, e explica o que falta", async () => {
    const n = await criarNegocio(banco, "A");
    expect((await salvarProduto(banco, n.id, { nome: "Dudu de Maracujá", precoCentavos: 250 })).criado).toBe(true);
    const r = await salvarProduto(banco, n.id, { nome: "dudu de maracuja", custoCentavos: 90, apelidos: ["maracuja"] });
    expect(r).toMatchObject({ criado: false, produto: { preco_centavos: 250, custo_centavos: 90, apelidos: ["maracuja"] } });
    await expect(salvarProduto(banco, n.id, { nome: "Bolo" })).rejects.toThrow('Produto "Bolo" não existe; informe o preço');
    await expect(salvarProduto(banco, n.id, { nome: " " })).rejects.toThrow('Nome do produto vazio (recebi " "');
    expect(await resolverProduto(banco, n.id, "maracuja")).toMatchObject({ tipo: "unico", como: "apelido" });
  });

  it("produto: editar pelo id renomeia, mas não para um nome que já existe", async () => {
    const n = await criarNegocio(banco, "A");
    const { produto: dudu } = await salvarProduto(banco, n.id, { nome: "Dudu", precoCentavos: 250, custoCentavos: 80 });
    await salvarProduto(banco, n.id, { nome: "Bolo", precoCentavos: 800 });
    const r = await editarProduto(banco, n.id, dudu.id, { nome: "Dudu de uva", precoCentavos: 300 });
    expect(r).toMatchObject({ tipo: "ok", produto: { nome: "Dudu de uva", preco_centavos: 300, custo_centavos: 80 } });
    expect(await editarProduto(banco, n.id, dudu.id, { nome: "bolo", precoCentavos: 300 })).toEqual({ tipo: "nome_repetido" });
    const outro = await criarNegocio(banco, "B");
    expect(await editarProduto(banco, outro.id, dudu.id, { nome: "X", precoCentavos: 1 })).toEqual({ tipo: "nao_encontrado" });
    // salvarProduto (chat) atualiza pelo nome sem trocar a grafia cadastrada
    expect((await salvarProduto(banco, n.id, { nome: "DUDU DE UVA", precoCentavos: 350 })).produto.nome).toBe("Dudu de uva");
  });

  it("conta fixa: corrigir no mesmo dia troca; dia seguinte fecha a antiga; 0 encerra", async () => {
    const n = await criarNegocio(banco, "A");
    await definirCustoFixo(banco, n.id, "Luz", 9000, "2026-11-01");
    await definirCustoFixo(banco, n.id, "luz", 9500, "2026-11-01");
    expect((await custosFixosVigentes(banco, n.id, "2026-11-01")).map((f) => f.valor_centavos)).toEqual([9500]);
    await definirCustoFixo(banco, n.id, "Luz", 12000, "2026-12-01");
    expect((await custosFixosVigentes(banco, n.id, "2026-11-30")).map((f) => f.valor_centavos)).toEqual([9500]);
    expect((await custosFixosVigentes(banco, n.id, "2026-12-01")).map((f) => f.valor_centavos)).toEqual([12000]);
    await definirCustoFixo(banco, n.id, "Luz", 0, "2027-01-01");
    expect(await custosFixosVigentes(banco, n.id, "2027-01-01")).toEqual([]);
    await expect(definirCustoFixo(banco, n.id, "Luz", -1, "2027-01-01")).rejects.toThrow("negativo (recebi -1");
  });
});
