/** Peças comuns às ferramentas do conector: respostas, validações e mensagens de cliente não encontrado. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Banco, Conexao } from "../../db/banco.js";
import type { Resolucao } from "../../dominio/catalogo.js";
import type { Centavos } from "../../dominio/dinheiro.js";
import type { Cliente, Negocio } from "../../dominio/livro.js";
import { dataDaOperacao } from "../../dominio/operacoes.js";

/** O que cada grupo de ferramentas recebe. O negócio vem do link de acesso, nunca de um parâmetro. */
export interface Contexto {
  s: McpServer;
  banco: Banco;
  neg: Negocio;
  /** Roda numa transação: ou grava tudo, ou nada. */
  tx: <T>(fn: (c: Conexao) => Promise<T>) => Promise<T>;
  /** Endereço público do servidor, para montar links. */
  urlBase?: string;
}

export type Resposta = { content: { type: "text"; text: string }[]; isError?: boolean };
export const ok = (text: string): Resposta => ({ content: [{ type: "text", text }] });
export const naoAnotado = (motivo: string): Resposta => ok(`NADA FOI ANOTADO. ${motivo}`);
export const nada = naoAnotado;

/**
 * Lançada dentro de uma transação para recusar a operação E desfazer o que já foi feito nela
 * (ex.: a cliente nova criada antes de a venda ser recusada). Quem chama converte em `nada(...)`.
 */
export class Recusou extends Error {}

export const reais = (v: number): Centavos => Math.round(v * 100);
export const Reais = z.number().finite().nonnegative().max(1_000_000);
export const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use AAAA-MM-DD").optional().describe("AAAA-MM-DD. Omita para hoje.");
export const Forma = z.enum(["pix", "dinheiro", "cartao"]).optional();


export const descCliente = (c: Cliente) => `${c.nome}${c.telefone ? ` (tel. ${c.telefone})` : ""}${c.endereco ? ` · ${c.endereco}` : ""} [id: ${c.id}]`;

/**
 * Explica por que o cliente não foi resolvido. `para` muda a sugestão:
 * numa venda, pode ser cliente nova; num pagamento, não (quem é novo não tem o que pagar).
 */
export function explicarCliente(r: Exclude<Resolucao<Cliente>, { tipo: "unico" }>, texto: string, para: "venda" | "pagamento" | "consulta"): Resposta {
  const nada = (m: string) => (para === "consulta" ? ok(m) : naoAnotado(m));
  if (r.tipo === "ambiguo")
    return nada(`Tem mais de um cliente que pode ser "${texto}":\n${r.opcoes.map((o, i) => `${i + 1}) ${descCliente(o)}`).join("\n")}\nPergunte qual é e chame de novo usando o id.`);
  const parecidos = r.parecidos.length ? ` Parecidos:\n${r.parecidos.map((o) => `- ${descCliente(o)}`).join("\n")}\n` : " ";
  const pergunta =
    para === "venda"
      ? r.parecidos.length
        ? "Pergunte se é um desses ou se é cliente nova (aí chame de novo com cliente_novo=true)."
        : "Pergunte se é cliente nova (aí chame de novo com cliente_novo=true) ou se está anotada com outro nome."
      : para === "pagamento"
        ? r.parecidos.length
          ? "Pergunte se é um desses. Pagamento só se anota para quem já está no caderno."
          : "Pagamento só se anota para quem já está no caderno. Pergunte se está anotada com outro nome, ou se a compra ainda não foi anotada (aí anote a venda primeiro)."
        : r.parecidos.length
          ? "Pergunte se é um desses."
          : "Pergunte se está anotada com outro nome.";
  return nada(`Não achei cliente "${texto}".${parecidos}${pergunta}`);
}

/** Data efetiva: a informada, ou hoje no fuso do negócio. Data no futuro é recusada. */
export function dataOu(neg: Negocio, data?: string): string | Resposta {
  const r = dataDaOperacao(neg.fuso, data);
  return r.ok ? r.data : naoAnotado(r.mensagem);
}
