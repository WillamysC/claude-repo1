/**
 * Operações que gravam no caderno, com as regras de negócio num lugar só.
 * O conector MCP (que recebe nomes e precisa resolvê-los) e o painel (que já manda ids) chamam estas funções.
 * As mensagens de recusa são neutras; cada lado acrescenta a orientação que faz sentido para ele.
 */
import type { Conexao } from "../db/banco.js";
import { clientePorId, type Cliente } from "./clientes.js";
import { ehDataIso, hojeEm } from "./datas.js";
import { brl, type Centavos } from "./dinheiro.js";
import {
  estornarUltimo,
  NAO_ESTORNADO,
  registrarCompra,
  registrarPagamento,
  saldo,
  somaItens,
  type Forma,
  type ItemCompra,
  type Lancamento,
  type Origem,
} from "./livro.js";

export type Recusa = { ok: false; motivo: "invalida" | "repetida" | "nada_a_fazer"; mensagem: string };
export type Resultado<T> = ({ ok: true } & T) | Recusa;
const recusa = (motivo: Recusa["motivo"], mensagem: string): Recusa => ({ ok: false, motivo, mensagem });

/**
 * Lançada dentro de uma transação para recusar a operação E desfazer o que já foi feito nela
 * (ex.: a cliente nova criada antes de a venda ser recusada). Quem chama converte na resposta do seu lado.
 */
export class Recusou extends Error {
  constructor(readonly recusa: Pick<Recusa, "motivo" | "mensagem">) {
    super(recusa.mensagem);
  }
}

/**
 * Uma venda igual (mesma cliente, itens e valores) em menos disso é tratada como repetição acidental.
 * Sem cliente a janela é curta: no balcão, duas pessoas levam a mesma coisa em seguida; aqui só se pega o toque duplo.
 */
const SEGUNDOS_REPETICAO = { comCliente: 180, semCliente: 20 };
const QTD_MAXIMA = 10_000;

/**
 * Data da operação: a informada (AAAA-MM-DD, não futura) ou hoje no fuso do negócio.
 *
 *   dataDaOperacao("America/Recife", "2026-11-20") // { ok: true, data: "2026-11-20" }
 */
export function dataDaOperacao(fuso: string, data?: string, agora: Date = new Date()): Resultado<{ data: string }> {
  const hoje = hojeEm(fuso, agora);
  if (!data) return { ok: true, data: hoje };
  if (!ehDataIso(data)) return recusa("invalida", `A data "${data}" não é válida (use AAAA-MM-DD).`);
  if (data > hoje) return recusa("invalida", `A data ${data} está no futuro (hoje é ${hoje}).`);
  return { ok: true, data };
}

export interface PedidoVenda {
  /** null = venda sem cliente: só paga por inteiro, na hora. */
  cliente: Cliente | null;
  itens: ItemCompra[];
  /** Valor fechado ("3 por 5 reais"); se omitido, vale a soma dos itens. */
  totalCombinadoCentavos?: Centavos;
  /** Se omitido: nada foi pago (fiado) ou, na venda sem cliente, tudo. */
  pagoCentavos?: Centavos;
  forma?: Forma;
  data: string;
  /** A pessoa confirmou que é mesmo uma segunda venda igual. */
  confirmarRepeticao?: boolean;
  origem: Origem;
  /** Quem anotou (fase 6c). */
  autorId?: string;
}

export interface VendaAnotada {
  lancamento: Lancamento;
  saldo: Centavos;
  passouLimite: boolean;
}

/**
 * Grava uma venda. Recusa total zero, pago maior que o total, fiado sem cliente e venda igual à de instantes atrás.
 *
 *   const r = await anotarVenda(t, neg.id, { cliente, itens, data: hoje, origem: "painel" });
 */
export async function anotarVenda(c: Conexao, negocioId: string, p: PedidoVenda): Promise<Resultado<VendaAnotada>> {
  const valores = validarPedido(p);
  if (!valores.ok) return valores;
  const { total, pago } = valores;
  if (!p.confirmarRepeticao && (await vendaRepetida(c, negocioId, p, total, pago)))
    return recusa("repetida", textoRepetida(p.cliente, total));
  const r = await registrarCompra(c, {
    negocioId,
    clienteId: p.cliente?.id ?? null,
    itens: p.itens,
    totalInformadoCentavos: p.totalCombinadoCentavos,
    pagoNaHoraCentavos: pago,
    forma: p.forma,
    ocorreuEm: p.data,
    origem: p.origem,
    autorId: p.autorId,
  });
  const limite = p.cliente?.limite_centavos;
  return { ok: true, lancamento: r.lancamento, saldo: r.saldo, passouLimite: Boolean(limite && r.saldo > limite) };
}

