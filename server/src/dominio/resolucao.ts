/** Achar um cliente ou produto pelo que a pessoa escreveu, sem nunca escolher sozinho entre dois parecidos. */

export type ComoAchou = "id" | "nome" | "apelido" | "primeiro_nome" | "trecho";

export type Resolucao<T> =
  { tipo: "unico"; item: T; como: ComoAchou } | { tipo: "ambiguo"; opcoes: T[] } | { tipo: "nenhum"; parecidos: T[] };

/**
 * Uma regra de busca. `seVarios` diz o que fazer quando mais de um item casa:
 * perguntar ("ambiguo") ou tentar a próxima regra ("continuar").
 */
export interface RegraBusca<T> {
  como: ComoAchou;
  casa: (item: T, alvo: string) => boolean;
  seVarios: "ambiguo" | "continuar";
}

/**
 * "Dudu de Morango " → "dudu de morango" (sem acento, minúsculo, espaços simples).
 *
 *   normalizar("  Ação  Já ") // "acao ja"
 */
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Aplica as regras em ordem e para na primeira que decide. Null = nenhuma regra decidiu.
 *
 *   resolverPorRegras(clientes, "ana", REGRAS_CLIENTE) // { tipo: "unico", item: anaPaula, como: "primeiro_nome" }
 */
export function resolverPorRegras<T>(todos: T[], alvo: string, regras: RegraBusca<T>[]): Resolucao<T> | null {
  for (const regra of regras) {
    const achados = todos.filter((item) => regra.casa(item, alvo));
    if (achados.length === 1) return { tipo: "unico", item: achados[0]!, como: regra.como };
    if (achados.length > 1 && regra.seVarios === "ambiguo") return { tipo: "ambiguo", opcoes: achados };
  }
  return null;
}
