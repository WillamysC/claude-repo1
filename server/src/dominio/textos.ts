/**
 * Textos que o robô manda. São modelos fixos preenchidos pelo servidor:
 * o LLM nunca escreve um número que chega para a vendedora.
 */
import type { Cliente } from "./clientes.js";
import { dataCurta } from "./datas.js";
import { brl, type Centavos } from "./dinheiro.js";
import { somaItens, type Aberto, type ItemCompra, type Lancamento } from "./livro.js";
import type { ResultadoPeriodo } from "./lucro.js";
import { MODELO_COBRANCA, MODELO_COMPROVANTE, preencherModelo } from "./modelos-mensagem.js";

const RODAPE_DESFAZ = '\n_Errou? Mande "desfaz"._';

const qtd = (n: number): string => (Number.isInteger(n) ? String(n) : n.toLocaleString("pt-BR"));

/**
 * "3 dudu + 2 brigadeiro" (ou "compra" sem itens).
 *
 *   descItens([{ nome: "dudu", qtd: 3, precoCentavos: 250 }]) // "3 dudu"
 */
export function descItens(itens: ItemCompra[] | null): string {
  return (itens ?? []).map((i) => `${qtd(i.qtd)} ${i.nome}`).join(" + ") || "compra";
}

/**
 * Tira o rodapé "Errou? Mande desfaz", que só faz sentido no WhatsApp (o chat e o painel têm o próprio jeito de desfazer).
 *
 *   semRodape(confirmacaoPagamento(ana, 500, 0)) // sem a linha do desfaz
 */
export function semRodape(texto: string): string {
  return texto.endsWith(RODAPE_DESFAZ) ? texto.slice(0, -RODAPE_DESFAZ.length) : texto;
}

/**
 * Situação do saldo em poucas palavras, minúsculas.
 *
 *   situacaoSaldo(1500) // "deve R$ 15,00"
 */
export function situacaoSaldo(saldo: Centavos): string {
  if (saldo > 0) return `deve ${brl(saldo)}`;
  if (saldo < 0) return `tem crédito de ${brl(-saldo)}`;
  return "em dia";
}

function linhaSaldo(nome: string, saldo: Centavos): string {
  if (saldo > 0) return `${nome} deve ${brl(saldo)} no total.`;
  if (saldo < 0) return `${nome} ficou com ${brl(-saldo)} de crédito.`;
  return `${nome} não deve nada. ✅`;
}

function situacaoCompra(l: Lancamento): string {
  if (l.valor_centavos === 0) return "pago";
  if (l.pago_na_hora_centavos > 0) return `pagou ${brl(l.pago_na_hora_centavos)}, ${brl(l.valor_centavos)} no fiado`;
  return "fiado";
}

/**
 * Confirmação de venda anotada, com o saldo novo.
 *
 *   confirmacaoCompra(ana, lancamento, 2800) // "✅ Ana Paula: 6 dudu, R$ 18,00, fiado.\n..."
 */
export function confirmacaoCompra(cliente: Cliente, l: Lancamento, saldo: Centavos): string {
  const total = l.total_centavos ?? l.valor_centavos;
  return `✅ ${cliente.nome}: ${descItens(l.itens)}, ${brl(total)}, ${situacaoCompra(l)}.\n${linhaSaldo(cliente.nome, saldo)}${RODAPE_DESFAZ}`;
}

/**
 * Confirmação de pagamento anotado.
 *
 *   confirmacaoPagamento(ana, 500, 1100) // "✅ Ana pagou R$ 5,00.\nAna deve R$ 11,00 no total.\n..."
 */
export function confirmacaoPagamento(cliente: Cliente, valor: Centavos, saldo: Centavos): string {
  return `✅ ${cliente.nome} pagou ${brl(valor)}.\n${linhaSaldo(cliente.nome, saldo)}${RODAPE_DESFAZ}`;
}

/**
 * Confirmação de estorno ("desfaz").
 *
 *   confirmacaoEstorno(ana, pagamento, 1100) // "↩️ Desfeito: pagamento de R$ 5,00 de Ana. ..."
 */
export function confirmacaoEstorno(cliente: Cliente, l: Lancamento, saldo: Centavos): string {
  const oQue =
    l.tipo === "pagamento"
      ? `pagamento de ${brl(-l.valor_centavos)}`
      : `${descItens(l.itens)} (${brl(l.total_centavos ?? l.valor_centavos)})`;
  return `↩️ Desfeito: ${oQue} de ${cliente.nome}.\n${linhaSaldo(cliente.nome, saldo)}`;
}

const primeiroNome = (cliente: Cliente): string => cliente.nome.split(/\s+/)[0]!;

export interface DadosCobranca {
  cliente: Cliente;
  negocio: string;
  abertos: Aberto[];
  saldo: Centavos;
  pix?: string;
  /** Texto editado pela dona; sem ele, o padrão. */
  modelo?: string | null;
}

/**
 * Mensagem de cobrança que a dona manda pelo WhatsApp dela.
 *
 *   mensagemCobranca({ cliente: ana, negocio: "Dudus da Vila", abertos, saldo: 1500, pix })
 */