function validarPedido(p: PedidoVenda): Resultado<{ total: Centavos; pago: Centavos }> {
  if (!p.itens.length) return recusa("invalida", "A venda não tem itens.");
  const itemRuim = p.itens.map(problemaDoItem).find(Boolean);
  if (itemRuim) return recusa("invalida", itemRuim);
  const total = p.totalCombinadoCentavos ?? somaItens(p.itens);
  const pago = p.pagoCentavos ?? (p.cliente ? 0 : total);
  if (total <= 0) return recusa("invalida", "O total da venda deu zero.");
  if (pago < 0) return recusa("invalida", `Valor pago negativo (${brl(pago)}).`);
  if (pago > total)
    return recusa("invalida", `O valor pago (${brl(pago)}) é maior que a venda (${brl(total)}). Se sobrou, anote o resto como pagamento.`);
  if (!p.cliente && pago < total)
    return recusa(
      "invalida",
      `Venda sem cliente precisa estar toda paga (recebi ${brl(pago)} de ${brl(total)}). Para o fiado, diga de quem é.`,
    );
  return { ok: true, total, pago };
}

function problemaDoItem(i: ItemCompra): string | null {
  if (!(i.qtd > 0) || i.qtd > QTD_MAXIMA) return `Quantidade inválida para ${i.nome}: ${i.qtd} (use mais de 0 e até ${QTD_MAXIMA}).`;
  if (!Number.isSafeInteger(i.precoCentavos) || i.precoCentavos < 0)
    return `Preço inválido para ${i.nome}: ${i.precoCentavos} (use centavos inteiros ≥ 0).`;
  return null;
}

function textoRepetida(cliente: Cliente | null, total: Centavos): string {
  if (!cliente) return `Uma venda igual sem cliente (${brl(total)}) foi anotada há menos de ${SEGUNDOS_REPETICAO.semCliente} segundos.`;
  return `Uma venda igual para ${cliente.nome} (${brl(total)}) foi anotada há menos de 3 minutos.`;
}

async function vendaRepetida(c: Conexao, negocioId: string, p: PedidoVenda, total: Centavos, pago: Centavos): Promise<boolean> {
  const segundos = p.cliente ? SEGUNDOS_REPETICAO.comCliente : SEGUNDOS_REPETICAO.semCliente;
  const dup = await c.query(
    `select 1 from lancamento l where negocio_id = $1 and cliente_id is not distinct from $2::uuid and tipo = 'compra' and total_centavos = $3
        and pago_na_hora_centavos = $4 and itens = $5::jsonb and criado_em > now() - make_interval(secs => $6)
        and ${NAO_ESTORNADO}`,
    [negocioId, p.cliente?.id ?? null, total, pago, JSON.stringify(p.itens), segundos],
  );
  return Boolean(dup.rowCount);
}

export interface PedidoPagamento {
  cliente: Cliente;
  valorCentavos?: Centavos;
  quitar?: boolean;
  forma?: Forma;
  data: string;
  origem: Origem;
  autorId?: string;
}

/**
 * Grava um pagamento. `quitar` paga o saldo inteiro. Recusa quando a cliente não deve nada.
 *
 *   await anotarPagamento(t, neg.id, { cliente, quitar: true, data: hoje, origem: "mcp" });
 */
export async function anotarPagamento(
  c: Conexao,
  negocioId: string,
  p: PedidoPagamento,
): Promise<Resultado<{ valor: Centavos; saldo: Centavos }>> {
  if (!p.quitar && !(p.valorCentavos && p.valorCentavos > 0)) return recusa("invalida", "Informe o valor pago.");
  if (p.valorCentavos !== undefined && !Number.isSafeInteger(p.valorCentavos))
    return recusa("invalida", `Valor inválido: ${p.valorCentavos} (use centavos inteiros).`);
  const valor = p.quitar ? await saldo(c, p.cliente.id) : p.valorCentavos!;
  if (valor <= 0) return recusa("nada_a_fazer", `${p.cliente.nome} não deve nada.`);
  const r = await registrarPagamento(c, {
    negocioId,
    clienteId: p.cliente.id,
    valorCentavos: valor,
    forma: p.forma,
    ocorreuEm: p.data,
    origem: p.origem,
    autorId: p.autorId,
  });
  return { ok: true, valor, saldo: r.saldo };
}

/** Quem pede para desfazer: a dona desfaz o último de qualquer pessoa; o membro, só o que ele anotou. */
export interface QuemDesfaz {
  autorId: string;
  podeDesfazerDosOutros: boolean;
}

/**
 * Desfaz o último lançamento das últimas 24 horas (vira estorno; nada é apagado). `cliente` null = venda sem cliente.
 *
 *   const r = await desfazerUltimo(t, neg.id, "painel", { autorId: sessao.usuarioId, podeDesfazerDosOutros: true });
 */
export async function desfazerUltimo(
  c: Conexao,
  negocioId: string,
  origem: Origem,
  quem?: QuemDesfaz,
): Promise<Resultado<{ estornado: Lancamento; saldo: Centavos; cliente: Cliente | null }>> {
  const soDoAutor = quem !== undefined && !quem.podeDesfazerDosOutros;
  const r = await estornarUltimo(c, negocioId, { origem, autorId: quem?.autorId, soDoAutor });
  if (!r) return recusa("nada_a_fazer", `Não há registro${soDoAutor ? " seu" : ""} das últimas 24 horas para desfazer.`);
  const clienteId = r.estornado.cliente_id;
  const cliente = clienteId ? await clientePorId(c, negocioId, clienteId, true) : null;
  return { ok: true, estornado: r.estornado, saldo: r.saldo, cliente };
}
