import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { criarAcesso, criarAcessoAdmin } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { configLogin, lerConfig } from "../src/config.js";
import { CorreioResend, ErroCorreio } from "../src/correio/correio.js";
import { donoPrincipal, entrarNaEquipe, listarEquipe, removerMembro } from "../src/dominio/equipe.js";
import { pessoaQueEntra, vincularEmail } from "../src/dominio/identidade.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { liberarEquipe, mudarSituacao, tornarAdmin } from "../src/dominio/plataforma.js";
import { criarLogJson } from "../src/log.js";
import { abrirPedidoDeCodigo, cartaDoCodigo, conferirCodigo } from "../src/login/codigo.js";
import { contarLinhas, criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { CorreioFalso, GraphApiFalsa, NavegadorFalso, SaidaLogFalsa } from "./apoio/falsos.js";

const BASE = "https://caderninho.test";
const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());

let correio: CorreioFalso;
let app: ReturnType<typeof criarApp>;
let nav: NavegadorFalso;
const saida = new SaidaLogFalsa();
beforeEach(async () => {
  await limparBanco(banco);
  correio = new CorreioFalso();
  saida.linhas = [];
  app = criarApp({ banco, publicUrl: BASE, login: { correio, urlBase: BASE }, log: criarLogJson(saida) });
  nav = new NavegadorFalso(app, BASE);
});

const LUCIA = "lucia@exemplo.com";
const negocioDaLucia = (nome = "Dudus") => criarNegocio(banco, nome, { nome: "Lúcia", email: LUCIA });
/** Faz de conta que os pedidos de código foram há 2 minutos. */
const passarDoisMinutos = () => banco.query("update codigo_login set criado_em = criado_em - interval '2 minutes'");

describe("código por e-mail", () => {
  it("entra, abre o painel sem segredo no endereço e sai", async () => {
    const neg = await negocioDaLucia();
    await nav.entrar(" Lucia@Exemplo.com ", correio);
    expect(nav.cookie).toMatch(/^__Host-caderninho=/);
    expect((await nav.json("GET", "/api/entrar")).json).toEqual({ email: LUCIA, negocios: [{ id: neg.id, nome: "Dudus", papel: "dono" }] });
    expect((await nav.pedir("GET", `/painel/${neg.id}`)).status).toBe(200);
    expect((await nav.json("GET", `/api/painel/${neg.id}`)).json).toMatchObject({ negocio: { nome: "Dudus" }, temLogin: true });
    expect((await listarEquipe(banco, neg.id))[0]!.ultimoUso).toBeInstanceOf(Date);
    const copia = nav.cookie;
    await nav.pedir("POST", "/api/entrar/sair");
    nav.cookie = copia; // mesmo com o cookie guardado, a sessão acabou no servidor
    expect((await nav.pedir("GET", `/api/painel/${neg.id}`)).status).toBe(401);
  });

  it("quem digita só o domínio vê a apresentação, com o botão de entrar", async () => {
    const r = await app.request("/");
    expect(r.status).toBe(200);
    expect(r.headers.get("x-robots-tag")).toBeNull();
    expect(await r.text()).toContain('href="/entrar"');
    expect((await app.request("/inicio-web/inicio.css")).status).toBe(200);
  });

  it("sem sessão, o endereço do painel leva ao login", async () => {
    const neg = await negocioDaLucia();
    const r = await nav.pedir("GET", `/painel/${neg.id}`);
    expect([r.status, r.headers.get("location")]).toEqual([302, `/entrar?negocio=${neg.id}`]);
  });

  it("e-mail sem cadastro recebe a mesma resposta, mas nenhum e-mail sai", async () => {
    const r = await nav.json("POST", "/api/entrar/codigo", { email: "ninguem@exemplo.com" });
    expect(r).toEqual({ status: 200, json: { pedidoId: expect.any(String) as string } });
    expect(correio.cartas).toHaveLength(0);
    expect((await nav.pedir("POST", "/api/entrar/codigo", { email: "ninguem@exemplo.com" })).status).toBe(429);
  });

  it("o código vale uma vez e para 5 tentativas, mesmo em paralelo", async () => {
    await negocioDaLucia();
    const aberto = (await abrirPedidoDeCodigo(banco, { email: LUCIA, finalidade: "entrar" }))!;
    const certo = { ...aberto, finalidade: "entrar" as const };
    expect(await conferirCodigo(banco, certo)).toBe(LUCIA);
    expect(await conferirCodigo(banco, certo)).toBeNull();
    await passarDoisMinutos();
    const outro = (await abrirPedidoDeCodigo(banco, { email: LUCIA, finalidade: "entrar" }))!;
    const errado = outro.codigo === "000000" ? "111111" : "000000";
    await Promise.all(Array.from({ length: 8 }, () => conferirCodigo(banco, { ...outro, codigo: errado, finalidade: "entrar" })));
    expect(await conferirCodigo(banco, { ...outro, finalidade: "entrar" })).toBeNull();
  });

  it("código vencido não vale; no máximo 5 pedidos por hora", async () => {
    const pedido = { email: LUCIA, finalidade: "entrar" as const };
    const vencido = (await abrirPedidoDeCodigo(banco, pedido))!;
    await banco.query("update codigo_login set expira_em = now() - interval '1 second'");
    expect(await conferirCodigo(banco, { ...vencido, finalidade: "entrar" })).toBeNull();
    for (let i = 0; i < 4; i++) {
      await passarDoisMinutos();
      expect(await abrirPedidoDeCodigo(banco, pedido)).not.toBeNull();
    }
    await passarDoisMinutos();
    expect(await abrirPedidoDeCodigo(banco, pedido)).toBeNull();
  });

  it("falha no envio vai para o log, sem o código; a resposta não muda", async () => {
    await negocioDaLucia();
    correio.falhar = true;
    expect((await nav.pedir("POST", "/api/entrar/codigo", { email: LUCIA })).status).toBe(200);
    await new Promise((r) => setImmediate(r));
    expect(saida.objetos).toContainEqual(expect.objectContaining({ mensagem: "o código por e-mail não saiu", nivel: "erro" }));
    expect(saida.linhas.join("")).not.toContain(LUCIA);
  });
});

