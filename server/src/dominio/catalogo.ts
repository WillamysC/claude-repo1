import type { Conexao } from "../db/banco.js";
import { assertCentavos, type Centavos } from "./dinheiro.js";
import type { Cliente } from "./livro.js";

export interface Produto {
  id: string;
  nome: string;
  apelidos: string[];
  preco_centavos: number;
  custo_centavos: number | null;
}

export interface CustoFixo {
  id: string;
  nome: string;
  valor_centavos: number;
}

/** "Dudu de Morango " → "dudu de morango" (sem acento, minúsculo, espaços simples). */
export const normalizar = (s: string): string =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Data de hoje (YYYY-MM-DD) no fuso do negócio. */
export const hojeEm = (fuso: string, agora = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);

/* ------------------------------ Produtos ------------------------------ */

const COLS_P = "id, nome, apelidos, preco_centavos, custo_centavos";

export async function listarProdutos(c: Conexao, negocioId: string): Promise<Produto[]> {
  return (await c.query<Produto>(`select ${COLS_P} from produto where negocio_id = $1 and ativo order by nome`, [negocioId])).rows;
}

/** Cria o produto ou atualiza o que já existe com o mesmo nome (sem diferença de acento/maiúscula). */
export async function salvarProduto(
  c: Conexao,
  negocioId: string,
  p: { nome: string; precoCentavos?: Centavos; custoCentavos?: Centavos | null; apelidos?: string[] },
): Promise<{ produto: Produto; criado: boolean }> {
  const nome = p.nome.trim();
  if (!nome) throw new Error("Nome do produto vazio");
  if (p.precoCentavos !== undefined) assertCentavos(p.precoCentavos, "preço");
  if (p.custoCentavos != null) assertCentavos(p.custoCentavos, "custo");
  const atual = (await c.query<Produto>(`select ${COLS_P} from produto where negocio_id = $1 and ativo and normalizar(nome) = normalizar($2)`, [negocioId, nome])).rows[0];
  if (atual) {
    const r = await c.query<Produto>(
      `update produto set preco_centavos = coalesce($2, preco_centavos),
              custo_centavos = case when $3::boolean then $4 else custo_centavos end,
              apelidos = case when $5::text[] is null then apelidos else (select array_agg(distinct a) from unnest(apelidos || $5::text[]) a) end
        where id = $1 returning ${COLS_P}`,
      [atual.id, p.precoCentavos ?? null, p.custoCentavos !== undefined, p.custoCentavos ?? null, p.apelidos ?? null],
    );
    return { produto: r.rows[0]!, criado: false };
  }
  if (p.precoCentavos === undefined) throw new Error(`Produto "${nome}" não existe; informe o preço para cadastrar`);
  const r = await c.query<Produto>(
    `insert into produto (negocio_id, nome, preco_centavos, custo_centavos, apelidos) values ($1, $2, $3, $4, $5) returning ${COLS_P}`,
    [negocioId, nome, p.precoCentavos, p.custoCentavos ?? null, p.apelidos ?? []],
  );
  return { produto: r.rows[0]!, criado: true };
}

export async function removerProduto(c: Conexao, negocioId: string, produtoId: string): Promise<boolean> {
  const r = await c.query("update produto set ativo = false where negocio_id = $1 and id = $2 and ativo", [negocioId, produtoId]);
  return (r.rowCount ?? 0) > 0;
}

/* ---------------------------- Custos fixos ---------------------------- */

export async function custosFixosVigentes(c: Conexao, negocioId: string, em?: string): Promise<CustoFixo[]> {
  return (
    await c.query<CustoFixo>(
      `select id, nome, valor_centavos from custo_fixo
        where negocio_id = $1 and vigente_desde <= coalesce($2::date, current_date)
          and (vigente_ate is null or vigente_ate >= coalesce($2::date, current_date))
        order by nome`,
      [negocioId, em ?? null],
    )
  ).rows;
}

/**
 * Define o valor mensal de uma conta fixa ("luz do freezer", 9000). Valor 0 encerra a conta.
 * Mudar o valor fecha a linha antiga e abre outra, para meses passados continuarem com o valor da época.
 */
export async function definirCustoFixo(c: Conexao, negocioId: string, nome: string, valorCentavos: Centavos, hoje: string): Promise<void> {
  assertCentavos(valorCentavos, "valor");
  if (valorCentavos < 0) throw new Error("Valor negativo");
  const n = nome.trim();
  if (!n) throw new Error("Nome da conta vazio");
  const ontem = new Date(`${hoje}T12:00:00Z`);
  ontem.setUTCDate(ontem.getUTCDate() - 1);
  const atual = (
    await c.query<CustoFixo & { vigente_desde: string }>(
      `select id, nome, valor_centavos, to_char(vigente_desde, 'YYYY-MM-DD') as vigente_desde from custo_fixo
        where negocio_id = $1 and vigente_ate is null and normalizar(nome) = normalizar($2)`,
      [negocioId, n],
    )
  ).rows[0];
  if (atual) {
    if (atual.valor_centavos === valorCentavos) return;
    // Corrigiu no mesmo dia em que cadastrou: só troca o valor.
    if (atual.vigente_desde === hoje) {
      if (valorCentavos === 0) await c.query("delete from custo_fixo where id = $1", [atual.id]);
      else await c.query("update custo_fixo set valor_centavos = $2 where id = $1", [atual.id, valorCentavos]);
      return;
    }
    await c.query("update custo_fixo set vigente_ate = $2 where id = $1", [atual.id, ontem.toISOString().slice(0, 10)]);
  }
  if (valorCentavos > 0)
    await c.query("insert into custo_fixo (negocio_id, nome, valor_centavos, vigente_desde) values ($1, $2, $3, $4)", [negocioId, n, valorCentavos, hoje]);
}