export function mensagemCobranca(opts: DadosCobranca): string {
  const itens = opts.abertos
    .map((a) => `• ${dataCurta(a.lancamento.ocorreu_em)}: ${descItens(a.lancamento.itens)} (${brl(a.restaCentavos)})`)
    .join("\n");
  return preencherModelo(MODELO_COBRANCA, opts.modelo, {
    nome: primeiroNome(opts.cliente),
    negocio: opts.negocio,
    itens,
    valor: brl(opts.saldo),
    pix: opts.pix ? `Pix copia e cola (já com o valor):\n${opts.pix}` : "",
  });
}

export interface DadosComprovante {
  cliente: Cliente;
  negocio: string;
  venda: Lancamento;
  /** Saldo da cliente agora: o comprovante pode ser mandado dias depois da venda. */
  saldo: Centavos;
  modelo?: string | null;
}

/** Com valor combinado ("3 por 5"), o preço de cada item não bate com o total e só confundiria a cliente. */
function itensDoComprovante(venda: Lancamento): string {
  const itens = venda.itens ?? [];
  const comPreco = somaItens(itens) === venda.total_centavos;
  return itens.map((i) => `• ${qtd(i.qtd)} ${i.nome}${comPreco ? `: ${brl(somaItens([i]))}` : ""}`).join("\n");
}

function situacaoParaCliente(venda: Lancamento, saldo: Centavos): string {
  if (venda.valor_centavos === 0) return "Pago ✅";
  const anotado =
    venda.pago_na_hora_centavos > 0
      ? `Pagou ${brl(venda.pago_na_hora_centavos)}, ficou ${brl(venda.valor_centavos)} anotado.`
      : "Ficou anotado no fiado.";
  return `${anotado} ${saldo > 0 ? `Saldo total: ${brl(saldo)}.` : "Hoje está tudo quitado ✅"}`;
}

/**
 * Comprovante da venda, para a cliente.
 *
 *   mensagemComprovante({ cliente: ana, negocio: "Dudus da Vila", venda, saldo: 750 })
 */
export function mensagemComprovante(opts: DadosComprovante): string {
  return preencherModelo(MODELO_COMPROVANTE, opts.modelo, {
    nome: primeiroNome(opts.cliente),
    negocio: opts.negocio,
    data: dataCurta(opts.venda.ocorreu_em),
    itens: itensDoComprovante(opts.venda),
    total: brl(opts.venda.total_centavos ?? opts.venda.valor_centavos),
    situacao: situacaoParaCliente(opts.venda, opts.saldo),
  });
}

export interface OpcoesResumoMes {
  mes: string;
  diaHoje: number;
  diasRestantes: number;
  unidade: string;
  noFiado: Centavos;
}

/**
 * Resumo do mês em texto: vendido, margem, ponto de equilíbrio e quanto falta.
 *
 *   resumoMes(resultado, { mes: "Novembro", diaHoje: 20, diasRestantes: 10, unidade: "unidades", noFiado: 0 })
 */
export function resumoMes(r: ResultadoPeriodo, opts: OpcoesResumoMes): string {
  if (r.margem === null || r.fixos === 0)
    return `📊 ${opts.mes}: vendido ${brl(r.receita)}.\nPra eu calcular seu lucro, me diga o custo dos produtos ("o dudu de morango sai 85 centavos") e as contas fixas do mês ("luz do freezer 90").`;
  const cab = `📊 ${opts.mes} até hoje (dia ${opts.diaHoje})\nVendido: ${brl(r.receita)} · margem de ${Math.round(r.margem * 100)}%\nContas fixas: ${brl(r.fixos)}`;
  if (r.pontoEquilibrio === null) return `${cab}\n⚠️ Sua margem está zerada ou negativa: o preço não cobre o custo.`;
  const pe = `Ponto de equilíbrio: ${brl(r.pontoEquilibrio)}${r.unidadesPE ? ` (≈ ${r.unidadesPE} ${opts.unidade} no mês)` : ""}`;
  const fiado = opts.noFiado > 0 ? `\n⚠️ ${brl(opts.noFiado)} estão no fiado. "cobra a <nome>" ajuda a fechar o mês.` : "";
  return `${cab}\n${pe}\n\n${linhaEmpate(r, opts)}${fiado}`;
}

function linhaEmpate(r: ResultadoPeriodo, opts: OpcoesResumoMes): string {
  if (!r.faltaParaEmpatar || r.faltaParaEmpatar <= 0) return `Você já passou do empate: lucro estimado de ${brl(r.resultado ?? 0)}. 🎉`;
  return `Faltam ${brl(r.faltaParaEmpatar)} pra empatar${ritmoParaEmpatar(r.faltaUnidades, opts)}.`;
}

function ritmoParaEmpatar(faltaUnidades: number | null, opts: OpcoesResumoMes): string {
  if (!faltaUnidades) return "";
  // Último dia do mês: dividir por zero dias daria "Infinity por dia".
  if (opts.diasRestantes <= 0) return ` (≈ ${faltaUnidades} ${opts.unidade}). Hoje é o último dia do mês`;
  return ` (≈ ${faltaUnidades} ${opts.unidade} em ${opts.diasRestantes} dias, uns ${Math.ceil(faltaUnidades / opts.diasRestantes)} por dia)`;
}