describe("limites da sessão", () => {
  it("recusa o que vem de outra página (CSRF), no login e no painel", async () => {
    const neg = await negocioDaLucia();
    await nav.entrar(LUCIA, correio);
    expect((await nav.pedir("POST", "/api/entrar/sair", {}, "https://golpe.exemplo")).status).toBe(403);
    const cliente = { nome: "Ana" };
    expect((await nav.pedir("POST", `/api/painel/${neg.id}/clientes`, cliente, "https://golpe.exemplo")).status).toBe(401);
    expect((await nav.pedir("POST", `/api/painel/${neg.id}/clientes`, cliente, null)).status).toBe(401);
    expect((await nav.pedir("POST", `/api/painel/${neg.id}/clientes`, cliente)).status).toBe(201);
  });

  it("não abre negócio alheio; sair da equipe ou suspender fecha na hora", async () => {
    const meu = await negocioDaLucia();
    const alheio = await criarNegocio(banco, "Outro", { nome: "Rosa", email: "rosa@exemplo.com" });
    await nav.entrar(LUCIA, correio);
    expect((await nav.pedir("GET", `/api/painel/${alheio.id}`)).status).toBe(401);
    await mudarSituacao(banco, meu.id, "suspenso");
    expect((await nav.pedir("GET", `/api/painel/${meu.id}`)).status).toBe(401);
    expect(await pessoaQueEntra(banco, LUCIA)).toBeNull();
    const bia = await entrarNaEquipe(
      banco,
      alheio.id,
      { nome: "Bia", email: "bia@exemplo.com" },
      "membro",
      (await donoPrincipal(banco, alheio.id))!.id,
    );
    const daBia = new NavegadorFalso(app, BASE);
    await daBia.entrar("bia@exemplo.com", correio);
    expect((await daBia.pedir("GET", `/api/painel/${alheio.id}`)).status).toBe(200);
    await removerMembro(banco, alheio.id, bia.id);
    expect((await daBia.pedir("GET", `/api/painel/${alheio.id}`)).status).toBe(401);
  });

  it("com o login desligado, nada disso existe e o id do negócio não abre o painel", async () => {
    const neg = await negocioDaLucia();
    const semLogin = criarApp({ banco, publicUrl: BASE });
    expect((await semLogin.request("/entrar")).status).toBe(404);
    expect((await semLogin.request("/mcp", { method: "POST" })).status).toBe(404);
    expect((await semLogin.request(`/painel/${neg.id}`)).status).toBe(401);
  });
});

