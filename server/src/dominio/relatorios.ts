/**
 * Cálculos de leitura usados pelo conector MCP e pelo painel, para os dois mostrarem os mesmos números.
 */
import type { Conexao } from "../db/banco.js";
import { listarProdutos, type Produto } from "./catalogo.js";
import type { Cliente } from "./clientes.js";
import { custosFixosVigentes, somaFixos, type CustoFixo } from "./custos-fixos.js";
import { hojeEm, MESES } from "./datas.js";
import type { Centavos } from "./dinheiro.js";
import { emAberto, itensVendidos, NAO_ESTORNADO, saldo, type Aberto, type Lancamento } from "./livro.js";
import { resultadoPeriodo, type ResultadoPeriodo } from "./lucro.js";
import { temPix, type Negocio } from "./negocio.js";
import { pixCopiaECola } from "./pix.js";
import { mensagemCobranca, mensagemComprovante } from "./textos.js";

/**
 * Link que abre o WhatsApp com o texto pronto; sem telefone, a pessoa escolhe o contato.
 *
 *   linkWhatsApp("5581999991234", "Oi!") // "https://wa.me/5581999991234?text=Oi!"
 */
export function linkWhatsApp(fone: string | null, texto: string): string {
  return `https://wa.me/${fone ?? ""}?text=${encodeURIComponent(texto)}`;
}

/** Primeiro e último dia de um mês AAAA-MM. */
export interface LimitesMes {
  mes: string; // AAAA-MM
  numero: number; // 1..12
  de: string;
  ate: string;
  ultimoDia: number;
}

export interface Mes {
  mes: string; // AAAA-MM
  nomeMes: string; // "novembro"
  de: string;
  ate: string;
  atual: boolean;
  dia: number; // dia de hoje, ou o último dia se o mês já acabou
  ultimoDia: number;
  diasRestantes: number;
  resultado: ResultadoPeriodo;
  noFiado: Centavos; // parte das vendas do mês que ficou no fiado
  recebido: Centavos; // pago na hora + pagamentos recebidos no mês
  vendas: number; // quantidade de vendas no mês
  fixos: CustoFixo[];
  metaFaturamento: Centavos | null; // vender quanto para lucrar a meta
}

interface SomasMes {
  no_fiado: number;
  recebido: number;
  vendas: number;
}

/**
 * Primeiro e último dia do mês.
 *
 *   limitesDoMes("2026-02") // { de: "2026-02-01", ate: "2026-02-28", ultimoDia: 28, ... }
 */
export function limitesDoMes(mes: string): LimitesMes {
  const [ano, numero] = mes.split("-").map(Number) as [number, number];
  if (!(ano > 0 && numero >= 1 && numero <= 12)) throw new Error(`Mês inválido: "${mes}" (esperado AAAA-MM)`);
  const ultimoDia = new Date(Date.UTC(ano, numero, 0)).getUTCDate();
  return { mes, numero, de: `${mes}-01`, ate: `${mes}-${String(ultimoDia).padStart(2, "0")}`, ultimoDia };
}

/**
 * Margem média do catálogo, usada quando nada vendido no mês tem custo informado. Null sem nenhum custo.
 *
 *   margemReservaCatalogo([{ preco_centavos: 1000, custo_centavos: 400, ... }]) // 0.6
 */
export function margemReservaCatalogo(produtos: Produto[]): number | null {
  const comCusto = produtos.filter((p) => p.custo_centavos != null && p.preco_centavos > 0);
  if (!comCusto.length) return null;
  return comCusto.reduce((t, p) => t + (p.preco_centavos - p.custo_centavos!) / p.preco_centavos, 0) / comCusto.length;
}

/**
 * Quanto vender no mês para lucrar a meta: (fixos + meta) ÷ margem. Null sem meta ou sem margem positiva.
 *
 *   metaDeFaturamento(10000, 14000, 0.6) // 40000
 */
export function metaDeFaturamento(metaLucro: Centavos | null, fixos: Centavos, margem: number | null): Centavos | null {
  if (!metaLucro || !margem || margem <= 0) return null;
  return Math.round((fixos + metaLucro) / margem);
}

/**
 * Resumo de um mês (padrão: o atual). Devolve null se o mês ainda não começou.
 *
 *   const m = await calcularMes(banco, neg, "2026-11");
 */
