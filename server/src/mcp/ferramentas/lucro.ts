import { z } from "zod";
import { custosFixosVigentes, definirCustoFixo, hojeEm } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import { contaPE, precoParaMargem } from "../../dominio/lucro.js";
import { calcularMes } from "../../dominio/relatorios.js";
import { resumoMes } from "../../dominio/textos.js";
import { type Contexto, ok, Reais, reais } from "./comum.js";

/** Lucro: contas fixas, resumo do mês e simulação de preço. */
export function registrarLucro({ s, banco, neg, tx }: Contexto): void {
  s.registerTool(
    "definir_custo_fixo",
    {
      title: "Definir conta fixa do mês",
      description: "Cadastra ou muda o valor mensal de uma conta fixa (luz do freezer, aluguel, celular, MEI). Valor 0 encerra a conta. As contas cadastradas aparecem no resumo_do_mes.",
      inputSchema: { nome: z.string().min(1).max(60), valor_mensal: Reais },
      annotations: { idempotentHint: true },
    },
    async ({ nome, valor_mensal }) => {
      const hoje = hojeEm(neg.fuso);
      await tx((c) => definirCustoFixo(c, neg.id, nome, reais(valor_mensal), hoje));
      const fs = await custosFixosVigentes(banco, neg.id, hoje);
      const total = fs.reduce((t, f) => t + f.valor_centavos, 0);
      return ok(`✅ ${valor_mensal > 0 ? `${nome}: ${brl(reais(valor_mensal))} por mês` : `${nome} encerrada`}.\nContas fixas agora: ${fs.map((f) => `${f.nome} ${brl(f.valor_centavos)}`).join(", ") || "nenhuma"} · total ${brl(total)}`);
    },
  );

  s.registerTool(
    "resumo_do_mes",
    {
      title: "Resumo e lucro do mês",
      description:
        "Vendas do mês, margem de contribuição, contas fixas, ponto de equilíbrio (quanto vender para empatar, em reais e unidades), quanto falta e quanto está no fiado. " +
        'Responde "estou tendo lucro?", "quanto falta pra empatar?", "como tá o mês?".',
      inputSchema: { mes: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("AAAA-MM. Omita para o mês atual.") },
      annotations: { readOnlyHint: true },
    },
    async ({ mes }) => {
      const m = await calcularMes(banco, neg, mes);
      if (!m) return ok(`${mes} ainda não começou.`);
      const r = m.resultado;
      let txt = resumoMes(r, { mes: m.nomeMes.charAt(0).toUpperCase() + m.nomeMes.slice(1), diaHoje: m.dia, diasRestantes: m.diasRestantes, unidade: "unidades", noFiado: m.noFiado })
        .replace('"cobra a <nome>" ajuda a fechar o mês.', "Cobrar quem deve ajuda a fechar o mês.");
      if (r.receitaSemCusto > 0) txt += `\n(${brl(r.receitaSemCusto)} em vendas de itens sem custo informado: usei a margem média dos outros.)`;
      if (neg.meta_lucro_centavos && m.metaFaturamento) txt += `\nPara lucrar ${brl(neg.meta_lucro_centavos)} no mês, a meta de vendas é ${brl(m.metaFaturamento)}.`;
      if (m.fixos.length) txt += `\nContas fixas: ${m.fixos.map((f) => `${f.nome} ${brl(f.valor_centavos)}`).join(", ")}.`;
      return ok(txt);
    },
  );

  s.registerTool(
    "simular_preco",
    {
      title: "Simular preço",
      description: 'Simula "e se eu vender a X?": margem, ponto de equilíbrio e unidades para empatar. Com margem_desejada, sugere o preço. Não grava nada.',
      inputSchema: {
        preco_venda: Reais.positive(),
        custo: Reais,
        custos_fixos: Reais.optional().describe("Omita para usar as contas fixas cadastradas"),
        margem_desejada_pct: z.number().gt(0).lt(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const fixos = a.custos_fixos !== undefined ? reais(a.custos_fixos) : (await custosFixosVigentes(banco, neg.id)).reduce((t, f) => t + f.valor_centavos, 0);
      const c = contaPE(reais(a.preco_venda), reais(a.custo), fixos);
      let txt =
        c.pontoEquilibrio === null
          ? `Vendendo a ${brl(reais(a.preco_venda))} com custo de ${brl(reais(a.custo))}, cada venda dá prejuízo: o preço não cobre o custo.`
          : `Preço ${brl(reais(a.preco_venda))} · custo ${brl(reais(a.custo))}\nMargem de contribuição: ${(c.margem * 100).toFixed(1).replace(".", ",")}%\n` +
            (fixos > 0 ? `Com ${brl(fixos)} de contas fixas, o ponto de equilíbrio é ${brl(c.pontoEquilibrio)} (≈ ${c.unidades} unidades no mês).` : "Sem contas fixas informadas, não dá para calcular o ponto de equilíbrio.");
      if (a.margem_desejada_pct) {
        const p = precoParaMargem(reais(a.custo), a.margem_desejada_pct / 100);
        if (p) txt += `\nPara ter ${a.margem_desejada_pct}% de margem, o preço seria ${brl(p)}.`;
      }
      return ok(txt);
    },
  );
}