describe("endereço antigo, depois de trocar de domínio", () => {
  const noAntigo = (caminho: string, method = "GET") => app.request(caminho, { method, headers: { host: "antigo.onrender.com" } });

  it("as páginas vão para o oficial, com o mesmo caminho (regressão: login no antigo não conseguia gravar)", async () => {
    for (const caminho of ["/painel/AbCdEfGhIj", "/entrar?negocio=1", "/admin/AbCdEfGhIj", "/oauth/autorizar?client_id=1"]) {
      const r = await noAntigo(caminho);
      expect([r.status, r.headers.get("location")]).toEqual([302, `${BASE}${caminho}`]);
    }
    expect((await app.request("/entrar", { headers: { host: "caderninho.test" } })).status).toBe(200);
  });

  it("o conector e a saúde continuam respondendo no endereço antigo", async () => {
    expect((await noAntigo("/ping")).status).toBe(200);
    expect((await noAntigo("/mcp/link-que-nao-existe-123456789", "POST")).status).toBe(401);
    expect((await noAntigo("/painel-web/app.js")).status).toBe(200);
  });
});

describe("passar do link para o login", () => {
  async function abrirPorLink(nome = "Dudus") {
    const neg = await criarNegocio(banco, nome, { nome: "Lúcia" });
    const token = await criarAcesso(banco, neg.id, { escopo: "painel" });
    const cadastrar = async (email: string) => {
      const { json } = await nav.json("POST", `/api/painel/${token}/acesso/email`, { email });
      return nav.json("POST", `/api/painel/${token}/acesso/email/confirmar`, { pedidoId: json.pedidoId, codigo: correio.ultimoCodigo });
    };
    return { neg, token, cadastrar };
  }

  it("cadastra o e-mail pelo painel e já sai logada; o link antigo continua valendo", async () => {
    const { neg, token, cadastrar } = await abrirPorLink();
    expect(await cadastrar(LUCIA)).toEqual({ status: 200, json: { irPara: `/painel/${neg.id}` } });
    expect((await nav.pedir("GET", `/api/painel/${neg.id}`)).status).toBe(200);
    expect((await nav.pedir("GET", `/api/painel/${token}`)).status).toBe(200);
  });

  it("quem já tem e-mail não troca pelo link (senão o link de um negócio tomaria o login dos outros)", async () => {
    const neg = await negocioDaLucia();
    const token = await criarAcesso(banco, neg.id, { escopo: "painel" });
    expect((await nav.pedir("POST", `/api/painel/${token}/acesso/email`, { email: "golpe@exemplo.com" })).status).toBe(409);
    expect(await vincularEmail(banco, (await donoPrincipal(banco, neg.id))!.id, "golpe@exemplo.com")).toBeNull();
  });

  it("código de cadastro não serve para entrar", async () => {
    const { token } = await abrirPorLink();
    const { json } = await nav.json("POST", `/api/painel/${token}/acesso/email`, { email: LUCIA });
    const r = await nav.pedir("POST", "/api/entrar/confirmar", { pedidoId: json.pedidoId, codigo: correio.ultimoCodigo });
    expect(r.status).toBe(422);
  });

  it("se o e-mail já é do admin, os cadastros viram um, com o negócio e os links", async () => {
    const adminId = await tornarAdmin(banco, LUCIA, "Lúcia");
    const { neg, token, cadastrar } = await abrirPorLink();
    expect((await cadastrar(LUCIA)).status).toBe(200);
    expect((await listarEquipe(banco, neg.id)).map((m) => [m.usuario.id, m.papel])).toEqual([[adminId, "dono"]]);
    expect((await nav.pedir("GET", `/api/painel/${token}`)).status).toBe(200);
  });
});

