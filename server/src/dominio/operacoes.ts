/**
 * Operações que gravam no caderno, com as regras de negócio num lugar só.
 * O conector MCP (que recebe nomes e precisa resolvê-los) e o painel (que já manda ids) chamam estas funções.
 * As mensagens de recusa são neutras; cada lado acrescenta a orientação que faz sentido para ele.
 */
import type { Conexao } from "../db/banco.js";
import { hojeEm } from "./catalogo.js";
import { brl, type Centavos } from "./dinheiro.js";
import {
  estornarUltimo, registrarCompra, registrarPagamento, saldo,
  type Cliente, type Forma, type ItemCompra, type Lancamento, type Origem,
} from "./livro.js";

export type Recusa = { ok: false; motivo: "invalida" | "repetida" | "nada_a_fazer"; mensagem: string };
export type Resultado<T> = ({ ok: true } & T) | Recusa;
const recusa = (motivo: Recusa["motivo"], mensagem: string): Recusa => ({ ok: false, motivo, mensagem });

const COLS_CLIENTE = "id, negocio_id, nome, apelidos, telefone, limite_centavos";

/** Data da operação: a informada (AAAA-MM-DD, não futura) ou hoje no fuso do negócio. */
export function dataDaOperacao(fuso: string, data?: string): Resultado<{ data: string }> {
  const hoje = hojeEm(fuso);
  if (!data) return { ok: true, data: hoje };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data))) return recusa("invalida", `A data "${data}" não é válida (use AAAA-MM-DD).`);
  if (data > hoje) return recusa("invalida", `A data ${data} está no futuro (hoje é ${hoje}).`);
  return { ok: true, data };
}

export async function clientePorId(c: Conexao, negocioId: string, id: string): Promise<Cliente | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return (await c.query<Cliente>(`select ${COLS_CLIENTE} from cliente where id = $1 and negocio_id = $2 and not arquivado`, [id, negocioId])).rows[0] ?? null;
}

export interface PedidoVenda {
  cliente: Cliente;
  itens: ItemCompra[];
  /** Valor fechado ("3 por 5 reais"); se omitido, vale a soma dos itens. */
  totalCombinadoCentavos?: Centavos;
  pagoCentavos?: Centavos;
  forma?: Forma;
  data: string;
  /** A pessoa confirmou que é mesmo uma segunda venda igual. */
  confirmarRepeticao?: boolean;
  origem: Origem;
}

/** Grava uma venda. Recusa total zero, pago maior que o total e venda igual à de menos de 3 minutos atrás. */
export async function anotarVenda(
  c: Conexao,
  negocioId: string,
  p: PedidoVenda,
): Promise<Resultado<{ lancamento: Lancamento; saldo: Centavos; passouLimite: boolean }>> {
  if (!p.itens.length) return recusa("invalida", "A venda não tem itens.");
  for (const i of p.itens) {
    if (!(i.qtd > 0) || i.qtd > 10_000) return recusa("invalida", `Quantidade inválida para ${i.nome}.`);
    if (!Number.isSafeInteger(i.precoCentavos) || i.precoCentavos < 0) return recusa("invalida", `Preço inválido para ${i.nome}.`);
  }
  const soma = p.itens.reduce((t, i) => t + Math.round(i.qtd * i.precoCentavos), 0);
  const total = p.totalCombinadoCentavos ?? soma;
  const pago = p.pagoCentavos ?? 0;
  if (total <= 0) return recusa("invalida", "O total da venda deu zero.");
  if (pago < 0) return recusa("invalida", "Valor pago negativo.");
  if (pago > total) return recusa("invalida", `O valor pago (${brl(pago)}) é maior que a venda (${brl(total)}). Se sobrou, anote o resto como pagamento.`);

  if (!p.confirmarRepeticao) {
    const dup = await c.query(
      `select 1 from lancamento l where negocio_id = $1 and cliente_id = $2 and tipo = 'compra' and total_centavos = $3
          and pago_na_hora_centavos = $4 and itens = $5::jsonb and criado_em > now() - interval '3 minutes'
          and not exists (select 1 from lancamento e where e.estorna_id = l.id)`,
      [negocioId, p.cliente.id, total, pago, JSON.stringify(p.itens)],
    );
    if (dup.rowCount) return recusa("repetida", `Uma venda igual para ${p.cliente.nome} (${brl(total)}) foi anotada há menos de 3 minutos.`);
  }

  const r = await registrarCompra(c, {
    negocioId, clienteId: p.cliente.id, itens: p.itens, totalInformadoCentavos: p.totalCombinadoCentavos,
    pagoNaHoraCentavos: pago, forma: p.forma, ocorreuEm: p.data, origem: p.origem,
  });
  return { ok: true, lancamento: r.lancamento, saldo: r.saldo, passouLimite: Boolean(p.cliente.limite_centavos && r.saldo > p.cliente.limite_centavos) };
}

/** Grava um pagamento. `quitar` paga o saldo inteiro. Recusa quando a cliente não deve nada. */
export async function anotarPagamento(
  c: Conexao,
  negocioId: string,
  p: { cliente: Cliente; valorCentavos?: Centavos; quitar?: boolean; forma?: Forma; data: string; origem: Origem },
): Promise<Resultado<{ valor: Centavos; saldo: Centavos }>> {
  if (!p.quitar && !(p.valorCentavos && p.valorCentavos > 0)) return recusa("invalida", "Informe o valor pago.");
  if (p.valorCentavos !== undefined && !Number.isSafeInteger(p.valorCentavos)) return recusa("invalida", "Valor inválido.");
  const atual = await saldo(c, p.cliente.id);
  const valor = p.quitar ? atual : p.valorCentavos!;
  if (valor <= 0) return recusa("nada_a_fazer", `${p.cliente.nome} não deve nada.`);
  const r = await registrarPagamento(c, { negocioId, clienteId: p.cliente.id, valorCentavos: valor, forma: p.forma, ocorreuEm: p.data, origem: p.origem });
  return { ok: true, valor, saldo: r.saldo };
}

/** Desfaz o último lançamento das últimas 24 horas (vira estorno; nada é apagado). */
export async function desfazerUltimo(c: Conexao, negocioId: string, origem: Origem): Promise<Resultado<{ estornado: Lancamento; saldo: Centavos; cliente: Cliente }>> {
  const r = await estornarUltimo(c, negocioId, { origem });
  if (!r) return recusa("nada_a_fazer", "Não há registro das últimas 24 horas para desfazer.");
  const cliente = (await c.query<Cliente>(`select ${COLS_CLIENTE} from cliente where id = $1`, [r.estornado.cliente_id])).rows[0]!;
  return { ok: true, estornado: r.estornado, saldo: r.saldo, cliente };
}
