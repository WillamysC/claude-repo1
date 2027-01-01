import { createHash } from "node:crypto";
import { gerarToken, hashDoToken, sessaoPorToken, type Escopo } from "../acesso.js";
import { transacao, type Banco, type Conexao } from "../db/banco.js";
import { ESCOPO_OAUTH, type PedidoAutorizacao } from "./autorizacao.js";

/**
 * Códigos e tokens do OAuth. O token de uso vale 1 hora; o de renovação, 60 dias, e é trocado a cada uso.
 * Os que nascem da mesma autorização formam uma família: se um segredo já gasto reaparece, pode ter vazado,
 * e a família inteira cai.
 */
const VALIDADE_CODIGO_OAUTH_S = 300;
const VALIDADE_USO_S = 3600;
const VALIDADE_RENOVACAO_S = 60 * 86_400;
/** O aplicativo pode perder a resposta da renovação, ou renovar duas vezes ao mesmo tempo. Nesse prazo não é vazamento. */
const TOLERANCIA_RENOVACAO_S = 60;

/** Resposta de /oauth/token (RFC 6749, 5.1). */
export interface TokensOauth {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** A quem pertencem os tokens de uma autorização. */
interface Autorizacao {
  familia: string;
  clienteId: string;
  usuarioId: string;
  negocioId: string;
}

/**
 * Código de uso único que o aplicativo troca por tokens.
 *
 *   const code = await emitirCodigoOauth(banco, pedido, { usuarioId, negocioId });
 */
export async function emitirCodigoOauth(
  c: Conexao,
  pedido: PedidoAutorizacao,
  quem: { usuarioId: string; negocioId: string },
): Promise<string> {
  const codigo = gerarToken();
  await c.query("delete from codigo_oauth where expira_em < now() - interval '1 day'");
  await c.query(
    `insert into codigo_oauth (codigo_hash, cliente_id, usuario_id, negocio_id, redirect_uri, desafio, expira_em)
     values ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7::int))`,
    [hashDoToken(codigo), pedido.cliente.id, quem.usuarioId, quem.negocioId, pedido.redirectUri, pedido.desafio, VALIDADE_CODIGO_OAUTH_S],
  );
  return codigo;
}

interface LinhaCodigo {
  id: string;
  cliente_id: string;
  usuario_id: string;
  negocio_id: string;
  redirect_uri: string;
  desafio: string;
}

/** O que o aplicativo manda para trocar o código. */
export interface TrocaDeCodigo {
  codigo: string;
  clienteId: string;
  redirectUri?: string;
  verificador: string;
}

/** Mesmo aplicativo, mesmo endereço de retorno e o segredo do PKCE que só quem começou o login tem. */
function trocaConfere(linha: LinhaCodigo, p: TrocaDeCodigo): boolean {
  const desafio = createHash("sha256").update(p.verificador).digest("base64url");
  const retorno = p.redirectUri ?? linha.redirect_uri;
  return linha.cliente_id === p.clienteId && linha.desafio === desafio && retorno === linha.redirect_uri;
}

/**
 * Troca o código pelos tokens; null se ele não vale (o aplicativo recebe invalid_grant).
 *
 *   const tokens = await trocarCodigoOauth(banco, { codigo, clienteId, redirectUri, verificador });
 */
export function trocarCodigoOauth(banco: Banco, p: TrocaDeCodigo): Promise<TokensOauth | null> {
  return transacao(banco, async (t) => {
    const hash = hashDoToken(p.codigo);
    const r = await t.query<LinhaCodigo>(
      "update codigo_oauth set usado_em = now() where codigo_hash = $1 and usado_em is null and expira_em > now() returning *",
      [hash],
    );
    const linha = r.rows[0];
    if (!linha) {
      await derrubarPorCodigoRepetido(t, hash);
      return null;
    }
    if (!trocaConfere(linha, p)) return null;
    return emitirTokens(t, {
      familia: linha.id,
      clienteId: linha.cliente_id,
      usuarioId: linha.usuario_id,
      negocioId: linha.negocio_id,
    });
  });
}

async function derrubarPorCodigoRepetido(c: Conexao, codigoHash: string): Promise<void> {
  const r = await c.query<{ id: string }>("select id from codigo_oauth where codigo_hash = $1 and usado_em is not null", [codigoHash]);
  if (r.rows[0]) await revogarFamilia(c, r.rows[0].id);
}

async function emitirTokens(c: Conexao, a: Autorizacao): Promise<TokensOauth> {
  const inserir = async (escopo: Escopo, validadeS: number): Promise<string> => {
    const token = gerarToken();
    await c.query(
      `insert into acesso (negocio_id, usuario_id, token_hash, descricao, escopo, cliente_id, familia, expira_em)
       values ($1, $2, $3, 'oauth', $4, $5, $6, now() + make_interval(secs => $7::int))`,
      [a.negocioId, a.usuarioId, hashDoToken(token), escopo, a.clienteId, a.familia, validadeS],
    );
    return token;
  };
  return {
    access_token: await inserir("oauth", VALIDADE_USO_S),
    token_type: "Bearer",
    expires_in: VALIDADE_USO_S,
    refresh_token: await inserir("renovacao", VALIDADE_RENOVACAO_S),
    scope: ESCOPO_OAUTH,
  };
}

interface LinhaRenovacao {
  id: string;
  familia: string;
  usuario_id: string;
  negocio_id: string;
  repetido: boolean;
}

/**
 * Troca o token de renovação por um par novo; null se ele não vale, ou se a pessoa saiu da equipe.
 *
 *   const tokens = await renovarTokens(banco, { renovacao: refreshToken, clienteId });
 */
export function renovarTokens(banco: Banco, p: { renovacao: string; clienteId: string }): Promise<TokensOauth | null> {
  return transacao(banco, async (t) => {
    const r = await t.query<LinhaRenovacao>(
      `select id, familia, usuario_id, negocio_id,
              coalesce(substituido_em < now() - make_interval(secs => $3::int), false) as repetido
         from acesso where token_hash = $1 and cliente_id = $2 and escopo = 'renovacao' and revogado_em is null for update`,
      [hashDoToken(p.renovacao), p.clienteId, TOLERANCIA_RENOVACAO_S],
    );
    const linha = r.rows[0];
    if (!linha) return null;
    if (linha.repetido) {
      await revogarFamilia(t, linha.familia);
      return null;
    }
    if (!(await sessaoPorToken(t, p.renovacao, "renovacao"))) return null;
    await t.query("update acesso set substituido_em = coalesce(substituido_em, now()) where id = $1", [linha.id]);
    await t.query("delete from acesso where familia = $1 and expira_em < now()", [linha.familia]);
    return emitirTokens(t, { familia: linha.familia, clienteId: p.clienteId, usuarioId: linha.usuario_id, negocioId: linha.negocio_id });
  });
}

async function revogarFamilia(c: Conexao, familia: string): Promise<void> {
  await c.query("update acesso set revogado_em = now() where familia = $1 and revogado_em is null", [familia]);
}

/**
 * O aplicativo avisou que não vai mais usar (RFC 7009): cai a autorização inteira.
 *
 *   await revogarTokenOauth(banco, { token, clienteId });
 */
export async function revogarTokenOauth(c: Conexao, p: { token: string; clienteId: string }): Promise<void> {
  const r = await c.query<{ familia: string }>("select familia from acesso where token_hash = $1 and cliente_id = $2", [
    hashDoToken(p.token),
    p.clienteId,
  ]);
  if (r.rows[0]) await revogarFamilia(c, r.rows[0].familia);
}

/** Aplicativo ligado ao caderno, como aparece em "Meu acesso". */
export interface AplicativoConectado {
  id: string;
  nome: string;
  desde: Date;
}

/**
 * Aplicativos que a pessoa autorizou neste negócio e que ainda têm acesso.
 *
 *   const apps = await aplicativosConectados(banco, neg.id, sessao.usuarioId); // [{ nome: "Claude", ... }]
 */
export async function aplicativosConectados(c: Conexao, negocioId: string, usuarioId: string): Promise<AplicativoConectado[]> {
  const r = await c.query<AplicativoConectado>(
    `select a.familia as id, o.nome, min(a.criado_em) as desde from acesso a join cliente_oauth o on o.id = a.cliente_id
      where a.negocio_id = $1 and a.usuario_id = $2 and a.escopo = 'renovacao' and a.revogado_em is null and a.expira_em > now()
      group by a.familia, o.nome order by desde`,
    [negocioId, usuarioId],
  );
  return r.rows;
}

/**
 * Desliga um aplicativo que a própria pessoa autorizou. False se não é dela ou já estava desligado.
 *
 *   await desconectarAplicativo(banco, neg.id, sessao.usuarioId, familia);
 */
export async function desconectarAplicativo(c: Conexao, negocioId: string, usuarioId: string, familia: string): Promise<boolean> {
  const r = await c.query(
    "update acesso set revogado_em = now() where negocio_id = $1 and usuario_id = $2 and familia = $3 and revogado_em is null",
    [negocioId, usuarioId, familia],
  );
  return (r.rowCount ?? 0) > 0;
}
