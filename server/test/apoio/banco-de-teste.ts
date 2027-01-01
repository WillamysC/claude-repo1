import { criarBanco, type Banco } from "../../src/db/banco.js";

/** Banco criado do zero por preparar-banco.ts antes de cada rodada. */
export const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://caderninho:caderninho@localhost:5432/caderninho_teste";

/** Um banco por arquivo de teste (os arquivos rodam um por vez; ver vitest.config.ts). */
export function criarBancoDeTeste(): Banco {
  return criarBanco(URL_TESTE);
}

/** Cada teste começa com o caderno vazio. */
export async function limparBanco(banco: Banco): Promise<void> {
  await banco.query("truncate negocio, mensagem, acesso, usuario, auditoria_admin, codigo_login, cliente_oauth cascade");
}

/**
 * Quantas linhas a tabela tem (com filtro opcional). Evita repetir `select count(*)` em cada teste.
 *
 *   expect(await contarLinhas(banco, "cliente", "negocio_id = $1", [neg.id])).toBe(0);
 */
export async function contarLinhas(banco: Banco, tabela: string, filtro = "true", parametros: unknown[] = []): Promise<number> {
  const r = await banco.query<{ n: number }>(`select count(*)::int as n from ${tabela} where ${filtro}`, parametros);
  return r.rows[0]!.n;
}