describe("convite com e-mail", () => {
  it("na Equipe: sem link secreto; a mesma pessoa em dois negócios faz um login só", async () => {
    const [a, b] = [await negocioDaLucia("A"), await negocioDaLucia("B")];
    await liberarEquipe(banco, a.id, true);
    await liberarEquipe(banco, b.id, true);
    await nav.entrar(LUCIA, correio);
    const bia = { nome: "Bia", email: "bia@exemplo.com", papel: "membro" };
    const r = await nav.json("POST", `/api/painel/${a.id}/equipe`, bia);
    expect(r).toMatchObject({ status: 201, json: { porLogin: true, links: { mcp: `${BASE}/mcp`, painel: `${BASE}/entrar` } } });
    expect(decodeURIComponent(String(r.json.convite))).toContain("bia@exemplo.com");
    expect(await contarLinhas(banco, "acesso")).toBe(0);
    expect((await nav.pedir("POST", `/api/painel/${a.id}/equipe`, bia)).status).toBe(422);
    expect((await nav.pedir("POST", `/api/painel/${b.id}/equipe`, bia)).status).toBe(201);
    const daBia = new NavegadorFalso(app, BASE);
    await daBia.entrar("bia@exemplo.com", correio);
    expect((await daBia.json("GET", "/api/entrar")).json.negocios).toHaveLength(2);
  });

  it("no admin: a dona criada com e-mail entra com ele", async () => {
    const token = await criarAcessoAdmin(banco, await tornarAdmin(banco, "admin@exemplo.com"));
    const r = await nav.json("POST", `/api/admin/${token}/negocios`, { nome: "Novo", donaNome: "Lúcia", donaEmail: LUCIA });
    expect(r).toMatchObject({ status: 201, json: { porLogin: true } });
    await nav.entrar(LUCIA, correio);
    expect((await nav.pedir("GET", `/api/painel/${String(r.json.negocioId)}`)).status).toBe(200);
  });
});

describe("Resend e configuração", () => {
  it("manda no formato da API; a recusa vira ErroCorreio sem a chave", async () => {
    const certo = new GraphApiFalsa(200, { id: "e1" });
    const opcoes = { chaveApi: "re_segredo", remetente: "Caderninho <entrar@x.com>" };
    await new CorreioResend({ ...opcoes, fetch: certo.fetch }).enviarCarta(cartaDoCodigo(LUCIA, "012345", "p1"));
    expect(certo.pedidos[0]).toMatchObject({
      url: "https://api.resend.com/emails",
      corpo: { from: opcoes.remetente, to: [LUCIA], subject: "012345 é o seu código do Caderninho" },
    });
    const recusa = new GraphApiFalsa(403, { message: "domain is not verified" });
    const erro = await new CorreioResend({ ...opcoes, fetch: recusa.fetch })
      .enviarCarta(cartaDoCodigo(LUCIA, "012345", "p1"))
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroCorreio);
    expect((erro as Error).message).toBe("Resend 403: domain is not verified");
  });

  it("desligado sem variáveis; pela metade, diz o que falta sem mostrar valores", () => {
    const base = { DATABASE_URL: "postgres://x" };
    expect(configLogin(lerConfig({ ...base, PUBLIC_URL: BASE }))).toBeNull();
    const cfg = lerConfig({ ...base, RESEND_API_KEY: "re_segredo" });
    expect(() => configLogin(cfg)).toThrow("faltam EMAIL_REMETENTE, PUBLIC_URL");
    expect(() => configLogin(cfg)).not.toThrow(/re_segredo/);
    expect(configLogin(lerConfig({ ...base, RESEND_API_KEY: "k", EMAIL_REMETENTE: "r", PUBLIC_URL: `${BASE}/` }))?.urlBase).toBe(BASE);
  });
});
