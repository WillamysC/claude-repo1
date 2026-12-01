import pg from "pg";
import { MIGRACOES } from "./migracoes.js";

// bigint (int8) volta como number. Centavos de um negócio de bairro cabem com folga em 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

/**
 * Interface fina do banco, do projeto. O resto do código não importa `pg`:
 * trocar de driver (ou usar um falso nos testes) mexe só neste arquivo.
 */
export interface ResultadoConsulta<T> {
  rows: T[];
  rowCount: number | null;
}

/** Linha sem tipo definido (consultas de apoio, como `select 1`). */
export type LinhaSolta = Record<string, unknown>;

export interface Conexao {
  query<T = LinhaSolta>(sql: string, parametros?: unknown[]): Promise<ResultadoConsulta<T>>;
}

/** Conexão separada do pool, usada por uma transação; devolva com `liberar()`. */
export interface ConexaoReservada extends Conexao {
  liberar(): void;
}

export interface Banco extends Conexao {
  reservar(): Promise<ConexaoReservada>;
  encerrar(): Promise<void>;
}

/**
 * Conexão com o Postgres.
 * Com `ca` (o certificado .crt do Supabase, em texto), a conexão é cifrada E o servidor é verificado.
 * Nesse caso o sslmode da URL é ignorado, porque no driver `pg` ele sobrescreveria o certificado.
 *
 *   const banco = criarBanco(cfg.DATABASE_URL, { ca: cfg.DATABASE_SSL_CA });
 */
export function criarBanco(url: string, opts: { ca?: string } = {}): Banco {
  const ca = opts.ca?.trim().replace(/\\n/g, "\n");
  if (!ca) return adaptarPool(new pg.Pool({ connectionString: url, max: 5 }));
  return adaptarPool(new pg.Pool({ connectionString: urlSemSsl(url), max: 5, ssl: { ca, rejectUnauthorized: true } }));
}

function urlSemSsl(url: string): string {
  const u = new URL(url);
  for (const p of ["sslmode", "ssl", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"]) u.searchParams.delete(p);
  return u.toString();
}

/** O driver devolve linhas sem tipo; o tipo pedido por quem chama é confiado aqui, num lugar só. */
async function consultar<T>(alvo: pg.Pool | pg.PoolClient, sql: string, parametros?: unknown[]): Promise<ResultadoConsulta<T>> {
  const r = await alvo.query(sql, parametros);
  return { rows: r.rows as T[], rowCount: r.rowCount };
}

function adaptarPool(pool: pg.Pool): Banco {
  return {
    query: (sql, parametros) => consultar(pool, sql, parametros),
    reservar: async () => {
      const cliente = await pool.connect();
      return { query: (sql, parametros) => consultar(cliente, sql, parametros), liberar: () => cliente.release() };
    },
    encerrar: () => pool.end(),
  };
}

/**
 * Roda `fn` numa transação; desfaz tudo se der erro.
 *
 *   await transacao(banco, (c) => registrarCompra(c, compra));
 */
export async function transacao<T>(banco: Banco, fn: (c: Conexao) => Promise<T>): Promise<T> {
  const c = await banco.reservar();
  try {
    await c.query("begin");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.liberar();
  }
}

/**
 * Aplica as migrações que faltam, em ordem.
 *
 *   await migrar(banco, console.log);
 */
export async function migrar(banco: Banco, log: (m: string) => void = () => {}): Promise<void> {
  await transacao(banco, async (c) => {
    // Trava para duas instâncias subindo juntas não rodarem a mesma migração.
    await c.query("select pg_advisory_xact_lock(727274)");
    await c.query("create table if not exists _migracao (nome text primary key, rodada_em timestamptz not null default now())");
    const feitas = new Set((await c.query<{ nome: string }>("select nome from _migracao")).rows.map((r) => r.nome));
    for (const m of MIGRACOES.filter((x) => !feitas.has(x.nome))) {
      await c.query(m.sql);
      await c.query("insert into _migracao (nome) values ($1)", [m.nome]);
      log(`migração aplicada: ${m.nome}`);
    }
  });
}
