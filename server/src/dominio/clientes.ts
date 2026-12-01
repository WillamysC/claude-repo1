import type { Conexao } from "../db/banco.js";
import { normalizar, resolverPorRegras, type RegraBusca, type Resolucao } from "./resolucao.js";
import { ehUuid } from "./uuid.js";

export interface Cliente {
  id: string;
  negocio_id: string;
  nome: string;
  apelidos: string[];
  telefone: string | null;
  limite_centavos: number | null;
  /** Vêm quando a consulta usa COLUNAS_CLIENTE (algumas listagens não trazem). */
  endereco?: string | null;
  observacao?: string | null;
}

/** Colunas da cliente, na ordem da interface. Use nos selects e returnings para não esquecer campo. */
export const COLUNAS_CLIENTE = colunasCliente();

/**
 * As mesmas colunas com prefixo de tabela, para consultas com join.
 *
 *   colunasCliente("c") // "c.id, c.negocio_id, ..."
 */
export function colunasCliente(prefixo?: string): string {
  const cols = ["id", "negocio_id", "nome", "apelidos", "telefone", "limite_centavos", "endereco", "observacao"];
  return cols.map((c) => (prefixo ? `${prefixo}.${c}` : c)).join(", ");
}

/**
 * Mudanças nos dados da cliente. undefined = não mexe; null (ou texto vazio) = apaga.
 * Apelidos novos são somados aos que já existem.
 */
export interface DadosCliente {
  nome?: string;
  telefone?: string | null;
  apelidosNovos?: string[];
  limiteCentavos?: number | null;
  endereco?: string | null;
  observacao?: string | null;
}

/**
 * "(81) 99999-1234" → "5581999991234". Devolve null se não parecer um telefone com DDD.
 *
 *   normalizarTelefone("81 99999-1234") // "5581999991234"
 */
export function normalizarTelefone(s: string): string | null {
  let d = s.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.length >= 12 && d.length <= 13 ? d : null;
}

/**
 * Cadastra a cliente com os dados que vierem.
 *
 *   const ana = await criarCliente(banco, neg.id, "Ana Paula", { telefone: "5581999991234" });
 */
export async function criarCliente(c: Conexao, negocioId: string, nome: string, extra: Omit<DadosCliente, "nome"> = {}): Promise<Cliente> {
  const n = nome.trim();
  if (!n) throw new Error(`Nome do cliente vazio (recebi "${nome}"; esperado ao menos uma letra)`);
  const r = await c.query<Cliente>(
    `insert into cliente (negocio_id, nome, apelidos, telefone, limite_centavos, endereco, observacao)
     values ($1, $2, $3, $4, $5, nullif(trim($6), ''), nullif(trim($7), '')) returning ${COLUNAS_CLIENTE}`,
    [
      negocioId,
      n,
      extra.apelidosNovos ?? [],
      extra.telefone ?? null,
      extra.limiteCentavos || null,
      extra.endereco ?? null,
      extra.observacao ?? null,
    ],
  );
  return r.rows[0]!;
}

/**
 * Atualiza só o que veio em `d` e devolve a cliente como ficou. Limite 0 tira o limite.
 *
 *   await atualizarCliente(banco, ana.id, { observacao: "paga dia 5", telefone: null });
 */
export async function atualizarCliente(c: Conexao, clienteId: string, d: DadosCliente): Promise<Cliente> {
  const r = await c.query<Cliente>(
    `update cliente set nome = coalesce($2, nome),
            telefone = case when $3::boolean then $4 else telefone end,
            apelidos = case when $5::text[] is null then apelidos else (select array_agg(distinct x) from unnest(apelidos || $5::text[]) x) end,
            limite_centavos = case when $6::boolean then $7 else limite_centavos end,
            endereco = case when $8::boolean then nullif(trim($9), '') else endereco end,
            observacao = case when $10::boolean then nullif(trim($11), '') else observacao end
      where id = $1 returning ${COLUNAS_CLIENTE}`,
    [
      clienteId,
      d.nome ?? null,
      d.telefone !== undefined,
      d.telefone ?? null,
      d.apelidosNovos ?? null,
      d.limiteCentavos !== undefined,
      d.limiteCentavos || null,
      d.endereco !== undefined,
      d.endereco ?? null,
      d.observacao !== undefined,
      d.observacao ?? null,
    ],
  );
  return r.rows[0]!;
}

/**
 * Cliente ativa do negócio, pelo id. Null se o id for de outro negócio, arquivado ou malformado.
 *
 *   const cli = await clientePorId(banco, neg.id, req.clienteId);
 */
export async function clientePorId(c: Conexao, negocioId: string, id: string, incluirArquivadas = false): Promise<Cliente | null> {
  if (!ehUuid(id)) return null;
  const r = await c.query<Cliente>(`select ${COLUNAS_CLIENTE} from cliente where id = $1 and negocio_id = $2 and ($3 or not arquivado)`, [
    id,
    negocioId,
    incluirArquivadas,
  ]);
  return r.rows[0] ?? null;
}

