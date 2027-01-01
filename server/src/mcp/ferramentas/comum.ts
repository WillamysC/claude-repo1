/** Peças comuns às ferramentas do conector: respostas, validações e mensagens de cliente não encontrado. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Banco, Conexao } from "../../db/banco.js";
import type { Cliente } from "../../dominio/clientes.js";
import { centavosDeReais, type Centavos } from "../../dominio/dinheiro.js";
import { FORMAS_PAGAMENTO } from "../../dominio/livro.js";
import type { Papel } from "../../dominio/equipe.js";
import type { Negocio } from "../../dominio/negocio.js";
import { dataDaOperacao } from "../../dominio/operacoes.js";
import type { Resolucao } from "../../dominio/resolucao.js";

/** O que cada grupo de ferramentas recebe. O negócio vem do link de acesso, nunca de um parâmetro. */
export interface Contexto {
  s: McpServer;
  banco: Banco;
  neg: Negocio;
  /** Pessoa do link (fase 6): é a autora do que anotar, e os links que pedir (painel) são dela. */
  usuarioId: string;
  /** Papel dela no negócio; decide, por exemplo, se desfaz o que outra pessoa anotou. */
  papel: Papel;
  /** Roda numa transação: ou grava tudo, ou nada. */
  tx: <T>(fn: (c: Conexao) => Promise<T>) => Promise<T>;
  /** Endereço público do servidor, para montar links. */
  urlBase?: string;
  /** Login por e-mail ligado: quem tem e-mail abre o painel sem link secreto. */
  loginLigado?: boolean;
}

export type Resposta = { content: { type: "text"; text: string }[]; isError?: boolean };

/** O chat e o painel desfazem pelo próprio caminho; esta é a dica que vai no lugar do "mande desfaz" do WhatsApp. */
export const DICA_DESFAZER = "\nSe errou, é só pedir para desfazer.";

/**
 * Resposta de texto para o chat de IA.
 *
 *   return responderTexto("✅ Produto cadastrado");
 */
export function responderTexto(text: string): Resposta {
  return { content: [{ type: "text", text }] };
}

/**
 * Recusa: o prefixo fixo avisa o modelo (pelas instruções) que nada foi gravado e que deve perguntar.
 *
 *   return naoAnotado("Informe o valor pago.");
 */
export function naoAnotado(motivo: string): Resposta {
  return responderTexto(`NADA FOI ANOTADO. ${motivo}`);
}

/**
 * Reais opcionais (como chegam do chat) → centavos opcionais.
 *
 *   centavosOpcionais(2.5) // 250; centavosOpcionais(undefined) // undefined
 */
export function centavosOpcionais(reais: number | undefined): Centavos | undefined {
  return reais === undefined ? undefined : centavosDeReais(reais);
}

export const Reais = z.number().finite().nonnegative().max(1_000_000);
export const DataIso = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "use AAAA-MM-DD")
  .optional()
  .describe("AAAA-MM-DD. Omita para hoje.");
export const FormaPagamento = z.enum(FORMAS_PAGAMENTO).optional();

/**
 * Cliente numa linha, com o id para o modelo reusar na próxima chamada.
 *
 *   descCliente(ana) // "Ana Paula (tel. 5581999991234) · Rua 7 [id: ...]"
 */
export function descCliente(c: Cliente): string {
  return `${c.nome}${c.telefone ? ` (tel. ${c.telefone})` : ""}${c.endereco ? ` · ${c.endereco}` : ""} [id: ${c.id}]`;
}

type ParaQue = "venda" | "pagamento" | "consulta";

/** O que perguntar quando a cliente não foi achada, com e sem parecidos. Venda pode ser cliente nova; pagamento não. */
const PERGUNTA_SEM_CLIENTE: Record<ParaQue, { comParecidos: string; semParecidos: string }> = {
  venda: {
    comParecidos: "Pergunte se é um desses ou se é cliente nova (aí chame de novo com cliente_novo=true).",
    semParecidos: "Pergunte se é cliente nova (aí chame de novo com cliente_novo=true) ou se está anotada com outro nome.",
  },
  pagamento: {
    comParecidos: "Pergunte se é um desses. Pagamento só se anota para quem já está no caderno.",
    semParecidos:
      "Pagamento só se anota para quem já está no caderno. Pergunte se está anotada com outro nome, ou se a compra ainda não foi anotada (aí anote a venda primeiro).",
  },
  consulta: { comParecidos: "Pergunte se é um desses.", semParecidos: "Pergunte se está anotada com outro nome." },
};

/**
 * Explica por que o cliente não foi resolvido. `para` muda a sugestão:
 * numa venda, pode ser cliente nova; num pagamento, não (quem é novo não tem o que pagar).
 *
 *   if (rc.tipo !== "unico") return explicarCliente(rc, "Ana", "pagamento");
 */
export function explicarCliente(r: Exclude<Resolucao<Cliente>, { tipo: "unico" }>, texto: string, para: ParaQue): Resposta {
  const responder = para === "consulta" ? responderTexto : naoAnotado;
  if (r.tipo === "ambiguo")
    return responder(
      `Tem mais de um cliente que pode ser "${texto}":\n${r.opcoes.map((o, i) => `${i + 1}) ${descCliente(o)}`).join("\n")}\nPergunte qual é e chame de novo usando o id.`,
    );
  const parecidos = r.parecidos.length ? ` Parecidos:\n${r.parecidos.map((o) => `- ${descCliente(o)}`).join("\n")}\n` : " ";
  const perguntas = PERGUNTA_SEM_CLIENTE[para];
  return responder(`Não achei cliente "${texto}".${parecidos}${r.parecidos.length ? perguntas.comParecidos : perguntas.semParecidos}`);
}

/**
 * Data efetiva: a informada, ou hoje no fuso do negócio. Data no futuro é recusada.
 *
 *   const data = dataOu(neg, a.data); if (typeof data !== "string") return data;
 */
export function dataOu(neg: Negocio, data?: string): string | Resposta {
  const r = dataDaOperacao(neg.fuso, data);
  return r.ok ? r.data : naoAnotado(r.mensagem);
}