export async function calcularMes(c: Conexao, neg: Negocio, mes?: string): Promise<Mes | null> {
  const hoje = hojeEm(neg.fuso);
  const lim = limitesDoMes(mes ?? hoje.slice(0, 7));
  if (lim.de > hoje) return null;
  const atual = lim.mes === hoje.slice(0, 7);
  const [itens, fixos, prods, somas] = await Promise.all([
    itensVendidos(c, neg.id, lim.de, lim.ate),
    custosFixosVigentes(c, neg.id, atual ? hoje : lim.ate),
    listarProdutos(c, neg.id),
    somasDoMes(c, neg.id, lim),
  ]);
  const resultado = resultadoPeriodo(itens, somaFixos(fixos), margemReservaCatalogo(prods));
  const dia = atual ? Number(hoje.slice(8)) : lim.ultimoDia;
  return montarMes({ lim, atual, dia, resultado, fixos, somas, metaLucro: neg.meta_lucro_centavos });
}

interface PecasMes {
  lim: LimitesMes;
  atual: boolean;
  dia: number;
  resultado: ResultadoPeriodo;
  fixos: CustoFixo[];
  somas: SomasMes;
  metaLucro: Centavos | null;
}

function montarMes(p: PecasMes): Mes {
  const { lim, resultado } = p;
  return {
    ...{ mes: lim.mes, nomeMes: MESES[lim.numero - 1] ?? lim.mes, de: lim.de, ate: lim.ate, ultimoDia: lim.ultimoDia },
    ...{ atual: p.atual, dia: p.dia, diasRestantes: lim.ultimoDia - p.dia, resultado, fixos: p.fixos },
    ...{ noFiado: p.somas.no_fiado, recebido: p.somas.recebido, vendas: p.somas.vendas },
    metaFaturamento: metaDeFaturamento(p.metaLucro, resultado.fixos, resultado.margem),
  };
}

async function somasDoMes(c: Conexao, negocioId: string, lim: LimitesMes): Promise<SomasMes> {
  const r = await c.query<SomasMes>(
    `select coalesce(sum(valor_centavos) filter (where tipo = 'compra'), 0)::bigint as no_fiado,
            coalesce(sum(pago_na_hora_centavos) filter (where tipo = 'compra'), 0)::bigint
              + coalesce(-sum(valor_centavos) filter (where tipo = 'pagamento'), 0)::bigint as recebido,
            count(*) filter (where tipo = 'compra')::int as vendas
       from lancamento l
      where negocio_id = $1 and ocorreu_em between $2 and $3 and tipo in ('compra', 'pagamento') and ${NAO_ESTORNADO}`,
    [negocioId, lim.de, lim.ate],
  );
  return r.rows[0]!;
}

const nomeNasMensagens = (neg: Negocio): string => neg.nome ?? "nosso caderno";

export interface Cobranca {
  saldo: Centavos;
  abertos: Aberto[];
  texto: string;
  link: string;
  temPix: boolean;
}

/**
 * Mensagem de cobrança pronta (com Pix no valor, se configurado). Null se o cliente não deve nada.
 *
 *   const cob = await montarCobranca(banco, neg, ana); // cob?.link abre o WhatsApp
 */
export async function montarCobranca(c: Conexao, neg: Negocio, cli: Cliente): Promise<Cobranca | null> {
  const s0 = await saldo(c, cli.id);
  if (s0 <= 0) return null;
  const abertos = await emAberto(c, cli.id);
  const pix = pixDaCobranca(neg, s0);
  const texto = mensagemCobranca({
    cliente: cli,
    negocio: nomeNasMensagens(neg),
    abertos,
    saldo: s0,
    pix,
    modelo: neg.modelo_cobranca,
  });
  return { saldo: s0, abertos, texto, link: linkWhatsApp(cli.telefone, texto), temPix: pix !== undefined };
}

function pixDaCobranca(neg: Negocio, valorCentavos: Centavos): string | undefined {
  if (!temPix(neg)) return undefined;
  return pixCopiaECola({ chave: neg.pix_chave!, nome: neg.pix_nome!, cidade: neg.pix_cidade!, valorCentavos });
}

export interface Comprovante {
  texto: string;
  link: string;
}

/**
 * Comprovante da venda pronto para abrir no WhatsApp.
 *
 *   montarComprovante(neg, ana, venda, 750).link // "https://wa.me/5581999991234?text=Oi%2C%20Ana..."
 */
export function montarComprovante(neg: Negocio, cliente: Cliente, venda: Lancamento, saldoAtual: Centavos): Comprovante {
  const negocio = nomeNasMensagens(neg);
  const texto = mensagemComprovante({ cliente, negocio, venda, saldo: saldoAtual, modelo: neg.modelo_comprovante });
  return { texto, link: linkWhatsApp(cliente.telefone, texto) };
}
