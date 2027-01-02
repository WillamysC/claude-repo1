import type { Conexao } from "../db/banco.js";
import { colunasCliente, type Cliente } from "./clientes.js";
import { assertCentavos, type Centavos } from "./dinheiro.js";

/**
 * Livro-razão do fiado. Só acrescenta lançamentos; correção é estorno.
 * Convenção: valor_centavos é o efeito no saldo (+ aumenta a dívida, − diminui).
 * Uma compra é sempre registrada, mesmo paga na hora, porque ela conta no faturamento e no lucro.
 */

export interface ItemCompra {
  produtoId?: string;
  nome: string;
  qtd: number;
  precoCentavos: Centavos;
  custoCentavos?: Centavos | null;
}

export const FORMAS_PAGAMENTO = ["pix", "dinheiro", "cartao"] as const;
export type Forma = (typeof FORMAS_PAGAMENTO)[number];
export type Origem = "whatsapp" | "painel" | "mcp";

export interface Lancamento {
  id: string;
  negocio_id: string;
  cliente_id: string;
  tipo: "compra" | "pagamento" | "estorno" | "ajuste";
  valor_centavos: number;
  total_centavos: number | null;
  pago_na_hora_centavos: number;
  itens: ItemCompra[] | null;
  forma: Forma | null;
  ocorreu_em: string; // YYYY-MM-DD
  estorna_id: string | null;
  /** Quem anotou (fase 6c); null nos lançamentos antigos e nos do robô. */
  autor_id: string | null;
  criado_em: Date;
}

export interface NovaCompra {
  negocioId: string;
  clienteId: string;
  itens: ItemCompra[];
  /** Quando ela fala o valor ("3 dudu por 5 reais"), vale o informado em vez da soma dos itens. */
  totalInformadoCentavos?: Centavos;
  pagoNaHoraCentavos?: Centavos;
  forma?: Forma;
  ocorreuEm: string;
  mensagemId?: string;
  origem?: Origem;
  autorId?: string;
}

export interface NovoPagamento {
  negocioId: string;
  clienteId: string;
  valorCentavos: Centavos;
  forma?: Forma;
  ocorreuEm: string;
  mensagemId?: string;
  origem?: Origem;
  autorId?: string;
}

export interface Registro {
  lancamento: Lancamento;
  saldo: Centavos;
}

export interface Aberto {
  lancamento: Lancamento;
  restaCentavos: Centavos;
}

const COLUNAS_LANCAMENTO =
  "id, negocio_id, cliente_id, tipo, valor_centavos, total_centavos, pago_na_hora_centavos, itens, forma, to_char(ocorreu_em, 'YYYY-MM-DD') as ocorreu_em, estorna_id, autor_id, criado_em";

/** Filtro SQL "este lançamento (alias l) não foi estornado". */
export const NAO_ESTORNADO = "not exists (select 1 from lancamento e where e.estorna_id = l.id)";

/**
 * Soma qtd × preço de cada item, arredondando por item (como na calculadora da vendedora).
 *
 *   somaItens([{ nome: "dudu", qtd: 3, precoCentavos: 250 }]) // 750
 */
export function somaItens(itens: Pick<ItemCompra, "qtd" | "precoCentavos">[]): Centavos {
  return itens.reduce((s, i) => s + Math.round(i.qtd * i.precoCentavos), 0);
}

/**
 * Grava a compra (paga, fiado ou parte paga) e devolve o saldo novo da cliente.
 *
 *   await registrarCompra(banco, { negocioId, clienteId, ocorreuEm: hoje, itens: [{ nome: "dudu", qtd: 2, precoCentavos: 250 }] });
 */
export async function registrarCompra(c: Conexao, n: NovaCompra): Promise<Registro> {
  const { total, pago } = validarCompra(n);
  const r = await c.query<Lancamento>(
    `insert into lancamento (negocio_id, cliente_id, tipo, valor_centavos, total_centavos, pago_na_hora_centavos, itens, forma, ocorreu_em, mensagem_id, origem, autor_id)
     values ($1, $2, 'compra', $3, $4, $5, $6, $7, $8, $9, $10, $11) returning ${COLUNAS_LANCAMENTO}`,
    [
      n.negocioId,
      n.clienteId,
      total - pago,
      total,
      pago,
      JSON.stringify(n.itens),
      pago > 0 ? (n.forma ?? null) : null,
      n.ocorreuEm,
      n.mensagemId ?? null,
      n.origem ?? "whatsapp",
      n.autorId ?? null,
    ],
  );
  return { lancamento: r.rows[0]!, saldo: await saldo(c, n.clienteId) };
}

