/** Textos das ferramentas de clientes. Separados do registro das ferramentas para cada arquivo ter um assunto. */
import type { Cliente, ClienteComSaldo } from "../../dominio/clientes.js";
import { dataBR, dataCurta, diasEntre } from "../../dominio/datas.js";
import { brl, type Centavos } from "../../dominio/dinheiro.js";
import type { Aberto, Lancamento } from "../../dominio/livro.js";
import type { Cobranca } from "../../dominio/relatorios.js";
import { situacaoSaldo } from "../../dominio/textos.js";
import { descCliente } from "./comum.js";

const capitalizar = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Lista da busca: uma cliente por linha com a situação do saldo.
 *
 *   textoBuscaClientes([ana]) // "- Ana Paula [id: ...]: deve R$ 15,00"
 */
export function textoBuscaClientes(clientes: ClienteComSaldo[]): string {
  return clientes.map((c) => `- ${descCliente(c)}: ${situacaoSaldo(c.saldo)}`).join("\n");
}

/**
 * Detalhes opcionais da cliente (observação, apelidos, limite), cada um na sua linha.
 *
 *   detalhesCliente(ana) // "\nObservação: paga dia 5\nApelidos: Aninha"
 */
export function detalhesCliente(cli: Cliente): string {
  return (
    (cli.observacao ? `\nObservação: ${cli.observacao}` : "") +
    (cli.apelidos.length ? `\nApelidos: ${cli.apelidos.join(", ")}` : "") +
    (cli.limite_centavos ? `\nLimite de fiado: ${brl(cli.limite_centavos)}` : "")
  );
}

/**
 * Uma linha do histórico para o chat.
 *
 *   linhaHistorico(compra) // "- 12/11/2026 compra 1 bolo: R$ 8,00 (R$ 8,00 no fiado)"
 */
export function linhaHistorico(l: Lancamento): string {
  if (l.tipo !== "compra") return `- ${dataBR(l.ocorreu_em)} ${l.tipo}: ${brl(Math.abs(l.valor_centavos))}`;
  const itens = (l.itens ?? []).map((i) => `${i.qtd} ${i.nome}`).join(" + ");
  const fiado = l.valor_centavos > 0 ? ` (${brl(l.valor_centavos)} no fiado)` : " (pago)";
  return `- ${dataBR(l.ocorreu_em)} compra ${itens}: ${brl(l.total_centavos ?? 0)}${fiado}`;
}

/**
 * Ficha da cliente: saldo, compras em aberto e os 8 últimos registros.
 *
 *   textoConsultaCliente(ana, 1150, abertos, historico)
 */
export function textoConsultaCliente(cli: Cliente, saldo: Centavos, abertos: Aberto[], historico: Lancamento[]): string {
  const obs = cli.observacao ? `\nObservação: ${cli.observacao}` : "";
  const limite = cli.limite_centavos ? ` · limite ${brl(cli.limite_centavos)}` : "";
  const ultimos = historico.slice(-8).reverse().map(linhaHistorico);
  const emAberto = abertos.length
    ? `\n\nEm aberto (do mais antigo):\n${abertos.map((x) => `- ${dataBR(x.lancamento.ocorreu_em)}: ${brl(x.restaCentavos)}`).join("\n")}`
    : "";
  const registros = ultimos.length ? `\n\nÚltimos registros:\n${ultimos.join("\n")}` : "\n\nNenhum registro ainda.";
  return `${descCliente(cli)}${obs}\n${capitalizar(situacaoSaldo(saldo))}${limite}${emAberto}${registros}`;
}

/**
 * Linha de devedora: quanto e desde quando.
 *
 *   linhaDevedor("Ana", 1150, "2026-11-05", "2026-11-21") // "- Ana: R$ 11,50 (desde 05/11, 16 dias)"
 */
export function linhaDevedor(nome: string, saldo: Centavos, desde: string | undefined, hoje: string): string {
  const quando = desde ? ` (desde ${dataCurta(desde)}, ${diasEntre(desde, hoje)} dias)` : "";
  return `- ${nome}: ${brl(saldo)}${quando}`;
}

/**
 * Cobrança pronta para o chat: texto, link do WhatsApp e dicas do que falta configurar.
 *
 *   textoCobranca(ana, await montarCobranca(banco, neg, ana))
 */
export function textoCobranca(cli: Cliente, cob: Cobranca): string {
  return (
    `Cobrança de ${cli.nome} (${brl(cob.saldo)}):\n\n${cob.texto}\n\n` +
    `Abrir no WhatsApp ${cli.telefone ? "da cliente" : "(escolha o contato)"}: ${cob.link}` +
    (cob.temPix ? "" : "\n\n(Sem Pix: configure chave, nome e cidade com configurar_negocio.)") +
    (cli.telefone ? "" : "\n(Dica: cadastre o telefone da cliente para o link abrir direto na conversa dela.)")
  );
}