/* ------------------------------ Resolução ------------------------------ */

export type Resolucao<T> =
  | { tipo: "unico"; item: T; como: "id" | "nome" | "apelido" | "primeiro_nome" | "trecho" }
  | { tipo: "ambiguo"; opcoes: T[] }
  | { tipo: "nenhum"; parecidos: T[] };

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Acha o cliente pelo que a pessoa escreveu. Só resolve sozinho quando não há dúvida:
 * id, nome igual, apelido igual, ou primeiro nome que só um cliente tem ("Ana" e só existe "Ana Paula").
 * Parecido não basta para gravar: volta as opções para perguntar.
 */
export async function resolverCliente(c: Conexao, negocioId: string, texto: string): Promise<Resolucao<Cliente>> {
  const t = texto.trim();
  const cols = "id, negocio_id, nome, apelidos, telefone, limite_centavos";
  if (uuidRe.test(t)) {
    const r = (await c.query<Cliente>(`select ${cols} from cliente where negocio_id = $1 and id = $2 and not arquivado`, [negocioId, t])).rows[0];
    return r ? { tipo: "unico", item: r, como: "id" } : { tipo: "nenhum", parecidos: [] };
  }
  const todos = (await c.query<Cliente>(`select ${cols} from cliente where negocio_id = $1 and not arquivado order by nome`, [negocioId])).rows;
  const alvo = normalizar(t);
  const porNome = todos.filter((x) => normalizar(x.nome) === alvo);
  if (porNome.length === 1) return { tipo: "unico", item: porNome[0]!, como: "nome" };
  if (porNome.length > 1) return { tipo: "ambiguo", opcoes: porNome };
  const porApelido = todos.filter((x) => x.apelidos.some((a) => normalizar(a) === alvo));
  if (porApelido.length === 1) return { tipo: "unico", item: porApelido[0]!, como: "apelido" };
  if (porApelido.length > 1) return { tipo: "ambiguo", opcoes: porApelido };
  const porPrimeiro = todos.filter((x) => normalizar(x.nome).split(" ")[0] === alvo);
  if (porPrimeiro.length === 1) return { tipo: "unico", item: porPrimeiro[0]!, como: "primeiro_nome" };
  if (porPrimeiro.length > 1) return { tipo: "ambiguo", opcoes: porPrimeiro };
  const contem = todos.filter((x) => normalizar(x.nome).includes(alvo) || alvo.includes(normalizar(x.nome)));
  if (contem.length > 0) return { tipo: "ambiguo", opcoes: contem.slice(0, 5) };
  const parecidos = (
    await c.query<Cliente>(
      `select ${cols} from cliente where negocio_id = $1 and not arquivado and similarity(normalizar(nome), normalizar($2)) > 0.3
        order by similarity(normalizar(nome), normalizar($2)) desc limit 5`,
      [negocioId, t],
    )
  ).rows;
  return { tipo: "nenhum", parecidos };
}

/** Acha o produto: nome igual, apelido, ou trecho que só um produto tem ("morango" → "Dudu de morango"). */
export async function resolverProduto(c: Conexao, negocioId: string, texto: string): Promise<Resolucao<Produto>> {
  const todos = await listarProdutos(c, negocioId);
  const alvo = normalizar(texto);
  if (!alvo) return { tipo: "nenhum", parecidos: [] };
  const exato = todos.filter((p) => normalizar(p.nome) === alvo);
  if (exato.length === 1) return { tipo: "unico", item: exato[0]!, como: "nome" };
  const ap = todos.filter((p) => p.apelidos.some((a) => normalizar(a) === alvo));
  if (ap.length === 1) return { tipo: "unico", item: ap[0]!, como: "apelido" };
  const palavras = alvo.split(" ").filter((w) => w.length > 2);
  const trecho = todos.filter((p) => {
    const n = normalizar(p.nome);
    return n.includes(alvo) || (palavras.length > 0 && palavras.every((w) => n.includes(w)));
  });
  if (trecho.length === 1) return { tipo: "unico", item: trecho[0]!, como: "trecho" };
  if (trecho.length > 1) return { tipo: "ambiguo", opcoes: trecho };
  return { tipo: "nenhum", parecidos: todos.slice(0, 10) };
}
