import type { Banco } from "../db/banco.js";
import type { Correio } from "../correio/correio.js";
import type { Log } from "../log.js";
import { abrirPedidoDeCodigo, cartaDoCodigo, type PedidoDeCodigo } from "./codigo.js";

export const PEDIU_DEMAIS = "Você já pediu um código há pouco. Espere um minuto e tente de novo.";

/**
 * Abre o pedido e manda o código; devolve o id do pedido, ou null se a pessoa pediu demais.
 * O envio não é esperado: a demora do e-mail revelaria quem tem cadastro. Se falhar, fica no log.
 * `deveEnviar: false` faz tudo igual, menos enviar (e-mail sem cadastro).
 *
 *   const pedidoId = await mandarCodigo({ banco, correio, log }, { email, finalidade: "entrar" }, true);
 */
export async function mandarCodigo(
  d: { banco: Banco; correio: Correio; log?: Log },
  pedido: PedidoDeCodigo,
  deveEnviar: boolean,
): Promise<string | null> {
  const aberto = await abrirPedidoDeCodigo(d.banco, pedido);
  if (!aberto) return null;
  if (deveEnviar) {
    const carta = cartaDoCodigo(pedido.email.trim(), aberto.codigo, aberto.pedidoId);
    void d.correio.enviarCarta(carta).catch((e: unknown) => d.log?.("o código por e-mail não saiu", { erro: e }));
  }
  return aberto.pedidoId;
}
