import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso, sessaoPorToken } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { adicionarMembro, criarUsuario, donoPrincipal, listarEquipe, mudarPapel, removerMembro } from "../src/dominio/equipe.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { pode } from "../src/dominio/permissoes.js";
import { ACAO_DA_FERRAMENTA } from "../src/mcp/permissoes.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));

const app = criarApp({ banco, publicUrl: "https://caderninho.test" });

async function negocioComMembro(): Promise<{ negocioId: string; donaId: string; biaId: string }> {
  const neg = await criarNegocio(banco, "Sial Gourmet");
  const dona = (await donoPrincipal(banco, neg.id))!;
  const bia = await criarUsuario(banco, { nome: "Bia" });
  await adicionarMembro(banco, neg.id, bia.id, "membro", dona.id);
  return { negocioId: neg.id, donaId: dona.id, biaId: bia.id };
}

async function ferramentasDoLink(token: string): Promise<{ nomes: string[]; cliente: Client }> {
  const transporte = new StreamableHTTPClientTransport(new URL(`http://caderninho.test/mcp/${token}`), {
    fetch: async (url, init) => app.request(url.toString(), init),
  });
  const cliente = new Client({ name: "teste", version: "1" });
  await cliente.connect(transporte);
  return { nomes: (await cliente.listTools()).tools.map((t) => t.name).sort(), cliente };
}

describe("equipe do negócio", () => {
  it("todo negócio nasce com uma dona, e a equipe lista donas primeiro", async () => {
    const { negocioId, donaId, biaId } = await negocioComMembro();
    const equipe = await listarEquipe(banco, negocioId);
    expect(equipe.map((m) => [m.usuario.id, m.papel])).toEqual([
      [donaId, "dono"],
      [biaId, "membro"],
    ]);
  });

  it("o banco não deixa o negócio sem dona: nem remover, nem rebaixar a última", async () => {
    const { negocioId, donaId, biaId } = await negocioComMembro();
    await expect(removerMembro(banco, negocioId, donaId)).rejects.toThrow(/ficaria sem dono/);
    await expect(mudarPapel(banco, negocioId, donaId, "membro")).rejects.toThrow(/ficaria sem dono/);
    expect(await mudarPapel(banco, negocioId, biaId, "dono")).toBe(true);
    expect(await removerMembro(banco, negocioId, donaId)).toBe(true);
    expect((await donoPrincipal(banco, negocioId))?.id).toBe(biaId);
  });

  it("apagar o negócio leva a equipe junto (a regra da dona não trava a cascata)", async () => {
    const { negocioId } = await negocioComMembro();
    await banco.query("delete from negocio where id = $1", [negocioId]);
    expect(await contarLinhas(banco, "membro")).toBe(0);
  });

  it("a mesma pessoa não entra duas vezes no mesmo negócio", async () => {
    const { negocioId, biaId } = await negocioComMembro();
    await expect(adicionarMembro(banco, negocioId, biaId, "membro")).rejects.toThrow(/membro_ativo_unico/);
  });
});

describe("sessão do link", () => {
  it("link sem pessoa é da dona principal; link da Bia vem com o papel dela", async () => {
    const { negocioId, donaId, biaId } = await negocioComMembro();
    const daDona = await sessaoPorToken(banco, await criarAcesso(banco, negocioId));
    const daBia = await sessaoPorToken(banco, await criarAcesso(banco, negocioId, { usuarioId: biaId }));
    expect([daDona?.usuarioId, daDona?.papel]).toEqual([donaId, "dono"]);
    expect([daBia?.usuarioId, daBia?.papel, daBia?.negocio.id]).toEqual([biaId, "membro", negocioId]);
  });

  it("o link para de valer quando a pessoa sai da equipe ou é desativada", async () => {
    const { negocioId, biaId } = await negocioComMembro();
    const token = await criarAcesso(banco, negocioId, { usuarioId: biaId });
    await banco.query("update usuario set desativado_em = now() where id = $1", [biaId]);
    expect(await sessaoPorToken(banco, token)).toBeNull();
    await banco.query("update usuario set desativado_em = null where id = $1", [biaId]);
    await removerMembro(banco, negocioId, biaId);
    expect(await sessaoPorToken(banco, token)).toBeNull();
  });

  it("negócio suspenso pelo admin: nenhum link abre", async () => {
    const { negocioId } = await negocioComMembro();
    const token = await criarAcesso(banco, negocioId);
    await banco.query("update negocio set situacao = 'suspenso' where id = $1", [negocioId]);
    expect(await sessaoPorToken(banco, token)).toBeNull();
  });

  it("negócio sem dona ativa não gera link (o erro diz o motivo)", async () => {
    const { negocioId } = await negocioComMembro();
    await banco.query("update usuario set desativado_em = now()");
    await expect(criarAcesso(banco, negocioId)).rejects.toThrow(/sem dona ativa/);
  });
});

describe("permissões no conector", () => {
  it("pode: a dona faz tudo; o membro anota mas não vê lucro nem mexe no negócio", () => {
    expect(pode("dono", "ver_lucro")).toBe(true);
    expect(pode("membro", "anotar")).toBe(true);
    expect(pode("membro", "ver_lucro")).toBe(false);
    expect(pode("membro", "configurar_negocio")).toBe(false);
    expect(pode("membro", "gerir_equipe")).toBe(false);
  });

  it("a dona vê todas as ferramentas, e cada uma tem a sua ação", async () => {
    const { negocioId } = await negocioComMembro();
    const { nomes } = await ferramentasDoLink(await criarAcesso(banco, negocioId));
    expect(nomes).toEqual(Object.keys(ACAO_DA_FERRAMENTA).sort());
  });

  it("o membro não vê nem chama as ferramentas de lucro, catálogo e configuração", async () => {
    const { negocioId, biaId } = await negocioComMembro();
    const { nomes, cliente } = await ferramentasDoLink(await criarAcesso(banco, negocioId, { usuarioId: biaId }));
    expect(nomes).toContain("registrar_venda");
    expect(nomes).toContain("gerar_cobranca");
    for (const fora of ["resumo_do_mes", "simular_preco", "listar_produtos", "salvar_produto", "configurar_negocio"])
      expect(nomes).not.toContain(fora);
    const r = await cliente.callTool({ name: "resumo_do_mes", arguments: {} }).catch((e: Error) => e.message);
    expect(JSON.stringify(r)).toMatch(/disabled/);
  });

  it("o link do painel pedido pelo membro é do membro", async () => {
    const { negocioId, biaId } = await negocioComMembro();
    const { cliente } = await ferramentasDoLink(await criarAcesso(banco, negocioId, { usuarioId: biaId }));
    const r = await cliente.callTool({ name: "link_painel", arguments: {} });
    const texto = (r.content as { text: string }[])[0]!.text;
    const token = /\/painel\/([A-Za-z0-9_-]+)/.exec(texto)![1]!;
    expect((await sessaoPorToken(banco, token, "painel"))?.usuarioId).toBe(biaId);
  });
});
