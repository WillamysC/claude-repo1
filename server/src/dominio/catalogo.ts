import type { Conexao } from "../db/banco.js";
import { assertCentavos, type Centavos } from "./dinheiro.js";
import { normalizar, resolverPorRegras, type RegraBusca, type Resolucao } from "./resolucao.js";

export interface Produto {
  id: string;
  nome: string;
  apelidos: string[];
  preco_centavos: number;
  custo_centavos: number | null;
}

/** undefined = não mexe. `custoCentavos: null` apaga o custo. Apelidos novos somam aos que já existem. */
export interface DadosProduto {
  nome: string;
  precoCentavos?: Centavos;
  custoCentavos?: Centavos | null;
  apelidos?: string[];
}

const COLUNAS_PRODUTO = "id, nome, apelidos, preco_centavos, custo_centavos";

/**
 * Margem de contribuição do produto em % inteiro, ou null sem custo informado.
 *
 *   margemPct({ preco_centavos: 250, custo_centavos: 85, ... }) // 66
 */
export function margemPct(p: Pick<Produto, "preco_centavos" | "custo_centavos">): number | null {
  if (p.custo_centavos == null) return null;
  if (p.preco_centavos <= 0) return 0;
  return Math.round(((p.preco_centavos - p.custo_centavos) / p.preco_centavos) * 100);
}

/**
 * Produtos ativos, por nome.
 *
 *   const ps = await listarProdutos(banco, neg.id);
 */
export async function listarProdutos(c: Conexao, negocioId: string): Promise<Produto[]> {
  return (await c.query<Produto>(`select ${COLUNAS_PRODUTO} from produto where negocio_id = $1 and ativo order by nome`, [negocioId])).rows;
}

/**
 * Cria o produto ou atualiza o que já existe com o mesmo nome (sem diferença de acento/maiúscula).
 *
 *   await salvarProduto(banco, neg.id, { nome: "Dudu de morango", precoCentavos: 250, custoCentavos: 85 });
 */
export async function salvarProduto(c: Conexao, negocioId: string, p: DadosProduto): Promise<{ produto: Produto; criado: boolean }> {
  const nome = validarProduto(p);
  const atual = await produtoComNome(c, negocioId, nome);
  if (atual) return { produto: await atualizarProduto(c, atual.id, p), criado: false };
  if (p.precoCentavos === undefined)
    throw new Error(`Produto "${nome}" não existe; informe o preço para cadastrar (precoCentavos inteiro ≥ 0)`);
  const r = await c.query<Produto>(
    `insert into produto (negocio_id, nome, preco_centavos, custo_centavos, apelidos) values ($1, $2, $3, $4, $5) returning ${COLUNAS_PRODUTO}`,
    [negocioId, nome, p.precoCentavos, p.custoCentavos ?? null, p.apelidos ?? []],
  );
  return { produto: r.rows[0]!, criado: true };
}

/** Devolve o nome limpo; lança se nome, preço ou custo estiverem fora do formato. */
function validarProduto(p: DadosProduto): string {
  const nome = p.nome.trim();
  if (!nome) throw new Error(`Nome do produto vazio (recebi "${p.nome}"; esperado ao menos uma letra)`);
  if (p.precoCentavos !== undefined) assertCentavos(p.precoCentavos, "preço");
  if (p.custoCentavos != null) assertCentavos(p.custoCentavos, "custo");
  return nome;
}

async function produtoComNome(c: Conexao, negocioId: string, nome: string): Promise<Produto | undefined> {
  const r = await c.query<Produto>(
    `select ${COLUNAS_PRODUTO} from produto where negocio_id = $1 and ativo and normalizar(nome) = normalizar($2)`,
    [negocioId, nome],
  );
  return r.rows[0];
}

/** O produto editado, ou por que não deu. */
export type EdicaoProduto = { tipo: "ok"; produto: Produto } | { tipo: "nao_encontrado" } | { tipo: "nome_repetido" };

