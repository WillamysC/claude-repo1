import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso, revogarAcessos } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { hojeEm } from "../src/dominio/datas.js";
import { criarLogJson } from "../src/log.js";
import { SaidaLogFalsa } from "./apoio/falsos.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));

const app = criarApp({ banco });

async function conectar(token: string) {
  const transporte = new StreamableHTTPClientTransport(new URL(`http://caderninho.test/mcp/${token}`), {
    fetch: async (url, init) => app.request(url.toString(), init),
  });
  const cliente = new Client({ name: "teste", version: "1" });
  await cliente.connect(transporte);
  const chamar = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await cliente.callTool({ name, arguments: args });
    return (r.content as { type: string; text: string }[]).map((c) => c.text).join("\n");
  };
  return { cliente, chamar };
}

async function novoNegocio(nome = "Dudus da Vila") {
  const n = await criarNegocio(banco, nome);
  return { negocio: n, token: await criarAcesso(banco, n.id) };
}

describe("conector MCP", () => {
  it("recusa link inválido ou revogado", async () => {
    expect((await app.request("/mcp/link-que-nao-existe-123456789", { method: "POST", body: "{}" })).status).toBe(401);
    const { negocio, token } = await novoNegocio();
    await revogarAcessos(banco, negocio.id);
    await expect(conectar(token)).rejects.toThrow();
  });

  it("aceita o link com barra no final e registra a chamada sem expor o código", async () => {
    const { token } = await novoNegocio();
    const saida = new SaidaLogFalsa();
    const appLog = criarApp({ banco, log: criarLogJson(saida) });
    const corpo = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    });
    const r = await appLog.request(`/mcp/${token}/`, {
      method: "POST",
      body: corpo,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "Claude-User" },
    });
    expect(r.status).toBe(200);
    await appLog.request("/ping");
    expect(saida.objetos).toHaveLength(1);
    expect(saida.objetos[0]).toMatchObject({
      nivel: "info",
      mensagem: "requisição",
      metodo: "POST",
      caminho: `/mcp/${token.slice(0, 4)}…`,
      status: 200,
      agente: "Claude-User",
    });
    expect(saida.objetos[0]!.duracaoMs).toEqual(expect.any(Number));
    expect(saida.linhas[0]).not.toContain(token);
  });

  it("anuncia as ferramentas e as instruções", async () => {
    const { token } = await novoNegocio();
    const { cliente } = await conectar(token);
    const nomes = (await cliente.listTools()).tools.map((t) => t.name).sort();
    expect(nomes).toEqual([
      "buscar_clientes",
      "cadastrar_cliente",
      "cadastrar_clientes_em_lote",
      "configurar_negocio",
      "consultar_cliente",
      "definir_custo_fixo",
      "desfazer_ultimo",
      "gerar_cobranca",
      "link_painel",
      "listar_devedores",
      "listar_produtos",
      "registrar_pagamento",
      "registrar_venda",
      "remover_produto",
      "resumo_do_mes",
      "salvar_produto",
      "salvar_produtos_em_lote",
      "simular_preco",
    ]);
    const leitura = (await cliente.listTools()).tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(leitura).toContain("listar_devedores");
    expect(leitura).not.toContain("registrar_venda");
    expect(cliente.getInstructions()).toMatch(/NADA FOI ANOTADO/);
  });

  it("dia de trabalho: produtos, vendas, dúvidas, pagamento, desfazer, cobrança e lucro", async () => {
    const { token, negocio } = await novoNegocio();
    const { chamar } = await conectar(token);
    const hoje = hojeEm(negocio.fuso);

    expect(await chamar("configurar_negocio", { pix_chave: "dudus@exemplo.com", pix_nome: "Maria Dudus", pix_cidade: "Recife" })).toContain(
      "Pix: dudus@exemplo.com",
    );
    expect(await chamar("salvar_produto", { nome: "Dudu de morango", preco: 2.5, custo: 0.85 })).toBe(
      "✅ Produto cadastrado: Dudu de morango · R$ 2,50 · custo R$ 0,85 · margem R$ 1,65 por unidade (66%)",
    );
    await chamar("salvar_produto", { nome: "Dudu de leite ninho", preco: 3, custo: 1.1 });

    // Cliente que não existe: não grava, pergunta.
    let t = await chamar("registrar_venda", { cliente: "Ana Paula", itens: [{ produto: "morango", quantidade: 3 }] });
    expect(t).toMatch(/^NADA FOI ANOTADO\. Não achei cliente "Ana Paula"/);
    expect(t).toContain("Pergunte se é cliente nova");
    expect(t).not.toContain("um desses");
    // Pagamento de quem não está no caderno não sugere "cliente nova".
    t = await chamar("registrar_pagamento", { cliente: "Josué", valor: 10 });
    expect(t).toContain("Pagamento só se anota para quem já está no caderno");
    expect(t).not.toContain("cliente_novo");
    // Confirmado que é nova:
    t = await chamar("registrar_venda", { cliente: "Ana Paula", cliente_novo: true, itens: [{ produto: "morango", quantidade: 3 }] });
    expect(t).toContain("✅ Ana Paula: 3 Dudu de morango, R$ 7,50, fiado.");
    expect(t).toContain("Ana Paula deve R$ 7,50 no total.");
    expect(t).toContain("Cliente nova cadastrada");

    // "Ana" acha a Ana Paula pelo primeiro nome.
    t = await chamar("registrar_venda", {
      cliente: "ana",
      itens: [{ produto: "ninho", quantidade: 2 }],
      pago_agora: 2,
      forma_pagamento: "pix",
    });
    expect(t).toContain("✅ Ana Paula: 2 Dudu de leite ninho, R$ 6,00, pagou R$ 2,00, R$ 4,00 no fiado.");
    expect(t).toContain("deve R$ 11,50");

    // Mesma venda de novo em seguida: suspeita de repetição.
    t = await chamar("registrar_venda", {
      cliente: "Ana",
      itens: [{ produto: "ninho", quantidade: 2 }],
      pago_agora: 2,
      forma_pagamento: "pix",
    });
    expect(t).toMatch(/^NADA FOI ANOTADO\. Uma venda igual/);

    // Produto ambíguo e produto sem preço.
    t = await chamar("registrar_venda", {
      cliente: "Ana",
      itens: [
        { produto: "dudu", quantidade: 1 },
        { produto: "açaí", quantidade: 1 },
      ],
    });
    expect(t).toContain('"dudu" pode ser: Dudu de leite ninho (R$ 3,00), Dudu de morango (R$ 2,50)');
    expect(t).toContain('"açaí" não está no catálogo');

    // Segunda Ana: agora "Ana" é ambíguo.
    await chamar("cadastrar_cliente", { nome: "Ana Beatriz", telefone: "(81) 98888-7777" });
    t = await chamar("registrar_pagamento", { cliente: "Ana", valor: 5 });
    expect(t).toMatch(/^NADA FOI ANOTADO\. Tem mais de um cliente que pode ser "Ana"/);
    expect(t).toContain("Ana Beatriz (tel. 5581988887777)");

    // Telefone, endereço e observação da Ana Paula.
    t = await chamar("cadastrar_cliente", {
      nome: "ana paula",
      telefone: "81 99999-1234",
      apelidos: ["Aninha"],
      endereco: "Rua 7",
      observacao: "Paga dia 5",
    });
    expect(t).toContain("Ana Paula (tel. 5581999991234) · Rua 7 [id:");
    expect(t).toContain("Observação: Paga dia 5");
    t = await chamar("registrar_pagamento", { cliente: "Aninha", valor: 5, forma_pagamento: "dinheiro" });
    expect(t).toContain("✅ Ana Paula pagou R$ 5,00.\nAna Paula deve R$ 6,50 no total.");

    // Desfaz o pagamento.
    t = await chamar("desfazer_ultimo");
    expect(t).toContain("↩️ Desfeito: pagamento de R$ 5,00 de Ana Paula.");
    expect(t).toContain("deve R$ 11,50");

    t = await chamar("consultar_cliente", { cliente: "Aninha" });
    expect(t).toContain("Observação: Paga dia 5");
    expect(t).toContain("Deve R$ 11,50");
    expect(t).toContain(`- ${hoje.split("-").reverse().join("/")}: R$ 7,50`);

    expect(await chamar("listar_devedores")).toMatch(/^Total no fiado: R\$ 11,50 com 1 cliente\(s\)\n- Ana Paula: R\$ 11,50/);

    // Cobrança com Pix no valor exato e link do WhatsApp da cliente.
    t = await chamar("gerar_cobranca", { cliente: "Ana Paula" });
    expect(t).toContain("Total em aberto: *R$ 11,50*");
    expect(t).toMatch(/540511\.50/); // valor dentro do Pix copia e cola
    expect(t).toContain("https://wa.me/5581999991234?text=");
    expect(await chamar("gerar_cobranca", { cliente: "Ana Beatriz" })).toBe("Ana Beatriz não deve nada. Nada para cobrar.");

    // Lucro.
    await chamar("definir_custo_fixo", { nome: "Luz do freezer", valor_mensal: 90 });
    t = await chamar("definir_custo_fixo", { nome: "Celular", valor_mensal: 50 });
    expect(t).toContain("total R$ 140,00");
    t = await chamar("resumo_do_mes");
    // vendido 7,50 + 6,00 = 13,50; custo 3×0,85 + 2×1,10 = 4,75; margem 8,75/13,50 = 64,8%
    expect(t).toContain("Vendido: R$ 13,50 · margem de 65%");
    expect(t).toContain("Contas fixas: R$ 140,00");
    expect(t).toContain("Ponto de equilíbrio: R$ 216,00");
    expect(t).toContain("Faltam R$ 202,50 pra empatar");
    expect(t).toContain("R$ 11,50 estão no fiado");

    // O exemplo do vídeo.
    t = await chamar("simular_preco", { preco_venda: 8, custo: 2.99, custos_fixos: 1000, margem_desejada_pct: 60 });
    expect(t).toContain("Margem de contribuição: 62,6%");
    expect(t).toContain("ponto de equilíbrio é R$ 1.596,81 (≈ 200 unidades no mês)");
    expect(t).toContain("o preço seria R$ 7,48");

    const origens = await banco.query("select distinct origem from lancamento");
    expect(origens.rows).toEqual([{ origem: "mcp" }]);
  });

  it("venda sem cliente: só quando a pessoa diz, e sempre paga", async () => {
    const { token } = await novoNegocio();
    const { chamar } = await conectar(token);
    await chamar("salvar_produto", { nome: "Coxinha", preco: 5 });
    const itens = [{ produto: "coxinha", quantidade: 2 }];
    expect(await chamar("registrar_venda", { itens })).toMatch(/^NADA FOI ANOTADO\. Pergunte para quem foi a venda/);
    expect(await chamar("registrar_venda", { itens, cliente: "Ana", sem_cliente: true })).toMatch(/^NADA FOI ANOTADO.*não os dois/);
    expect(await chamar("registrar_venda", { itens, sem_cliente: true, pago_agora: 4 })).toMatch(/^NADA FOI ANOTADO.*toda paga/);
    const t = await chamar("registrar_venda", { itens, sem_cliente: true, forma_pagamento: "pix" });
    expect(t).toBe("✅ Venda sem cliente: 2 Coxinha, R$ 10,00, pago.\nSe errou, é só pedir para desfazer.");
    expect(await chamar("desfazer_ultimo")).toBe("↩️ Desfeito: 2 Coxinha (R$ 10,00), venda sem cliente.");
  });

  it("ramo: muda pelo chat e vale na hora e nas instruções da próxima conversa", async () => {
    const { token } = await novoNegocio("Unhas da Bia");
    const { chamar } = await conectar(token);
    expect(await chamar("configurar_negocio", { ramo: "servicos" })).toContain("Ramo: serviços");
    expect(await chamar("salvar_produto", { nome: "Pé e mão", preco: 50, custo: 5 })).toContain("por serviço");
    expect((await conectar(token)).cliente.getInstructions()).toContain("a Ana fez pé e mão");
  });

  it("um negócio não enxerga o caderno do outro", async () => {
    const a = await novoNegocio("Dudus da Vila");
    const b = await novoNegocio("Frio Certo");
    const ca = await conectar(a.token);
    const cb = await conectar(b.token);
    await ca.chamar("cadastrar_cliente", { nome: "Josué" });
    await ca.chamar("salvar_produto", { nome: "Dudu", preco: 2 });
    expect(await cb.chamar("buscar_clientes")).toBe("Nenhum cliente cadastrado ainda.");
    expect(await cb.chamar("registrar_venda", { cliente: "Josué", itens: [{ produto: "Dudu", quantidade: 1 }] })).toMatch(
      /^NADA FOI ANOTADO/,
    );
    const josue = (await banco.query<{ id: string }>("select id from cliente where nome = 'Josué'")).rows[0]!.id;
    // Nem pelo id.
    expect(await cb.chamar("consultar_cliente", { cliente: josue })).toMatch(/Não achei/);
  });

  it("recusa data no futuro e valores absurdos", async () => {
    const { token } = await novoNegocio();
    const { chamar, cliente } = await conectar(token);
    await chamar("cadastrar_cliente", { nome: "Bia" });
    await chamar("salvar_produto", { nome: "Dudu", preco: 2 });
    expect(await chamar("registrar_venda", { cliente: "Bia", itens: [{ produto: "Dudu", quantidade: 1 }], data: "2999-01-01" })).toMatch(
      /está no futuro/,
    );
    const r = await cliente.callTool({
      name: "registrar_venda",
      arguments: { cliente: "Bia", itens: [{ produto: "Dudu", quantidade: -1 }] },
    });
    expect(r.isError).toBe(true);
    expect(await chamar("registrar_venda", { cliente: "Bia", itens: [{ produto: "Dudu", quantidade: 2 }], pago_agora: 10 })).toMatch(
      /maior que a venda/,
    );
    expect(await contarLinhas(banco, "lancamento")).toBe(0);
  });

  it("cadastro em lote: clientes e produtos de uma vez", async () => {
    const { token } = await novoNegocio();
    const { chamar } = await conectar(token);
    await chamar("cadastrar_cliente", { nome: "Ana Paula" });
    const t = await chamar("cadastrar_clientes_em_lote", {
      clientes: [
        { nome: "Bia", telefone: "81 98888-1111", endereco: "Rua 7" },
        { nome: "ana paula" },
        { nome: "Carla", telefone: "123", observacao: "Paga sexta" },
        { nome: "BIA" },
      ],
    });
    expect(t).toBe(
      '✅ 2 cliente(s) cadastrada(s): Bia, Carla.\nJá estavam no caderno (puladas): ana paula, BIA.\nTelefone não reconhecido, cadastradas sem telefone: Carla ("123").',
    );
    const r = await banco.query("select nome, telefone, endereco, observacao from cliente order by nome");
    expect(r.rows).toEqual([
      { nome: "Ana Paula", telefone: null, endereco: null, observacao: null },
      { nome: "Bia", telefone: "5581988881111", endereco: "Rua 7", observacao: null },
      { nome: "Carla", telefone: null, endereco: null, observacao: "Paga sexta" },
    ]);
    const p = await chamar("salvar_produtos_em_lote", {
      produtos: [
        { nome: "Bolo", preco: 8, custo: 3 },
        { nome: "Torta", preco: 9 },
        { nome: "bolo", preco: 8.5 },
      ],
    });
    expect(p).toBe(
      "✅ 3 produto(s):\n- novo: Bolo · R$ 8,00 · custo R$ 3,00\n- novo: Torta · R$ 9,00\n- atualizado: Bolo · R$ 8,50 · custo R$ 3,00",
    );
  });

  it("venda recusada não deixa cliente nova cadastrada", async () => {
    const { token } = await novoNegocio();
    const { chamar } = await conectar(token);
    await chamar("salvar_produto", { nome: "Dudu", preco: 2 });
    let t = await chamar("registrar_venda", { cliente: "Zeca", cliente_novo: true, itens: [{ produto: "açaí", quantidade: 1 }] });
    expect(t).toMatch(/^NADA FOI ANOTADO\. "açaí" não está no catálogo/);
    t = await chamar("registrar_venda", {
      cliente: "Zeca",
      cliente_novo: true,
      itens: [{ produto: "Dudu", quantidade: 1 }],
      pago_agora: 50,
    });
    expect(t).toMatch(/maior que a venda/);
    expect(await contarLinhas(banco, "cliente")).toBe(0);
  });
});
