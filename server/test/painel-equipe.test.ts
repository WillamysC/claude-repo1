import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso, criarAcessoAdmin, sessaoPorToken } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { salvarProduto } from "../src/dominio/catalogo.js";
import { criarCliente } from "../src/dominio/clientes.js";
import { adicionarMembro, criarUsuario, donoPrincipal } from "../src/dominio/equipe.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { liberarEquipe, tornarAdmin } from "../src/dominio/plataforma.js";
import { instrucoesPara } from "../src/mcp/servidor.js";
import { resumoParaPapel, vocePainel } from "../src/painel/papel.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { exemploNegocio } from "./apoio/exemplos.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));
const app = criarApp({ banco, publicUrl: "https://caderninho.test" });

type Json = Record<string, unknown>;

/** Cliente HTTP do painel de uma pessoa. */
function painelDe(token: string) {
  const pedir = async (metodo: string, caminho = "", corpo?: unknown): Promise<{ status: number; json: Json }> => {
    const init =
      corpo === undefined
        ? { method: metodo }
        : { method: metodo, body: JSON.stringify(corpo), headers: { "content-type": "application/json" } };
    const r = await app.request(`/api/painel/${token}${caminho}`, init);
    return { status: r.status, json: (await r.json()) as Json };
  };
  return {
    get: (c = "") => pedir("GET", c),
    post: (c: string, b: unknown = {}) => pedir("POST", c, b),
    patch: (c: string, b: unknown) => pedir("PATCH", c, b),
    del: (c: string) => pedir("DELETE", c),
  };
}

/** Negócio com a dona e a Bia (membro), cada uma com o próprio link do painel. Equipe liberada se pedido. */
async function negocioComEquipe(liberada = true) {
  const neg = await criarNegocio(banco, "Sial Gourmet", { nome: "Lúcia" });
  if (liberada) await liberarEquipe(banco, neg.id, true);
  const dona = (await donoPrincipal(banco, neg.id))!;
  const bia = await criarUsuario(banco, { nome: "Bia" });
  await adicionarMembro(banco, neg.id, bia.id, "membro", dona.id);
  const linkPainel = (usuarioId: string) => criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30, usuarioId });
  const ana = await criarCliente(banco, neg.id, "Ana");
  return { neg, dona, bia, ana, daDona: painelDe(await linkPainel(dona.id)), daBia: painelDe(await linkPainel(bia.id)) };
}

const venda = (clienteId: string) => ({ clienteId, itens: [{ nome: "dudu", quantidade: 1, precoCentavos: 250 }] });

describe("painel por papel", () => {
  it("o membro não recebe lucro, custos nem meta; a dona recebe tudo", async () => {
    const { neg, daDona, daBia } = await negocioComEquipe();
    await salvarProduto(banco, neg.id, { nome: "Bolo", precoCentavos: 800, custoCentavos: 300 });
    const doMembro = (await daBia.get()).json;
    expect(Object.keys(doMembro.mes as Json).sort()).toEqual(["nome", "recebido", "receita", "vendas"]);
    expect(doMembro.produtos).toEqual([expect.objectContaining({ nome: "Bolo", custo: null })]);
    expect(doMembro.voce).toEqual({ papel: "membro", verLucro: false, gerirEquipe: false, configurar: false, mostrarAutor: true });
    const daDonaJson = (await daDona.get()).json;
    expect(daDonaJson.mes).toHaveProperty("pontoEquilibrio");
    expect(daDonaJson.voce).toMatchObject({ papel: "dono", verLucro: true, gerirEquipe: true });
  });

  it("sem a liberação do admin, nem a dona vê a tela Equipe", async () => {
    const { daDona } = await negocioComEquipe(false);
    expect((await daDona.get()).json.voce).toMatchObject({ gerirEquipe: false, mostrarAutor: false });
    expect((await daDona.get("/equipe")).status).toBe(403);
  });

  it("vocePainel e resumoParaPapel sem banco", () => {
    const neg = exemploNegocio({ equipe_liberada: true });
    expect(vocePainel({ negocio: neg, usuarioId: "u", papel: "dono" })).toEqual({
      papel: "dono",
      verLucro: true,
      gerirEquipe: true,
      configurar: true,
      mostrarAutor: true,
    });
    const voce = vocePainel({ negocio: neg, usuarioId: "u", papel: "membro" });
    const resumo = {
      negocio: { nome: "X", temPix: false, metaLucro: 5000, diasCobrar: 7 },
      mes: { nome: "dez", receita: 1, vendas: 1, recebido: 1, margem: 0.5 },
      produtos: [{ id: "p", nome: "P", preco: 2, custo: 1 }],
    };
    const r = resumoParaPapel(resumo as unknown as Parameters<typeof resumoParaPapel>[0], voce);
    expect([r.negocio.metaLucro, r.mes, r.produtos[0]?.custo]).toEqual([null, { nome: "dez", receita: 1, vendas: 1, recebido: 1 }, null]);
  });
});

