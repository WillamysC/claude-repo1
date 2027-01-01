import type { Conexao } from "../db/banco.js";

/**
 * Aplicativos (Claude, ChatGPT) que pedem acesso ao caderno. Eles se registram sozinhos (RFC 7591), então o nome
 * não prova nada: o que protege é só aceitar resposta nos endereços abaixo.
 */
const HOSTS_DE_RETORNO: ReadonlySet<string> = new Set(["claude.ai", "claude.com", "chatgpt.com", "chat.openai.com"]);
/** Programas no próprio computador (Claude Code, MCP Inspector), com a porta que tiverem na hora (RFC 8252, 7.3). */
const HOSTS_LOCAIS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface ClienteOauth {
  id: string;
  nome: string;
  redirect_uris: string[];
}

function lerUrl(texto: string): URL | null {
  return URL.canParse(texto) ? new URL(texto) : null;
}

const ehLocal = (u: URL): boolean => u.protocol === "http:" && HOSTS_LOCAIS.has(u.hostname);

/**
 * O endereço pode receber a resposta do login?
 *
 *   retornoPermitido("https://claude.ai/api/mcp/auth_callback") // true
 *   retornoPermitido("https://golpe.exemplo/callback") // false
 */
export function retornoPermitido(endereco: string): boolean {
  const u = lerUrl(endereco);
  if (!u || u.hash || u.username || u.password) return false;
  return ehLocal(u) || (u.protocol === "https:" && u.port === "" && HOSTS_DE_RETORNO.has(u.hostname));
}

/**
 * O endereço do pedido é um dos registrados? Tem de ser idêntico; só a porta muda nos endereços locais.
 *
 *   retornoRegistrado(cliente, "http://localhost:51234/callback")
 */
export function retornoRegistrado(cliente: ClienteOauth, endereco: string): boolean {
  if (!retornoPermitido(endereco)) return false;
  if (cliente.redirect_uris.includes(endereco)) return true;
  const semPorta = (texto: string): string | null => {
    const u = lerUrl(texto);
    if (!u || !ehLocal(u)) return null;
    u.port = "";
    return u.href;
  };
  const pedido = semPorta(endereco);
  return pedido !== null && cliente.redirect_uris.some((r) => semPorta(r) === pedido);
}

/**
 * Registra o aplicativo. Aproveita para apagar os que se registraram há mais de 7 dias e ninguém autorizou.
 *
 *   const cliente = await registrarClienteOauth(banco, "Claude", ["https://claude.ai/api/mcp/auth_callback"]);
 */
export async function registrarClienteOauth(c: Conexao, nome: string, redirectUris: string[]): Promise<ClienteOauth> {
  await c.query(
    `delete from cliente_oauth o where o.criado_em < now() - interval '7 days'
        and not exists (select 1 from acesso a where a.cliente_id = o.id)`,
  );
  const r = await c.query<ClienteOauth>(
    "insert into cliente_oauth (nome, redirect_uris) values ($1, $2) returning id, nome, redirect_uris",
    [nome, redirectUris],
  );
  return r.rows[0]!;
}

/**
 * Aplicativo pelo client_id (confira antes que é um uuid).
 *
 *   const cliente = await clienteOauthPorId(banco, clientId);
 */
export async function clienteOauthPorId(c: Conexao, id: string): Promise<ClienteOauth | null> {
  const r = await c.query<ClienteOauth>("select id, nome, redirect_uris from cliente_oauth where id = $1", [id]);
  return r.rows[0] ?? null;
}
