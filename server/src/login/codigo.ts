import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { hashDoToken } from "../acesso.js";
import type { CartaEmail } from "../correio/correio.js";
import type { Conexao } from "../db/banco.js";

/**
 * Código de 6 números por e-mail. Vale 10 minutos, uma vez só, com 5 tentativas.
 * Ele só confere junto do id do pedido, que fica no navegador de quem pediu: outra pessoa não gasta as
 * tentativas nem aproveita o código de ninguém.
 */
const VALIDADE_CODIGO_MIN = 10;
const MAX_TENTATIVAS = 5;
const MAX_PEDIDOS_POR_HORA = 5;
const ESPERA_ENTRE_PEDIDOS_S = 60;

export type Finalidade = "entrar" | "cadastrar";

export interface PedidoDeCodigo {
  email: string;
  finalidade: Finalidade;
  /** Quem está cadastrando o próprio e-mail; ausente para entrar. */
  usuarioId?: string;
}

/**
 * O mesmo e-mail vira sempre o mesmo texto.
 *
 *   emailNormalizado(" Bia@Exemplo.com ") // "bia@exemplo.com"
 */
export const emailNormalizado = (email: string): string => email.trim().toLowerCase();

const hashDoCodigo = (pedidoId: string, codigo: string): string => hashDoToken(`${pedidoId}:${codigo}`);

/**
 * Abre o pedido e devolve o código para enviar; null se a pessoa pediu demais (1 por minuto, 5 por hora).
 * O limite vale também para e-mail sem cadastro, para a resposta não revelar quem tem conta.
 *
 *   const aberto = await abrirPedidoDeCodigo(banco, { email: "bia@exemplo.com", finalidade: "entrar" });
 */
export async function abrirPedidoDeCodigo(c: Conexao, p: PedidoDeCodigo): Promise<{ pedidoId: string; codigo: string } | null> {
  await c.query("delete from codigo_login where criado_em < now() - interval '1 day'");
  const email = emailNormalizado(p.email);
  if (await pediuDemais(c, email, p.usuarioId)) return null;
  const pedidoId = randomUUID();
  const codigo = String(randomInt(1_000_000)).padStart(6, "0");
  await c.query(
    `insert into codigo_login (id, email, codigo_hash, finalidade, usuario_id, expira_em)
     values ($1, $2, $3, $4, $5, now() + make_interval(mins => $6::int))`,
    [pedidoId, email, hashDoCodigo(pedidoId, codigo), p.finalidade, p.usuarioId ?? null, VALIDADE_CODIGO_MIN],
  );
  return { pedidoId, codigo };
}

async function pediuDemais(c: Conexao, email: string, usuarioId?: string): Promise<boolean> {
  const r = await c.query<{ na_hora: number; agora_mesmo: number }>(
    `select count(*)::int as na_hora,
            count(*) filter (where criado_em > now() - make_interval(secs => $3::int))::int as agora_mesmo
       from codigo_login where (email = $1 or usuario_id = $2) and criado_em > now() - interval '1 hour'`,
    [email, usuarioId ?? null, ESPERA_ENTRE_PEDIDOS_S],
  );
  const { na_hora, agora_mesmo } = r.rows[0]!;
  return na_hora >= MAX_PEDIDOS_POR_HORA || agora_mesmo > 0;
}

/**
 * Confere o código e o gasta. Devolve o e-mail confirmado, ou null (errado, vencido, usado ou tentativas demais).
 * A tentativa é contada antes de comparar, num UPDATE só: chutes em paralelo não passam do limite.
 * Chame fora de transação, para a tentativa errada ficar gravada.
 *
 *   const email = await conferirCodigo(banco, { pedidoId, codigo: "123456", finalidade: "entrar" });
 */
export async function conferirCodigo(
  c: Conexao,
  p: { pedidoId: string; codigo: string; finalidade: Finalidade; usuarioId?: string },
): Promise<string | null> {
  const r = await c.query<{ codigo_hash: string }>(
    `update codigo_login set tentativas = tentativas + 1
      where id = $1 and finalidade = $2 and usuario_id is not distinct from $3::uuid
        and usado_em is null and expira_em > now() and tentativas < $4 returning codigo_hash`,
    [p.pedidoId, p.finalidade, p.usuarioId ?? null, MAX_TENTATIVAS],
  );
  const esperado = r.rows[0]?.codigo_hash;
  if (!esperado || !timingSafeEqual(Buffer.from(esperado), Buffer.from(hashDoCodigo(p.pedidoId, p.codigo)))) return null;
  const gasto = await c.query<{ email: string }>(
    "update codigo_login set usado_em = now() where id = $1 and usado_em is null returning email",
    [p.pedidoId],
  );
  return gasto.rows[0]?.email ?? null;
}

/**
 * O e-mail com o código. Sem link, de propósito: o costume de clicar em link de e-mail é o que o golpe explora.
 *
 *   await correio.enviarCarta(cartaDoCodigo("bia@exemplo.com", "123456", pedidoId));
 */
export function cartaDoCodigo(para: string, codigo: string, pedidoId: string): CartaEmail {
  const aviso = `Vale ${VALIDADE_CODIGO_MIN} minutos. Não passe este código para ninguém. Se não foi você que pediu, ignore este e-mail.`;
  return {
    para,
    assunto: `${codigo} é o seu código do Caderninho`,
    texto: `Seu código do Caderninho: ${codigo}\n\n${aviso}`,
    html:
      `<div style="font:16px/1.5 system-ui,sans-serif;color:#15202a"><p>Seu código do Caderninho:</p>` +
      `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${codigo}</p><p style="color:#5b6873">${aviso}</p></div>`,
    chave: `codigo-${pedidoId}`,
  };
}
