/**
 * Cálculos de leitura usados pelo conector MCP e pelo painel, para os dois mostrarem os mesmos números.
 */
import type { Conexao } from "../db/banco.js";
import { custosFixosVigentes, hojeEm, listarProdutos, type CustoFixo } from "./catalogo.js";
import type { Centavos } from "./dinheiro.js";
import { emAberto, itensVendidos, saldo, type Aberto, type Cliente, type Negocio } from "./livro.js";
import { resultadoPeriodo, type ResultadoPeriodo } from "./lucro.js";
import { pixCopiaECola } from "./pix.js";
import { mensagemCobranca } from "./textos.js";

export const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "(81) 99999-1234" → "5581999991234". Devolve null se não parecer um telefone com DDD. */
export function normalizarTelefone(s: string): string | null {
  let d = s.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.length >= 12 && d.length <= 13 ? d : null;
}

/** Link que abre o WhatsApp com o texto pronto; sem telefone, a pessoa escolhe o contato. */
export const linkWhatsApp = (fone: string | null, texto: string): string => `https://wa.me/${fone ?? ""}?text=${encodeURIComponent(texto)}`;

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

/** Resumo de um mês (padrão: o atual). Devolve null se o mês ainda não começou. */
export async function calcularMes(c: Conexao, neg: Negocio, mes?: string): Promise<Mes | null> {
  const hoje = hojeEm(neg.fuso);
  const m = mes ?? hoje.slice(0, 7);
  const [y, mm] = m.split("-").map(Number) as [number, number];
  const ultimoDia = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  const de = `${m}-01`;
  const ate = `${m}-${String(ultimoDia).padStart(2, "0")}`;
  if (de > hoje) return null;
  const atual = m === hoje.slice(0, 7);
  const [itens, fixos, prods, somas] = await Promise.all([
    itensVendidos(c, neg.id, de, ate),
    custosFixosVigentes(c, neg.id, atual ? hoje : ate),
    listarProdutos(c, neg.id),
    c.query<{ no_fiado: number; recebido: number; vendas: number }>(
      `select coalesce(sum(valor_centavos) filter (where tipo = 'compra'), 0)::bigint as no_fiado,
              coalesce(sum(pago_na_hora_centavos) filter (where tipo = 'compra'), 0)::bigint
                + coalesce(-sum(valor_centavos) filter (where tipo = 'pagamento'), 0)::bigint as recebido,
              count(*) filter (where tipo = 'compra')::int as vendas
         from lancamento l
        where negocio_id = $1 and ocorreu_em between $2 and $3 and tipo in ('compra', 'pagamento')
          and not exists (select 1 from lancamento e where e.estorna_id = l.id)`,
      [neg.id, de, ate],
    ),
  ]);
  const comCusto = prods.filter((p) => p.custo_centavos != null && p.preco_centavos > 0);
  const reserva = comCusto.length ? comCusto.reduce((t, p) => t + (p.preco_centavos - p.custo_centavos!) / p.preco_centavos, 0) / comCusto.length : null;
  const resultado = resultadoPeriodo(itens, fixos.reduce((t, f) => t + f.valor_centavos, 0), reserva);
  const dia = atual ? Number(hoje.slice(8)) : ultimoDia;
  const s = somas.rows[0]!;
  return {
    mes: m, nomeMes: MESES[mm - 1] ?? m, de, ate, atual, dia, ultimoDia, diasRestantes: ultimoDia - dia, resultado,
    noFiado: s.no_fiado, recebido: s.recebido, vendas: s.vendas, fixos,
    metaFaturamento: neg.meta_lucro_centavos && resultado.margem && resultado.margem > 0 ? Math.round((resultado.fixos + neg.meta_lucro_centavos) / resultado.margem) : null,
  };
}

export interface Cobranca {
  saldo: Centavos;
  abertos: Aberto[];
  texto: string;
  link: string;
  temPix: boolean;
}

/** Mensagem de cobrança pronta (com Pix no valor, se configurado). Null se o cliente não deve nada. */
export async function montarCobranca(c: Conexao, neg: Negocio, cli: Cliente): Promise<Cobranca | null> {
  const s0 = await saldo(c, cli.id);
  if (s0 <= 0) return null;
  const abertos = await emAberto(c, cli.id);
  const temPix = Boolean(neg.pix_chave && neg.pix_nome && neg.pix_cidade);
  const pix = temPix ? pixCopiaECola({ chave: neg.pix_chave!, nome: neg.pix_nome!, cidade: neg.pix_cidade!, valorCentavos: s0 }) : undefined;
  const texto = mensagemCobranca({ cliente: cli, negocio: neg.nome ?? "nosso caderno", abertos, saldo: s0, pix });
  return { saldo: s0, abertos, texto, link: linkWhatsApp(cli.telefone, texto), temPix };
}