function validarCompra(n: NovaCompra): { total: Centavos; pago: Centavos } {
  if (!n.itens.length && n.totalInformadoCentavos === undefined)
    throw new Error("Compra sem itens e sem valor (esperado ao menos um item ou totalInformadoCentavos)");
  n.itens.forEach(validarItem);
  const total = n.totalInformadoCentavos ?? somaItens(n.itens);
  const pago = n.pagoNaHoraCentavos ?? 0;
  assertCentavos(total, "total");
  assertCentavos(pago, "pago na hora");
  if (total <= 0) throw new Error(`Compra com valor zero ou negativo (total ${total}; esperado > 0)`);
  if (pago < 0 || pago > total)
    throw new Error(`Valor pago na hora (${pago}) maior que a compra (${total}) ou negativo; esperado entre 0 e o total`);
  return { total, pago };
}

function validarItem(i: ItemCompra): void {
  if (!(i.qtd > 0)) throw new Error(`Quantidade inválida para ${i.nome} (recebi ${i.qtd}; esperado > 0)`);
  assertCentavos(i.precoCentavos, "preço");
  if (i.custoCentavos != null) assertCentavos(i.custoCentavos, "custo");
}

/**
 * Grava um pagamento (abate a dívida) e devolve o saldo novo.
 *
 *   await registrarPagamento(banco, { negocioId, clienteId, valorCentavos: 500, forma: "pix", ocorreuEm: hoje });
 */
export async function registrarPagamento(c: Conexao, n: NovoPagamento): Promise<Registro> {
  assertCentavos(n.valorCentavos, "valor");
  if (n.valorCentavos <= 0) throw new Error(`Pagamento precisa ser maior que zero (recebi ${n.valorCentavos} centavos)`);
  const r = await c.query<Lancamento>(
    `insert into lancamento (negocio_id, cliente_id, tipo, valor_centavos, forma, ocorreu_em, mensagem_id, origem, autor_id)
     values ($1, $2, 'pagamento', $3, $4, $5, $6, $7, $8) returning ${COLUNAS_LANCAMENTO}`,
    [
      n.negocioId,
      n.clienteId,
      -n.valorCentavos,
      n.forma ?? null,
      n.ocorreuEm,
      n.mensagemId ?? null,
      n.origem ?? "whatsapp",
      n.autorId ?? null,
    ],
  );
  return { lancamento: r.rows[0]!, saldo: await saldo(c, n.clienteId) };
}

export interface OpcoesEstorno {
  janelaHoras?: number;
  mensagemId?: string;
  origem?: Origem;
  /** Quem desfez; vai como autor do estorno. */
  autorId?: string;
  /** Só o último lançamento de autorId (regra do membro da equipe). */
  soDoAutor?: boolean;
}

/**
 * Desfaz o último lançamento do negócio (feito nas últimas `janelaHoras`), criando um estorno.
 *
 * Com `soDoAutor`, desfaz só o último que essa pessoa anotou (membro da equipe não desfaz o que outra pessoa anotou).
 *
 *   const r = await estornarUltimo(banco, neg.id); // null se não houver o que desfazer
 *   await estornarUltimo(t, neg.id, { origem: "mcp", autorId: bia.id, soDoAutor: true });
 */
export async function estornarUltimo(
  c: Conexao,
  negocioId: string,
  opts: OpcoesEstorno = {},
): Promise<{ estornado: Lancamento; saldo: Centavos } | null> {
  const alvo = await ultimoEstornavel(c, negocioId, opts.janelaHoras ?? 24, opts.soDoAutor ? opts.autorId : undefined);
  if (!alvo) return null;
  await c.query(
    `insert into lancamento (negocio_id, cliente_id, tipo, valor_centavos, ocorreu_em, estorna_id, mensagem_id, origem, autor_id)
     values ($1, $2, 'estorno', $3, current_date, $4, $5, $6, $7)`,
    [negocioId, alvo.cliente_id, -alvo.valor_centavos, alvo.id, opts.mensagemId ?? null, opts.origem ?? "whatsapp", opts.autorId ?? null],
  );
  return { estornado: alvo, saldo: await saldo(c, alvo.cliente_id) };
}

async function ultimoEstornavel(c: Conexao, negocioId: string, janelaHoras: number, autorId?: string): Promise<Lancamento | undefined> {
  const r = await c.query<Lancamento>(
    `select ${COLUNAS_LANCAMENTO} from lancamento l
      where negocio_id = $1 and tipo <> 'estorno' and ${NAO_ESTORNADO}
        and criado_em > now() - make_interval(hours => $2) and ($3::uuid is null or autor_id = $3)
      order by criado_em desc limit 1
      for update`,
    [negocioId, janelaHoras, autorId ?? null],
  );
  return r.rows[0];
}

/**
 * Saldo da cliente: positivo = deve; negativo = crédito.
 *
 *   await saldo(banco, ana.id) // 1500
 */
