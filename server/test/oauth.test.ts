import { createHash } from "node:crypto";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { revogarAcessos } from "../src/acesso.js";
import { criarApp } from "../src/app.js";
import { donoPrincipal, entrarNaEquipe, removerMembro } from "../src/dominio/equipe.js";
import { criarNegocio } from "../src/dominio/negocio.js";
import { recursoConfere } from "../src/oauth/autorizacao.js";
import { retornoPermitido, retornoRegistrado } from "../src/oauth/clientes.js";
import { criarBancoDeTeste, limparBanco } from "./apoio/banco-de-teste.js";
import { CorreioFalso, NavegadorFalso } from "./apoio/falsos.js";

const BASE = "https://caderninho.test";
const RETORNO = "https://claude.ai/api/mcp/auth_callback";
const LUCIA = "lucia@exemplo.com";
const banco = criarBancoDeTeste();
afterAll(() => banco.encerrar());

const correio = new CorreioFalso();
const app = criarApp({ banco, publicUrl: BASE, login: { correio, urlBase: BASE } });
let nav: NavegadorFalso;
let negocioId: string;
beforeEach(async () => {
  await limparBanco(banco);
  negocioId = (await criarNegocio(banco, "Dudus", { nome: "Lúcia", email: LUCIA })).id;
  nav = new NavegadorFalso(app, BASE);
  await nav.entrar(LUCIA, correio);
});

/** O Claude, do ponto de vista do SDK oficial: guarda o registro, o verificador e os tokens. */
class ClaudeFalso implements OAuthClientProvider {
  readonly redirectUrl = RETORNO;
  readonly clientMetadata = { client_name: "Claude", redirect_uris: [RETORNO], token_endpoint_auth_method: "none" };
  paginaAberta?: URL;
  private registro?: OAuthClientInformationMixed;
  private guardados?: OAuthTokens;
  private verificador = "";

  clientInformation = () => this.registro;
  saveClientInformation = (i: OAuthClientInformationMixed) => void (this.registro = i);
  tokens = () => this.guardados;
  saveTokens = (t: OAuthTokens) => void (this.guardados = t);
  redirectToAuthorization = (u: URL) => void (this.paginaAberta = u);
  saveCodeVerifier = (v: string) => void (this.verificador = v);
  codeVerifier = () => this.verificador;
  state = () => "estado-1";
}

const buscarNoApp = async (url: string | URL, init?: RequestInit): Promise<Response> => app.request(url.toString(), init);

/** A pessoa permite (ou não) na página; devolve o endereço de volta ao aplicativo. */
async function responderPagina(pagina: URL, permitir = true, negocio = negocioId): Promise<URL> {
  const { json } = await nav.json("POST", `/api/entrar/autorizar${pagina.search}`, { negocioId: negocio, permitir });
  return new URL(String(json.irPara));
}

async function conectarClaude() {
  const claude = new ClaudeFalso();
  const novoTransporte = () => new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { authProvider: claude, fetch: buscarNoApp });
  const primeiro = novoTransporte();
  await expect(new Client({ name: "t", version: "1" }).connect(primeiro)).rejects.toThrow(UnauthorizedError);
  const volta = await responderPagina(claude.paginaAberta!);
  await primeiro.finishAuth(volta.searchParams.get("code")!);
  const cliente = new Client({ name: "t", version: "1" });
  await cliente.connect(novoTransporte());
  return { claude, cliente, volta };
}

