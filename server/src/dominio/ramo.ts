/**
 * Ramo do negócio: muda as palavras e os exemplos que a pessoa lê, nunca as contas.
 * O painel tem a própria versão em painel-web/util.js (VOCABULARIOS).
 */
export const RAMOS = ["produtos", "servicos"] as const;
export type Ramo = (typeof RAMOS)[number];

export interface Vocabulario {
  /** Como o ramo aparece para a pessoa. */
  rotulo: string;
  /** "≈ 200 unidades no mês" */
  plural: string;
  /** "margem R$ 1,65 por unidade" */
  porItem: string;
  exemploVenda: string;
  exemploCusto: string;
  exemploConta: string;
}

const VOCABULARIOS: Readonly<Record<Ramo, Vocabulario>> = {
  produtos: {
    rotulo: "produtos",
    plural: "unidades",
    porItem: "por unidade",
    exemploVenda: "a Ana levou 3 dudu de morango, fiado",
    exemploCusto: "o dudu de morango sai 85 centavos",
    exemploConta: "luz do freezer 90",
  },
  servicos: {
    rotulo: "serviços",
    plural: "serviços",
    porItem: "por serviço",
    exemploVenda: "a Ana fez pé e mão, fiado",
    exemploCusto: "pé e mão gasta 5 reais de material",
    exemploConta: "aluguel da sala 300",
  },
};

/**
 * Palavras e exemplos do ramo.
 *
 *   vocabularioDo("servicos").plural // "serviços"
 */
export function vocabularioDo(ramo: Ramo): Vocabulario {
  return VOCABULARIOS[ramo];
}
