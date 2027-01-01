import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { adminPorToken, criarAcesso, criarAcessoAdmin, sessaoPorToken } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { criarCliente } from "../src/dominio/clientes.js";
import { adicionarMembro, criarUsuario, listarEquipe } from "../src/dominio/equipe.js";
import { registrarCompra } from "../src/dominio/livro.js";
import { acoesDoNegocio, semanasDoNegocio } from "../src/dominio/metricas.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { textoConvite, tornarAdmin } from "../src/dominio/plataforma.js";
import { registrarUso } from "../src/uso.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";

const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());
beforeEach(() => limparBanco(banco));

const app = criarApp({ banco, publicUrl: "https://caderninho.test" });

async function tokenDeAdmin(): Promise<string> {
  return criarAcessoAdmin(banco, await tornarAdmin(banco, "admin@exemplo.com", "Admin"));
}

async function pedir(token: string, caminho = "", corpo?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const init = corpo === undefined ? {} : { method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } };
  const r = await app.request(`/api/admin/${token}${caminho}`, init);
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
}

const tokenDoLink = (link: string): string => link.split("/").pop()!;

describe("quem é admin", () => {
  it("tornarAdmin cria pelo e-mail e, na segunda vez, reaproveita a mesma pessoa (sem diferença de maiúsculas)", async () => {
    const a = await tornarAdmin(banco, "Voce@Exemplo.com", "Você");
    expect(await tornarAdmin(banco, "voce@exemplo.com")).toBe(a);
    expect(await contarLinhas(banco, "usuario", "eh_admin")).toBe(1);
  });

  it("o link de admin vale só para quem continua admin, e não abre conector nem painel", async () => {
    const token = await tokenDeAdmin();
    const adminId = (await adminPorToken(banco, token))!;
    expect(adminId).toBeTruthy();
    expect(await sessaoPorToken(banco, token)).toBeNull();
    expect(await sessaoPorToken(banco, token, "painel")).toBeNull();
    await banco.query("update usuario set eh_admin = false where id = $1", [adminId]);
    expect(await adminPorToken(banco, token)).toBeNull();
  });

  it("link de conector não abre o console; link inválido recebe 401", async () => {
    const neg = await criarNegocio(banco, "Sial");
    expect((await pedir(await criarAcesso(banco, neg.id))).status).toBe(401);
    expect((await pedir("nao-existe-123456789012345")).status).toBe(401);
    expect((await app.request("/admin/nao-existe-123456789012345")).status).toBe(401);
  });

  it("a página do console abre com o link certo e com a política de conteúdo", async () => {
    const r = await app.request(`/admin/${await tokenDeAdmin()}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(await r.text()).toContain("/admin-web/admin.js");
    expect((await app.request("/admin-web/admin.js")).status).toBe(200);
  });
});

describe("console do admin", () => {
  it("lista os negócios só com contagens: nada de nome de cliente nem valor", async () => {
    const neg = await criarNegocio(banco, "Sial Gourmet");
    const ana = await criarCliente(banco, neg.id, "Ana Segredo");
    await registrarCompra(banco, {
      negocioId: neg.id,
      clienteId: ana.id,
      itens: [{ nome: "dudu", qtd: 3, precoCentavos: 777 }],
      ocorreuEm: "2026-12-01",
    });
    await registrarUso(banco, neg.id, "mcp", "registrar_venda", "recusado");
    const { status, json } = await pedir(await tokenDeAdmin());
    expect(status).toBe(200);
    const [n] = json.negocios as Record<string, unknown>[];
    expect(n).toMatchObject({
      nome: "Sial Gourmet",
      situacao: "ativo",
      clientes: 1,
      membros: 1,
      vendas_7d: 1,
      recusas_7d: 1,
      dias_com_uso_7d: 1,
    });
    expect(JSON.stringify(json)).not.toMatch(/Ana Segredo|2331|23,31/);
  });

  it("cria negócio com a dona: os links funcionam, o convite vai para o celular dela e a ação fica na auditoria", async () => {
    const token = await tokenDeAdmin();
    const { status, json } = await pedir(token, "/negocios", { nome: "Dudus da Vila", donaNome: "Lúcia", donaTelefone: "(81) 99999-1234" });
    expect(status).toBe(201);
    const links = json.links as { mcp: string; painel: string };
    expect(links.mcp).toMatch(/^https:\/\/caderninho\.test\/mcp\//);
    expect((await sessaoPorToken(banco, tokenDoLink(links.mcp)))?.papel).toBe("dono");
    expect((await sessaoPorToken(banco, tokenDoLink(links.painel), "painel"))?.papel).toBe("dono");
    expect(json.convite).toMatch(/^https:\/\/wa\.me\/5581999991234\?text=Oi%2C%20L%C3%BAcia!/);
    const [dona] = await listarEquipe(banco, json.negocioId as string);
    expect([dona?.usuario.nome, dona?.usuario.telefone]).toEqual(["Lúcia", "5581999991234"]);
    const auditoria = (await pedir(token)).json.auditoria as Record<string, unknown>[];
    expect(auditoria[0]).toMatchObject({ admin: "Admin", acao: "criar_negocio", negocio: "Dudus da Vila" });
  });

  it("recusa negócio sem nome ou com celular inválido (400, sem criar nada)", async () => {
    const token = await tokenDeAdmin();
    expect((await pedir(token, "/negocios", { nome: "" })).status).toBe(400);
    const r = await pedir(token, "/negocios", { nome: "X", donaTelefone: "123" });
    expect([r.status, r.json.erro]).toEqual([400, 'O telefone "123" não parece um celular com DDD.']);
    expect(await contarLinhas(banco, "negocio")).toBe(0);
  });

  it("suspender derruba os links do negócio; reativar devolve", async () => {
    const token = await tokenDeAdmin();
    const neg = await criarNegocio(banco, "Sial");
    const link = await criarAcesso(banco, neg.id);
    expect((await pedir(token, `/negocios/${neg.id}/situacao`, { situacao: "suspenso" })).status).toBe(200);
    expect(await sessaoPorToken(banco, link)).toBeNull();
    await pedir(token, `/negocios/${neg.id}/situacao`, { situacao: "ativo" });
    expect(await sessaoPorToken(banco, link)).not.toBeNull();
    expect(await contarLinhas(banco, "auditoria_admin", "acao = 'mudar_situacao'")).toBe(2);
    expect((await pedir(token, "/negocios/nao-e-uuid/situacao", { situacao: "ativo" })).status).toBe(404);
  });

  it("novos links da dona: os antigos dela param, os de outra pessoa da equipe continuam", async () => {
    const token = await tokenDeAdmin();
    const neg = await criarNegocio(banco, "Sial");
    const bia = await criarUsuario(banco, { nome: "Bia" });
    await adicionarMembro(banco, neg.id, bia.id, "membro");
    const antigoDaDona = await criarAcesso(banco, neg.id);
    const daBia = await criarAcesso(banco, neg.id, { usuarioId: bia.id });
    const { status, json } = await pedir(token, `/negocios/${neg.id}/links`, {});
    expect(status).toBe(200);
    expect(await sessaoPorToken(banco, antigoDaDona)).toBeNull();
    expect(await sessaoPorToken(banco, daBia)).not.toBeNull();
    expect(await sessaoPorToken(banco, tokenDoLink((json.links as { mcp: string }).mcp))).not.toBeNull();
  });

  it("detalhe do negócio: equipe e semanas; id desconhecido dá 404", async () => {
    const token = await tokenDeAdmin();
    const neg = await criarNegocio(banco, "Sial", { nome: "Lúcia" });
    const { json } = await pedir(token, `/negocios/${neg.id}`);
    expect(json.equipe).toEqual([expect.objectContaining({ nome: "Lúcia", papel: "dono" })]);
    expect((await pedir(token, "/negocios/00000000-0000-0000-0000-000000000000")).status).toBe(404);
  });
});

describe("métricas por semana", () => {
  it("conta vendas por canal, correções e dias com uso; as ações vêm com recusas", async () => {
    const neg = await criarNegocio(banco, "Sial");
    const ana = await criarCliente(banco, neg.id, "Ana");
    const venda = { negocioId: neg.id, clienteId: ana.id, itens: [{ nome: "dudu", qtd: 1, precoCentavos: 250 }], ocorreuEm: "2026-12-01" };
    await registrarCompra(banco, { ...venda, origem: "mcp" });
    await registrarCompra(banco, { ...venda, origem: "painel" });
    await registrarUso(banco, neg.id, "mcp", "registrar_venda", "ok");
    await registrarUso(banco, neg.id, "mcp", "registrar_venda", "recusado");
    const [semana] = await semanasDoNegocio(banco, neg.id);
    expect(semana).toMatchObject({ vendas: 2, vendas_pelo_chat: 1, vendas_pelo_painel: 1, pagamentos: 0, correcoes: 0, dias_com_uso: 1 });
    expect(await acoesDoNegocio(banco, neg.id)).toEqual([
      expect.objectContaining({ acao: "registrar_venda", vezes: 2, recusadas: 1, erros: 0 }),
    ]);
  });
});

describe("convite", () => {
  it("traz os dois links e o aviso de guardar como senha", () => {
    const t = textoConvite("Dudus da Vila", "Lúcia", { mcp: "https://x/mcp/a", painel: "https://x/painel/b" });
    expect(t).toMatch(/^Oi, Lúcia! O Caderninho do Dudus da Vila está pronto\./);
    expect(t).toContain("https://x/mcp/a");
    expect(t).toContain("https://x/painel/b");
    expect(textoConvite("X", null, { mcp: "m", painel: "p" })).toMatch(/^Oi! /);
    expect(textoConvite("Dudus", "Bia", { mcp: "m", painel: "p" }, "equipe")).toMatch(
      /^Oi, Bia! Você agora faz parte da equipe do Caderninho do Dudus\./,
    );
  });
});