/** Sem o SDK, para testar o que um aplicativo mal-intencionado mandaria. */
const VERIFICADOR = "v".repeat(43);
async function registrar(uris = [RETORNO]) {
  const r = await buscarNoApp(`${BASE}/oauth/registrar`, {
    method: "POST",
    body: JSON.stringify({ client_name: "Claude", redirect_uris: uris }),
    headers: { "content-type": "application/json" },
  });
  return { status: r.status, json: (await r.json()) as { client_id: string; error?: string } };
}
function paginaDe(clientId: string, extra: Record<string, string> = {}): URL {
  const u = new URL(`${BASE}/oauth/autorizar`);
  const code_challenge = createHash("sha256").update(VERIFICADOR).digest("base64url");
  const q = { client_id: clientId, redirect_uri: RETORNO, response_type: "code", code_challenge, code_challenge_method: "S256", ...extra };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return u;
}
async function token(campos: Record<string, string>) {
  const r = await buscarNoApp(`${BASE}/oauth/token`, { method: "POST", body: new URLSearchParams(campos) });
  return { status: r.status, json: (await r.json()) as Partial<OAuthTokens> & { error?: string } };
}
async function tokensNovos() {
  const { client_id } = (await registrar()).json;
  const code = (await responderPagina(paginaDe(client_id))).searchParams.get("code")!;
  const troca = { grant_type: "authorization_code", client_id, code, code_verifier: VERIFICADOR, redirect_uri: RETORNO };
  const { json } = await token(troca);
  const renovar = (refresh_token: string) => token({ grant_type: "refresh_token", client_id, refresh_token });
  return { client_id, troca, acesso: json.access_token!, renovacao: json.refresh_token!, renovar };
}
const usarConector = async (acesso: string): Promise<number> => {
  const corpo = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
  const headers = { authorization: `Bearer ${acesso}`, "content-type": "application/json", accept: "application/json, text/event-stream" };
  return (await buscarNoApp(`${BASE}/mcp`, { method: "POST", body: JSON.stringify(corpo), headers })).status;
};

describe("OAuth com o cliente oficial do MCP", () => {
  it("descobre, registra, autoriza, troca o código e usa as ferramentas", async () => {
    const { cliente, volta } = await conectarClaude();
    expect([volta.origin + volta.pathname, volta.searchParams.get("state"), volta.searchParams.get("iss")]).toEqual([
      RETORNO,
      "estado-1",
      BASE,
    ]);
    expect((await cliente.listTools()).tools.map((t) => t.name)).toContain("registrar_venda");
    const painel = await cliente.callTool({ name: "link_painel", arguments: {} });
    expect(JSON.stringify(painel.content)).toContain(`${BASE}/painel/${negocioId}`);
  });

  it("token vencido: o cliente renova sozinho e segue", async () => {
    const { claude, cliente } = await conectarClaude();
    const antes = claude.tokens()!.access_token;
    await banco.query("update acesso set expira_em = now() - interval '1 second' where escopo = 'oauth'");
    expect((await cliente.listTools()).tools.length).toBeGreaterThan(0);
    expect(claude.tokens()!.access_token).not.toBe(antes);
  });

  it("aparece em Meu acesso, e desligar corta na hora", async () => {
    const { acesso, renovacao, renovar } = await tokensNovos();
    const tela = (await nav.json("GET", `/api/painel/${negocioId}/acesso`)).json as { aplicativos: { id: string; nome: string }[] };
    expect(tela.aplicativos).toEqual([expect.objectContaining({ nome: "Claude" })]);
    expect((await nav.pedir("DELETE", `/api/painel/${negocioId}/acesso/aplicativos/${tela.aplicativos[0]!.id}`)).status).toBe(200);
    expect(await usarConector(acesso)).toBe(401);
    expect((await renovar(renovacao)).json.error).toBe("invalid_grant");
  });
});

describe("autorização", () => {
  it("só registra retorno para Claude, ChatGPT ou o próprio computador", async () => {
    expect((await registrar(["https://golpe.exemplo/callback"])).json.error).toBe("invalid_redirect_uri");
    const recusados = [
      "http://claude.ai/x",
      "https://claude.ai.golpe.exemplo/",
      "https://a@claude.ai/",
      "https://claude.ai:8443/",
      "javascript:alert(1)",
      "https://localhost.golpe.exemplo/",
    ];
    expect(recusados.filter(retornoPermitido)).toEqual([]);
    const local = { id: "c", nome: "Claude Code", redirect_uris: ["http://localhost:1/callback"] };
    expect(retornoRegistrado(local, "http://localhost:51234/callback")).toBe(true);
    expect(retornoRegistrado(local, "http://localhost:51234/outro")).toBe(false);
  });

  it("retorno não registrado fica na nossa página; os outros erros voltam ao aplicativo", async () => {
    const { client_id } = (await registrar()).json;
    const outro = paginaDe(client_id, { redirect_uri: "https://claude.ai/outro" });
    expect((await nav.pedir("GET", outro.pathname + outro.search)).status).toBe(200);
    expect((await nav.pedir("GET", `/api/entrar/pedido${outro.search}`)).status).toBe(400);
    const erroDe = async (extra: Record<string, string>) => {
      const p = paginaDe(client_id, extra);
      const r = await nav.pedir("GET", p.pathname + p.search);
      return new URL(r.headers.get("location")!).searchParams.get("error");
    };
    expect(await erroDe({ code_challenge_method: "plain" })).toBe("invalid_request");
    expect(await erroDe({ response_type: "token" })).toBe("unsupported_response_type");
    expect(await erroDe({ resource: "https://outro.exemplo/mcp" })).toBe("invalid_target");
    expect(recursoConfere(`${BASE}/mcp/`, BASE)).toBe(true);
  });

  it("cancelar devolve access_denied; sem login ou em negócio alheio, não autoriza", async () => {
    const pagina = paginaDe((await registrar()).json.client_id);
    expect((await responderPagina(pagina, false)).searchParams.get("error")).toBe("access_denied");
    const alheio = await criarNegocio(banco, "Outro", { nome: "Rosa" });
    const pedir = (id: string) => nav.pedir("POST", `/api/entrar/autorizar${pagina.search}`, { negocioId: id, permitir: true });
    expect((await pedir(alheio.id)).status).toBe(403);
    nav.cookie = "";
    expect((await pedir(negocioId)).status).toBe(401);
  });
});

