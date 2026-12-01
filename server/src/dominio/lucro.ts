import type { Centavos } from "./dinheiro.js";

/**
 * Ponto de equilíbrio (a "fórmula do lucro"):
 *   margem de contribuição = (preço − custo) ÷ preço
 *   ponto de equilíbrio    = custos fixos ÷ margem
 *   unidades para empatar  = ponto de equilíbrio ÷ preço
 * Com vários produtos, a margem é a média ponderada do que foi vendido no período.
 */
export interface ContaPE {
  margem: number; // 0..1 (negativa = preço abaixo do custo)
  pontoEquilibrio: Centavos | null; // null = margem ≤ 0, nunca empata
  unidades: number | null;
}

/**
 * Margem, ponto de equilíbrio e unidades para empatar de um produto só.
 *
 *   contaPE(800, 299, 100000) // { margem: 0.626, pontoEquilibrio: 159681, unidades: 200 }
 */
export function contaPE(preco: Centavos, custo: Centavos, fixos: Centavos): ContaPE {
  const margem = preco > 0 ? (preco - custo) / preco : 0;
  if (margem <= 0) return { margem, pontoEquilibrio: null, unidades: null };
  const pe = Math.round(fixos / margem);
  return { margem, pontoEquilibrio: pe, unidades: Math.ceil(pe / preco) };
}

/**
 * Preço que dá a margem desejada: custo ÷ (1 − margem).
 *
 *   precoParaMargem(299, 0.6) // 748
 */
export function precoParaMargem(custo: Centavos, margemDesejada: number): Centavos | null {
  if (!(margemDesejada > 0 && margemDesejada < 1)) return null;
  return Math.round(custo / (1 - margemDesejada));
}

export interface ItemVendido {
  qtd: number;
  precoCentavos: Centavos;
  custoCentavos?: Centavos | null;
}

export interface ResultadoPeriodo {
  receita: Centavos;
  custoVariavel: Centavos; // inclui estimativa para itens sem custo informado
  margem: number | null; // null = nenhum custo conhecido
  contribuicao: Centavos | null;
  fixos: Centavos;
  resultado: Centavos | null; // contribuição − fixos
  pontoEquilibrio: Centavos | null;
  faltaParaEmpatar: Centavos | null;
  unidades: number;
  precoMedio: Centavos | null;
  unidadesPE: number | null;
  faltaUnidades: number | null;
  receitaSemCusto: Centavos; // vendas de itens sem custo: margem estimada pela média dos outros
}

/** Somatórios brutos das vendas, antes de qualquer estimativa. */
export interface SomasVendas {
  receita: Centavos;
  custo: Centavos; // só dos itens com custo informado
  receitaComCusto: Centavos;
  receitaSemCusto: Centavos;
  unidades: number;
}

/**
 * Soma receita, custo conhecido e unidades dos itens vendidos.
 *
 *   somarVendas([{ qtd: 2, precoCentavos: 300, custoCentavos: 100 }]) // { receita: 600, custo: 200, ... }
 */
export function somarVendas(itens: ItemVendido[]): SomasVendas {
  const s: SomasVendas = { receita: 0, custo: 0, receitaComCusto: 0, receitaSemCusto: 0, unidades: 0 };
  for (const i of itens) {
    const v = Math.round(i.qtd * i.precoCentavos);
    s.receita += v;
    s.unidades += i.qtd;
    if (i.custoCentavos == null) s.receitaSemCusto += v;
    else {
      s.custo += Math.round(i.qtd * i.custoCentavos);
      s.receitaComCusto += v;
    }
  }
  return s;
}

/** Divide e arredonda para cima, ou null quando o divisor é nulo/zero. */
const unidadesPara = (valor: Centavos | null, precoMedio: Centavos | null): number | null =>
  valor !== null && precoMedio ? Math.ceil(valor / precoMedio) : null;

/**
 * Resultado do período: margem ponderada, contribuição, ponto de equilíbrio e quanto falta.
 * @param margemReserva margem a usar se nenhum item vendido tiver custo (ex.: média do catálogo).
 *
 *   resultadoPeriodo(itensDoMes, 14000, 0.6).faltaParaEmpatar
 */
export function resultadoPeriodo(itens: ItemVendido[], fixos: Centavos, margemReserva: number | null = null): ResultadoPeriodo {
  const s = somarVendas(itens);
  const margem = s.receitaComCusto > 0 ? (s.receitaComCusto - s.custo) / s.receitaComCusto : margemReserva;
  const contribuicao = margem === null ? null : Math.round(s.receita * margem);
  const pe = margem !== null && margem > 0 ? Math.round(fixos / margem) : null;
  const precoMedio = s.unidades > 0 ? Math.round(s.receita / s.unidades) : null;
  const falta = pe === null ? null : Math.max(0, pe - s.receita);
  return {
    receita: s.receita,
    custoVariavel: contribuicao === null ? s.custo : s.receita - contribuicao,
    margem,
    contribuicao,
    fixos,
    resultado: contribuicao === null ? null : contribuicao - fixos,
    pontoEquilibrio: pe,
    faltaParaEmpatar: falta,
    unidades: s.unidades,
    precoMedio,
    unidadesPE: unidadesPara(pe, precoMedio),
    faltaUnidades: unidadesPara(falta, precoMedio),
    receitaSemCusto: s.receitaSemCusto,
  };
}
