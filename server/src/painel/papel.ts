import type { Sessao } from "../acesso.js";
import type { Papel } from "../dominio/equipe.js";
import { pode } from "../dominio/permissoes.js";
import type { MesPainel, ResumoPainel } from "./resumo.js";

/**
 * O que o painel mostra para cada papel (fase 6c). A regra vem de dominio/permissoes.ts, a mesma do conector:
 * quem não é a dona não recebe custo, margem, contas fixas nem lucro (nem no JSON, não só na tela).
 */

/** Quem está vendo o painel, para a página decidir abas e botões. */
export interface VocePainel {
  papel: Papel;
  verLucro: boolean;
  /** Tela Equipe: só a dona, e só depois que o admin liberou para o negócio. */
  gerirEquipe: boolean;
  /** Tela Ajustes: nome, Pix, contas fixas, meta e texto da cobrança. */
  configurar: boolean;
  /** Mostrar quem anotou cada lançamento (o negócio tem a tela Equipe liberada). */
  mostrarAutor: boolean;
}

/** O mês sem lucro: o que a equipe vê na tela inicial (vendido, recebido, número de vendas). */
export type MesDaEquipe = Pick<MesPainel, "nome" | "receita" | "vendas" | "recebido">;

/** O resumo que vai para a página: sem lucro para quem não é a dona, e com o `voce`. */
export type ResumoDoPapel = Omit<ResumoPainel, "mes"> & { mes: MesPainel | MesDaEquipe; voce: VocePainel };

/**
 * Permissões do painel para a sessão.
 *
 *   vocePainel(sessao) // { papel: "membro", verLucro: false, gerirEquipe: false, configurar: false, mostrarAutor: true }
 */
export function vocePainel(sessao: Sessao): VocePainel {
  const liberada = sessao.negocio.equipe_liberada;
  return {
    papel: sessao.papel,
    verLucro: pode(sessao.papel, "ver_lucro"),
    gerirEquipe: liberada && pode(sessao.papel, "gerir_equipe"),
    configurar: pode(sessao.papel, "configurar_negocio"),
    mostrarAutor: liberada,
  };
}

/**
 * Tira do resumo o que o papel não pode ver: lucro do mês, custos dos produtos e a meta de lucro.
 *
 *   c.json(resumoParaPapel(await montarResumoPainel(banco, neg), vocePainel(sessao)))
 */
export function resumoParaPapel(r: ResumoPainel, voce: VocePainel): ResumoDoPapel {
  if (voce.verLucro) return { ...r, voce };
  const { nome, receita, vendas, recebido } = r.mes;
  return {
    ...r,
    voce,
    negocio: { ...r.negocio, metaLucro: null },
    mes: { nome, receita, vendas, recebido },
    produtos: r.produtos.map((p) => ({ ...p, custo: null })),
  };
}