/**
 * Edita o produto pelo id, inclusive o nome (o painel renomeia; o chat só atualiza pelo nome em salvarProduto).
 *
 *   const r = await editarProduto(banco, neg.id, dudu.id, { nome: "Dudu de uva", precoCentavos: 300 }); // r.tipo === "ok"
 */
export async function editarProduto(c: Conexao, negocioId: string, produtoId: string, p: DadosProduto): Promise<EdicaoProduto> {
  const nome = validarProduto(p);
  const r = await c.query<Produto>(`select ${COLUNAS_PRODUTO} from produto where negocio_id = $1 and id = $2 and ativo`, [
    negocioId,
    produtoId,
  ]);
  if (!r.rows[0]) return { tipo: "nao_encontrado" };
  const outro = await produtoComNome(c, negocioId, nome);
  if (outro && outro.id !== produtoId) return { tipo: "nome_repetido" };
  return { tipo: "ok", produto: await atualizarProduto(c, produtoId, p, nome) };
}

/** `novoNome` só vem da edição por id; salvarProduto mantém a grafia já cadastrada. */
async function atualizarProduto(c: Conexao, produtoId: string, p: DadosProduto, novoNome?: string): Promise<Produto> {
  const r = await c.query<Produto>(
    `update produto set preco_centavos = coalesce($2, preco_centavos), nome = coalesce($6, nome),
            custo_centavos = case when $3::boolean then $4 else custo_centavos end,
            apelidos = case when $5::text[] is null then apelidos else (select array_agg(distinct a) from unnest(apelidos || $5::text[]) a) end
      where id = $1 returning ${COLUNAS_PRODUTO}`,
    [produtoId, p.precoCentavos ?? null, p.custoCentavos !== undefined, p.custoCentavos ?? null, p.apelidos ?? null, novoNome ?? null],
  );
  return r.rows[0]!;
}

/**
 * Tira o produto do catálogo (as vendas antigas guardam nome e preço da época).
 *
 *   await removerProduto(banco, neg.id, produto.id) // true se removeu
 */
export async function removerProduto(c: Conexao, negocioId: string, produtoId: string): Promise<boolean> {
  const r = await c.query("update produto set ativo = false where negocio_id = $1 and id = $2 and ativo", [negocioId, produtoId]);
  return (r.rowCount ?? 0) > 0;
}

/** Palavras com mais de 2 letras do que foi escrito ("de", "da" não contam). */
const palavrasDe = (alvo: string): string[] => alvo.split(" ").filter((w) => w.length > 2);

function contemTrecho(p: Produto, alvo: string): boolean {
  const n = normalizar(p.nome);
  const palavras = palavrasDe(alvo);
  return n.includes(alvo) || (palavras.length > 0 && palavras.every((w) => n.includes(w)));
}

// Nome igual ou apelido repetido em dois produtos não decide: cai para o trecho.
const REGRAS_PRODUTO: RegraBusca<Produto>[] = [
  { como: "nome", casa: (p, alvo) => normalizar(p.nome) === alvo, seVarios: "continuar" },
  { como: "apelido", casa: (p, alvo) => p.apelidos.some((a) => normalizar(a) === alvo), seVarios: "continuar" },
  { como: "trecho", casa: contemTrecho, seVarios: "ambiguo" },
];

/**
 * Acha o produto: nome igual, apelido, ou trecho que só um produto tem ("morango" → "Dudu de morango").
 *
 *   const r = await resolverProduto(banco, neg.id, "morango");
 */
export async function resolverProduto(c: Conexao, negocioId: string, texto: string): Promise<Resolucao<Produto>> {
  const todos = await listarProdutos(c, negocioId);
  const alvo = normalizar(texto);
  if (!alvo) return { tipo: "nenhum", parecidos: [] };
  return resolverPorRegras(todos, alvo, REGRAS_PRODUTO) ?? { tipo: "nenhum", parecidos: todos.slice(0, 10) };
}