describe("catálogo no painel", () => {
  it("o membro não cadastra, edita nem remove produto (403); a dona sim", async () => {
    const { neg, daBia, daDona } = await negocioComEquipe();
    const { produto } = await salvarProduto(banco, neg.id, { nome: "Bolo", precoCentavos: 800, custoCentavos: 300 });
    expect((await daBia.post("/produtos", { nome: "Dudu", precoCentavos: 250 })).json).toMatchObject({ motivo: "sem_permissao" });
    expect((await daBia.patch(`/produtos/${produto.id}`, { nome: "Bolo", precoCentavos: 1, custoCentavos: 0 })).status).toBe(403);
    expect((await daBia.del(`/produtos/${produto.id}`)).status).toBe(403);
    expect(await contarLinhas(banco, "produto", "ativo and preco_centavos = 800")).toBe(1);
    expect((await daDona.post("/produtos", { nome: "Dudu", precoCentavos: 250 })).status).toBe(201);
  });
});

describe("tela Equipe", () => {
  it("a dona adiciona alguém: links de membro que funcionam e convite pelo WhatsApp com o texto da equipe", async () => {
    const { daDona } = await negocioComEquipe();
    const r = await daDona.post("/equipe", { nome: "Carla", telefone: "(81) 98888-7777", papel: "membro" });
    expect(r.status).toBe(201);
    const links = r.json.links as { mcp: string; painel: string };
    expect((await sessaoPorToken(banco, links.mcp.split("/").pop()!))?.papel).toBe("membro");
    expect(r.json.convite).toMatch(/^https:\/\/wa\.me\/5581988887777\?text=Oi%2C%20Carla!%20Voc%C3%AA%20agora%20faz%20parte/);
    const pessoas = (await daDona.get("/equipe")).json.pessoas as Json[];
    expect(pessoas.map((p) => [p.nome, p.papel, p.voce])).toEqual([
      ["Lúcia", "dono", true],
      ["Bia", "membro", false],
      ["Carla", "membro", false],
    ]);
  });

  it("o membro não gerencia a equipe (403)", async () => {
    const { daBia } = await negocioComEquipe();
    expect((await daBia.get("/equipe")).status).toBe(403);
    expect((await daBia.post("/equipe", { nome: "X", papel: "dono" })).status).toBe(403);
  });

  it("papel: a última dona não vira membro (422); depois de promover a Bia, pode", async () => {
    const { dona, bia, daDona } = await negocioComEquipe();
    expect((await daDona.patch(`/equipe/${dona.id}`, { papel: "membro" })).json).toMatchObject({ motivo: "sem_dona" });
    expect((await daDona.patch(`/equipe/${bia.id}`, { papel: "dono" })).status).toBe(200);
    expect((await daDona.patch(`/equipe/${dona.id}`, { papel: "membro" })).status).toBe(200);
  });

  it("tirar alguém da equipe derruba os links dela; a dona não se tira por aqui", async () => {
    const { dona, bia, daDona, daBia } = await negocioComEquipe();
    expect((await daDona.del(`/equipe/${dona.id}`)).json).toMatchObject({ motivo: "voce" });
    expect((await daDona.del(`/equipe/${bia.id}`)).status).toBe(200);
    expect((await daBia.get()).status).toBe(401);
    expect((await daDona.del(`/equipe/${bia.id}`)).status).toBe(404);
  });

  it("links novos de uma pessoa: os antigos dela param, os da dona continuam", async () => {
    const { bia, daDona, daBia } = await negocioComEquipe();
    const r = await daDona.post(`/equipe/${bia.id}/links`);
    expect(r.status).toBe(200);
    expect((await daBia.get()).status).toBe(401);
    expect((await daDona.get()).status).toBe(200);
    expect((await painelDe((r.json.links as { painel: string }).painel.split("/").pop()!).get()).status).toBe(200);
  });
});