/**
 * Clientes ativas com este nome (sem diferença de acento/maiúscula).
 *
 *   await clientesComNome(banco, neg.id, "ana paula") // [Ana Paula]
 */
export async function clientesComNome(c: Conexao, negocioId: string, nome: string): Promise<Cliente[]> {
  const r = await c.query<Cliente>(
    `select ${COLUNAS_CLIENTE} from cliente where negocio_id = $1 and not arquivado and normalizar(nome) = normalizar($2)`,
    [negocioId, nome],
  );
  return r.rows;
}

/**
 * Já existe outra cliente com este nome? `ignorarId` deixa renomear a própria cliente.
 *
 *   if (await nomeJaExiste(banco, neg.id, "Ana", ana.id)) ...
 */
export async function nomeJaExiste(c: Conexao, negocioId: string, nome: string, ignorarId?: string): Promise<boolean> {
  return (await clientesComNome(c, negocioId, nome)).some((x) => x.id !== ignorarId);
}

const primeiroNome = (nome: string): string => normalizar(nome).split(" ")[0] ?? "";

const REGRAS_CLIENTE: RegraBusca<Cliente>[] = [
  { como: "nome", casa: (x, alvo) => normalizar(x.nome) === alvo, seVarios: "ambiguo" },
  { como: "apelido", casa: (x, alvo) => x.apelidos.some((a) => normalizar(a) === alvo), seVarios: "ambiguo" },
  { como: "primeiro_nome", casa: (x, alvo) => primeiroNome(x.nome) === alvo, seVarios: "ambiguo" },
];

/**
 * Acha o cliente pelo que a pessoa escreveu. Só resolve sozinho quando não há dúvida:
 * id, nome igual, apelido igual, ou primeiro nome que só um cliente tem ("Ana" e só existe "Ana Paula").
 * Parecido não basta para gravar: volta as opções para perguntar.
 *
 *   const r = await resolverCliente(banco, neg.id, "Aninha");
 */
export async function resolverCliente(c: Conexao, negocioId: string, texto: string): Promise<Resolucao<Cliente>> {
  const t = texto.trim();
  if (ehUuid(t)) return resolverPorId(c, negocioId, t);
  const todos = (
    await c.query<Cliente>(`select ${COLUNAS_CLIENTE} from cliente where negocio_id = $1 and not arquivado order by nome`, [negocioId])
  ).rows;
  const alvo = normalizar(t);
  const decidido = resolverPorRegras(todos, alvo, REGRAS_CLIENTE);
  if (decidido) return decidido;
  const contem = todos.filter((x) => normalizar(x.nome).includes(alvo) || alvo.includes(normalizar(x.nome)));
  if (contem.length > 0) return { tipo: "ambiguo", opcoes: contem.slice(0, 5) };
  return { tipo: "nenhum", parecidos: await clientesParecidos(c, negocioId, t) };
}

async function resolverPorId(c: Conexao, negocioId: string, id: string): Promise<Resolucao<Cliente>> {
  const cli = await clientePorId(c, negocioId, id);
  return cli ? { tipo: "unico", item: cli, como: "id" } : { tipo: "nenhum", parecidos: [] };
}

async function clientesParecidos(c: Conexao, negocioId: string, texto: string): Promise<Cliente[]> {
  const r = await c.query<Cliente>(
    `select ${COLUNAS_CLIENTE} from cliente where negocio_id = $1 and not arquivado and similarity(normalizar(nome), normalizar($2)) > 0.3
      order by similarity(normalizar(nome), normalizar($2)) desc limit 5`,
    [negocioId, texto],
  );
  return r.rows;
}

export type ClienteComSaldo = Cliente & { saldo: number };

/**
 * Clientes ativas com saldo, filtradas por trecho do nome/apelido ou nome parecido (sem texto: todas).
 *
 *   await buscarClientesComSaldo(banco, neg.id, "ana") // até 50, por nome
 */
export async function buscarClientesComSaldo(c: Conexao, negocioId: string, texto?: string): Promise<ClienteComSaldo[]> {
  const r = await c.query<ClienteComSaldo>(
    `select ${colunasCliente("c")}, s.saldo_centavos as saldo
       from cliente c join saldo_cliente s on s.cliente_id = c.id
      where c.negocio_id = $1 and not c.arquivado
        and ($2::text is null or normalizar(c.nome) like '%' || normalizar($2) || '%'
             or exists (select 1 from unnest(c.apelidos) a where normalizar(a) like '%' || normalizar($2) || '%')
             or similarity(normalizar(c.nome), normalizar($2)) > 0.3)
      order by c.nome limit 50`,
    [negocioId, texto?.trim() || null],
  );
  return r.rows;
}
