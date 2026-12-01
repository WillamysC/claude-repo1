import type { Papel } from "./equipe.js";

/**
 * O que cada papel pode fazer. Conector MCP e painel perguntam aqui, para as duas portas seguirem a mesma regra.
 * Margem, custos e lucro são só da dona: decisão da fase 6 (docs/ARQUITETURA.md, "Equipe e admin").
 */
export type Acao =
  | "anotar" // vendas, pagamentos, desfazer o que a própria pessoa anotou
  | "desfazer_dos_outros" // desfazer o último lançamento de qualquer pessoa da equipe
  | "ver_clientes" // buscar, consultar, devedores, cobrança
  | "cadastrar_clientes"
  | "editar_catalogo" // preço e custo dos produtos
  | "ver_lucro" // custos fixos, resumo do mês, simulação de preço
  | "configurar_negocio" // nome, Pix, meta
  | "gerir_equipe"
  | "abrir_painel";

const DO_MEMBRO: ReadonlySet<Acao> = new Set<Acao>(["anotar", "ver_clientes", "cadastrar_clientes", "abrir_painel"]);

/**
 * Se o papel pode fazer a ação. A dona pode tudo.
 *
 *   pode("membro", "ver_lucro") // false
 */
export function pode(papel: Papel, acao: Acao): boolean {
  return papel === "dono" || DO_MEMBRO.has(acao);
}