describe("autor e desfazer com equipe", () => {
  it("cada lançamento guarda quem anotou, e o extrato mostra o nome", async () => {
    const { ana, daBia, daDona } = await negocioComEquipe();
    expect((await daBia.post("/vendas", venda(ana.id))).status).toBe(201);
    const extrato = (await daDona.get(`/clientes/${ana.id}`)).json;
    expect((extrato.historico as Json[])[0]).toMatchObject({ tipo: "compra", autor: "Bia" });
  });

  it("o membro desfaz só o que ele anotou; a dona desfaz o último de qualquer pessoa", async () => {
    const { ana, daBia, daDona } = await negocioComEquipe();
    await daDona.post("/vendas", venda(ana.id));
    expect((await daBia.post("/desfazer")).json).toMatchObject({ motivo: "nada_a_fazer" });
    await daBia.post("/vendas", { ...venda(ana.id), confirmarRepeticao: true });
    expect((await daDona.post("/desfazer")).status).toBe(200);
    const estorno = await banco.query<{ autor: string }>("select autor_id as autor from lancamento where tipo = 'estorno'");
    expect(estorno.rows).toHaveLength(1);
    expect(await contarLinhas(banco, "lancamento", "tipo = 'compra'")).toBe(2);
  });

  it("no conector, o membro também só desfaz o próprio, e as instruções dizem que ele não é a dona", async () => {
    const { neg, bia, ana, daDona } = await negocioComEquipe();
    await daDona.post("/vendas", venda(ana.id));
    const transporte = new StreamableHTTPClientTransport(
      new URL(`http://x/mcp/${await criarAcesso(banco, neg.id, { usuarioId: bia.id })}`),
      {
        fetch: async (url, init) => app.request(url.toString(), init),
      },
    );
    const cliente = new Client({ name: "teste", version: "1" });
    await cliente.connect(transporte);
    expect(cliente.getInstructions()).toContain("não é a dona");
    const r = await cliente.callTool({ name: "desfazer_ultimo", arguments: {} });
    expect((r.content as { text: string }[])[0]!.text).toMatch(/^NADA FOI ANOTADO\. Não há registro seu/);
    expect(instrucoesPara("dono")).toContain("A pessoa que conversa com você é a dona do negócio. Ela fala do jeito dela");
  });
});

describe("admin libera a tela Equipe", () => {
  it("liberar e fechar ficam na auditoria; fechar não tira ninguém da equipe", async () => {
    const token = await criarAcessoAdmin(banco, await tornarAdmin(banco, "admin@exemplo.com"));
    const { neg, daDona } = await negocioComEquipe(false);
    const pedir = (liberada: boolean) =>
      app.request(`/api/admin/${token}/negocios/${neg.id}/equipe`, {
        method: "POST",
        body: JSON.stringify({ liberada }),
        headers: { "content-type": "application/json" },
      });
    expect((await pedir(true)).status).toBe(200);
    expect((await daDona.get("/equipe")).status).toBe(200);
    await pedir(false);
    expect((await daDona.get("/equipe")).status).toBe(403);
    expect(await contarLinhas(banco, "membro", "removido_em is null")).toBe(2);
    expect(await contarLinhas(banco, "auditoria_admin", "acao = 'liberar_equipe'")).toBe(2);
  });
});