describe("tokens", () => {
  it("código: verificador errado não passa; repetido derruba os tokens que ele gerou", async () => {
    const { client_id, troca, acesso } = await tokensNovos();
    expect(await usarConector(acesso)).toBe(200);
    expect((await token(troca)).json.error).toBe("invalid_grant");
    expect(await usarConector(acesso)).toBe(401);
    const code = (await responderPagina(paginaDe(client_id))).searchParams.get("code")!;
    expect((await token({ ...troca, code, code_verifier: "x".repeat(43) })).json.error).toBe("invalid_grant");
    expect((await token({ ...troca, code })).json.error).toBe("invalid_grant");
  });

  it("renovação: repetir logo em seguida é tolerado; depois de 1 minuto derruba tudo", async () => {
    const { renovacao, renovar } = await tokensNovos();
    const novo = (await renovar(renovacao)).json;
    expect((await renovar(renovacao)).status).toBe(200);
    await banco.query("update acesso set substituido_em = now() - interval '2 minutes' where substituido_em is not null");
    expect((await renovar(renovacao)).json.error).toBe("invalid_grant");
    expect(await usarConector(novo.access_token!)).toBe(401);
    expect((await renovar(novo.refresh_token!)).json.error).toBe("invalid_grant");
  });

  it("cada token só serve para o seu fim, e só para o seu aplicativo", async () => {
    const { acesso, renovacao, renovar } = await tokensNovos();
    expect(await usarConector(renovacao)).toBe(401);
    expect((await renovar(acesso)).json.error).toBe("invalid_grant");
    expect((await app.request(`/mcp/${acesso}`, { method: "POST" })).status).toBe(401);
    const outro = (await registrar()).json.client_id;
    expect((await token({ grant_type: "refresh_token", client_id: outro, refresh_token: renovacao })).json.error).toBe("invalid_grant");
  });

  it("sair da equipe ou gerar links novos corta o aplicativo, inclusive a renovação", async () => {
    const dona = (await donoPrincipal(banco, negocioId))!;
    const primeiro = await tokensNovos();
    await revogarAcessos(banco, negocioId, undefined, dona.id);
    expect(await usarConector(primeiro.acesso)).toBe(401);
    expect((await primeiro.renovar(primeiro.renovacao)).json.error).toBe("invalid_grant");
    const segundo = await tokensNovos();
    await entrarNaEquipe(banco, negocioId, { nome: "Rosa" }, "dono", dona.id);
    await removerMembro(banco, negocioId, dona.id);
    expect(await usarConector(segundo.acesso)).toBe(401);
    expect((await segundo.renovar(segundo.renovacao)).json.error).toBe("invalid_grant");
  });

  it("o aplicativo revoga (RFC 7009); token desconhecido também responde 200", async () => {
    const { client_id, acesso, renovacao } = await tokensNovos();
    const revogar = (t: string) =>
      buscarNoApp(`${BASE}/oauth/revogar`, { method: "POST", body: new URLSearchParams({ client_id, token: t }) });
    expect((await revogar("nada")).status).toBe(200);
    expect((await revogar(renovacao)).status).toBe(200);
    expect(await usarConector(acesso)).toBe(401);
  });
});