export async function saldo(c: Conexao, clienteId: string): Promise<Centavos> {
  const r = await c.query<{ s: number }>("select coalesce(sum(valor_centavos), 0)::bigint as s from lancamento where cliente_id = $1", [
    clienteId,
  ]);
  return r.rows[0]!.s;
}

/**
 * Lançamentos válidos (sem os estornados e sem os próprios estornos), do mais antigo ao mais novo.
 *
 *   const historico = await lancamentosValidos(banco, ana.id);
 */
export async function lancamentosValidos(c: Conexao, clienteId: string): Promise<Lancamento[]> {
  const r = await c.query<Lancamento>(
    `select ${COLUNAS_LANCAMENTO} from lancamento l
      where cliente_id = $1 and tipo <> 'estorno' and ${NAO_ESTORNADO}
      order by ocorreu_em, criado_em`,
    [clienteId],
  );
  return r.rows;
}

/**
 * Uma venda válida do negócio (null se não existe, foi desfeita ou é de outro negócio). O id precisa ser um uuid.
 *
 *   const venda = await vendaPorId(banco, neg.id, id);
 */
export async function vendaPorId(c: Conexao, negocioId: string, id: string): Promise<Lancamento | null> {
  const r = await c.query<Lancamento>(
    `select ${COLUNAS_LANCAMENTO} from lancamento l where id = $1 and negocio_id = $2 and tipo = 'compra' and ${NAO_ESTORNADO}`,
    [id, negocioId],
  );
  return r.rows[0] ?? null;
}

/**
 * O que está em aberto, abatendo os pagamentos das compras mais antigas primeiro (como no caderno).
 *
 *   abrirFIFO([compra2800, compra2200, pagamento3050]) // [{ compra2200, restaCentavos: 1950 }]
 */
export function abrirFIFO(lancs: Lancamento[]): Aberto[] {
  let credito = lancs.filter((l) => l.valor_centavos < 0).reduce((s, l) => s - l.valor_centavos, 0);
  const abertos: Aberto[] = [];
  for (const l of lancs.filter((x) => x.valor_centavos > 0)) {
    const resta = l.valor_centavos - credito;
    credito = Math.max(0, -resta);
    if (resta > 0) abertos.push({ lancamento: l, restaCentavos: resta });
  }
  return abertos;
}

/**
 * Compras em aberto da cliente, da mais antiga para a mais nova.
 *
 *   const abertos = await emAberto(banco, ana.id);
 */
export async function emAberto(c: Conexao, clienteId: string): Promise<Aberto[]> {
  return abrirFIFO(await lancamentosValidos(c, clienteId));
}

/**
 * Quem deve, da maior dívida para a menor.
 *
 *   const ds = await devedores(banco, neg.id);
 */
export async function devedores(c: Conexao, negocioId: string): Promise<{ cliente: Cliente; saldo: Centavos }[]> {
  const r = await c.query<Cliente & { saldo: number }>(
    `select ${colunasCliente("c")}, s.saldo_centavos as saldo
       from cliente c join saldo_cliente s on s.cliente_id = c.id
      where c.negocio_id = $1 and s.saldo_centavos > 0
      order by s.saldo_centavos desc`,
    [negocioId],
  );
  return r.rows.map(({ saldo: s, ...cliente }) => ({ cliente, saldo: s }));
}

/**
 * Itens vendidos no período (compras não estornadas), para a conta do lucro.
 *
 *   const itens = await itensVendidos(banco, neg.id, "2026-11-01", "2026-11-30");
 */
export async function itensVendidos(c: Conexao, negocioId: string, de: string, ate: string): Promise<ItemCompra[]> {
  const r = await c.query<{ itens: ItemCompra[] | null; total_centavos: number }>(
    `select itens, total_centavos from lancamento l
      where negocio_id = $1 and tipo = 'compra' and ocorreu_em between $2 and $3 and ${NAO_ESTORNADO}`,
    [negocioId, de, ate],
  );
  return r.rows.flatMap((row) => ratearTotal(row.itens ?? [], row.total_centavos));
}

/**
 * Valor combinado diferente da soma ("3 por 5 reais"): ajusta o preço de cada item proporcionalmente.
 *
 *   ratearTotal([{ nome: "dudu", qtd: 3, precoCentavos: 250 }], 500) // precoCentavos 167
 */
export function ratearTotal(itens: ItemCompra[], totalCentavos: Centavos): ItemCompra[] {
  if (!itens.length) return [{ nome: "Venda", qtd: 1, precoCentavos: totalCentavos, custoCentavos: null }];
  const soma = somaItens(itens);
  if (soma === totalCentavos || soma === 0) return itens;
  const fator = totalCentavos / soma;
  return itens.map((i) => ({ ...i, precoCentavos: Math.round(i.precoCentavos * fator) }));
}
