import { z } from "zod";
import { custosFixosVigentes, definirCustoFixo, somaFixos, type CustoFixo } from "../../dominio/custos-fixos.js";
import { hojeEm } from "../../dominio/datas.js";
import { brl, centavosDeReais, type Centavos } from "../../dominio/dinheiro.js";
import { contaPE, precoParaMargem } from "../../dominio/lucro.js";
import type { Negocio } from "../../dominio/negocio.js";
import { calcularMes, type Mes } from "../../dominio/relatorios.js";
import { vocabularioDo, type Ramo } from "../../dominio/ramo.js";
import { resumoMes } from "../../dominio/textos.js";
import { type Contexto, Reais, type Resposta, responderTexto } from "./comum.js";

/**
 * "Luz R$ 90,00, Celular R$ 50,00" (ou "nenhuma").
 *
 *   listaFixos(fixos) // "Celular R$ 50,00, Luz R$ 90,00"
 */
export function listaFixos(fixos: CustoFixo[]): string {
  return fixos.map((f) => `${f.nome} ${brl(f.valor_centavos)}`).join(", ") || "nenhuma";
}

/**
 * Resumo do mês para o chat: o texto comum mais as notas que só o chat mostra.
 *
 *   textoResumoMes(mes, neg)
 */
export function textoResumoMes(m: Mes, neg: Negocio): string {
  const r = m.resultado;
  const opts = {
    mes: m.nomeMes.charAt(0).toUpperCase() + m.nomeMes.slice(1),
    diaHoje: m.dia,
    diasRestantes: m.diasRestantes,
    ramo: neg.ramo,
    noFiado: m.noFiado,
  };
  // No chat não existe o comando "cobra a <nome>" do WhatsApp.
  let txt = resumoMes(r, opts).replace('"cobra a <nome>" ajuda a fechar o mês.', "Cobrar quem deve ajuda a fechar o mês.");
  if (r.receitaSemCusto > 0) txt += `\n(${brl(r.receitaSemCusto)} em vendas de itens sem custo informado: usei a margem média dos outros.)`;
  if (neg.meta_lucro_centavos && m.metaFaturamento)
    txt += `\nPara lucrar ${brl(neg.meta_lucro_centavos)} no mês, a meta de vendas é ${brl(m.metaFaturamento)}.`;
  if (m.fixos.length) txt += `\nContas fixas: ${listaFixos(m.fixos)}.`;
  return txt;
}

export interface Simulacao {
  precoCentavos: Centavos;
  custoCentavos: Centavos;
  fixosCentavos: Centavos;
  margemDesejadaPct?: number;
}

/**
 * Texto do "e se eu vender a X?".
 *
 *   textoSimulacao({ precoCentavos: 800, custoCentavos: 299, fixosCentavos: 100000, margemDesejadaPct: 60 })
 */
export function textoSimulacao(sim: Simulacao, ramo: Ramo = "produtos"): string {
  const c = contaPE(sim.precoCentavos, sim.custoCentavos, sim.fixosCentavos);
  const preco = brl(sim.precoCentavos);
  const custo = brl(sim.custoCentavos);
  if (c.pontoEquilibrio === null)
    return `Vendendo a ${preco} com custo de ${custo}, cada venda dá prejuízo: o preço não cobre o custo.` + textoPrecoSugerido(sim);
  const pe =
    sim.fixosCentavos > 0
      ? `Com ${brl(sim.fixosCentavos)} de contas fixas, o ponto de equilíbrio é ${brl(c.pontoEquilibrio)} (≈ ${c.unidades} ${vocabularioDo(ramo).plural} no mês).`
      : "Sem contas fixas informadas, não dá para calcular o ponto de equilíbrio.";
  return `Preço ${preco} · custo ${custo}\nMargem de contribuição: ${(c.margem * 100).toFixed(1).replace(".", ",")}%\n${pe}${textoPrecoSugerido(sim)}`;
}

function textoPrecoSugerido(sim: Simulacao): string {
  if (!sim.margemDesejadaPct) return "";
  const p = precoParaMargem(sim.custoCentavos, sim.margemDesejadaPct / 100);
  return p ? `\nPara ter ${sim.margemDesejadaPct}% de margem, o preço seria ${brl(p)}.` : "";
}

/** Lucro: contas fixas, resumo do mês e simulação de preço. */
export function registrarLucro(ctx: Contexto): void {
  registrarDefinirCustoFixo(ctx);
  registrarResumoDoMes(ctx);
  registrarSimularPreco(ctx);
}

function registrarDefinirCustoFixo({ s, banco, neg, tx }: Contexto): void {
  s.registerTool(
    "definir_custo_fixo",
    {
      title: "Definir conta fixa do mês",
      description:
        "Cadastra ou muda o valor mensal de uma conta fixa (luz do freezer, aluguel, celular, MEI). Valor 0 encerra a conta. As contas cadastradas aparecem no resumo_do_mes.",
      inputSchema: { nome: z.string().min(1).max(60), valor_mensal: Reais },
      annotations: { idempotentHint: true },
    },
    async ({ nome, valor_mensal }): Promise<Resposta> => {
      const hoje = hojeEm(neg.fuso);
      const valor = centavosDeReais(valor_mensal);
      await tx((c) => definirCustoFixo(c, neg.id, nome, valor, hoje));
      const fs = await custosFixosVigentes(banco, neg.id, hoje);
      const feito = valor > 0 ? `${nome}: ${brl(valor)} por mês` : `${nome} encerrada`;
      return responderTexto(`✅ ${feito}.\nContas fixas agora: ${listaFixos(fs)} · total ${brl(somaFixos(fs))}`);
    },
  );
}

function registrarResumoDoMes({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "resumo_do_mes",
    {
      title: "Resumo e lucro do mês",
      description:
        "Vendas do mês, margem de contribuição, contas fixas, ponto de equilíbrio (quanto vender para empatar, em reais e unidades), quanto falta e quanto está no fiado. " +
        'Responde "estou tendo lucro?", "quanto falta pra empatar?", "como tá o mês?".',
      inputSchema: {
        mes: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional()
          .describe("AAAA-MM. Omita para o mês atual."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ mes }): Promise<Resposta> => {
      const m = await calcularMes(banco, neg, mes);
      if (!m) return responderTexto(`${mes} ainda não começou.`);
      return responderTexto(textoResumoMes(m, neg));
    },
  );
}

const EntradaSimularPreco = {
  preco_venda: Reais.positive(),
  custo: Reais,
  custos_fixos: Reais.optional().describe("Omita para usar as contas fixas cadastradas"),
  margem_desejada_pct: z.number().gt(0).lt(100).optional(),
};

function registrarSimularPreco({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "simular_preco",
    {
      title: "Simular preço",
      description:
        'Simula "e se eu vender a X?": margem, ponto de equilíbrio e unidades para empatar. Com margem_desejada, sugere o preço. Não grava nada.',
      inputSchema: EntradaSimularPreco,
      annotations: { readOnlyHint: true },
    },
    async (a): Promise<Resposta> => {
      const fixos = a.custos_fixos !== undefined ? centavosDeReais(a.custos_fixos) : somaFixos(await custosFixosVigentes(banco, neg.id));
      const sim = {
        precoCentavos: centavosDeReais(a.preco_venda),
        custoCentavos: centavosDeReais(a.custo),
        fixosCentavos: fixos,
        margemDesejadaPct: a.margem_desejada_pct,
      };
      return responderTexto(textoSimulacao(sim, neg.ramo));
    },
  );
}
