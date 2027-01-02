import type { Conexao } from "../db/banco.js";
import { criarDono, type NovaPessoa } from "./equipe.js";

/** Suspenso: o admin pausou (os links param). Encerrado: a conta foi fechada. */
export type SituacaoNegocio = "ativo" | "suspenso" | "encerrado";

/** O negócio dono do caderno. Tudo no banco pendura num negócio. */
export interface Negocio {
  id: string;
  wa_id_dono: string;
  nome: string | null;
  pix_chave: string | null;
  pix_nome: string | null;
  pix_cidade: string | null;
  fuso: string;
  meta_lucro_centavos: number | null;
  situacao: SituacaoNegocio;
  /** A dona já pode montar a equipe pelo painel (o admin libera). */
  equipe_liberada: boolean;
  /** Fiado com esta idade (em dias) entra em "Pra cobrar". */
  dias_cobrar: number;
  /** Texto da cobrança editado pela dona; null usa o padrão (modelos-mensagem.ts). */
  modelo_cobranca: string | null;
  /** Texto do comprovante da venda; null usa o padrão. */
  modelo_comprovante: string | null;
}

/** Campos que a dona pode mudar; undefined = não mexe; null = apaga. */
export interface AjusteNegocio {
  nome?: string;
  pixChave?: string | null;
  pixNome?: string | null;
  pixCidade?: string | null;
  metaLucroCentavos?: number | null;
  diasCobrar?: number;
  modeloCobranca?: string | null;
  modeloComprovante?: string | null;
}

/**
 * O Pix só sai na cobrança com chave, nome e cidade (o BR Code exige os três).
 *
 *   temPix(neg) // false enquanto faltar a cidade
 */
export function temPix(neg: Negocio): boolean {
  return Boolean(neg.pix_chave && neg.pix_nome && neg.pix_cidade);
}

/**
 * O que ainda falta para a cobrança sair com Pix, no jeito de falar da dona.
 *
 *   faltasDoPix(neg) // ["cidade do Pix"]
 */
export function faltasDoPix(neg: Negocio): string[] {
  const faltas: [string | null, string][] = [
    [neg.pix_chave, "chave Pix"],
    [neg.pix_nome, "nome do recebedor do Pix"],
    [neg.pix_cidade, "cidade do Pix"],
  ];
  return faltas.filter(([valor]) => !valor).map(([, nome]) => nome);
}

/**
 * Cria um negócio pelo nome (entrada pelo chat de IA, sem número de WhatsApp), já com a dona,
 * para os links terem a quem pertencer. Chame dentro de uma transação.
 *
 *   const neg = await criarNegocio(t, "Dudus da Vila", { nome: "Lúcia", telefone: "5581999991234" });
 */
export async function criarNegocio(c: Conexao, nome: string, dona: NovaPessoa = {}): Promise<Negocio> {
  const neg = (await c.query<Negocio>("insert into negocio (nome) values ($1) returning *", [nome.trim()])).rows[0]!;
  await criarDono(c, neg.id, dona);
  return neg;
}

/**
 * Encontra o negócio pelo número de quem conversa com o robô, criando se for a primeira vez.
 *
 *   const { negocio, novo } = await garantirNegocio(banco, "5581999990000");
 */
export async function garantirNegocio(c: Conexao, waId: string): Promise<{ negocio: Negocio; novo: boolean }> {
  const ins = await c.query<Negocio>("insert into negocio (wa_id_dono) values ($1) on conflict (wa_id_dono) do nothing returning *", [
    waId,
  ]);
  if (ins.rows[0]) {
    await criarDono(c, ins.rows[0].id);
    return { negocio: ins.rows[0], novo: true };
  }
  const r = await c.query<Negocio>("select * from negocio where wa_id_dono = $1", [waId]);
  return { negocio: r.rows[0]!, novo: false };
}

/** Coluna de cada campo ajustável. Só estes nomes entram no SQL. */
const COLUNA_DO_AJUSTE: Readonly<Record<keyof AjusteNegocio, string>> = {
  nome: "nome",
  pixChave: "pix_chave",
  pixNome: "pix_nome",
  pixCidade: "pix_cidade",
  metaLucroCentavos: "meta_lucro_centavos",
  diasCobrar: "dias_cobrar",
  modeloCobranca: "modelo_cobranca",
  modeloComprovante: "modelo_comprovante",
};

/**
 * Altera só os campos informados e devolve o negócio atualizado.
 *
 *   await ajustarNegocio(banco, neg.id, { pixCidade: "Recife", metaLucroCentavos: null });
 */
export async function ajustarNegocio(c: Conexao, negocioId: string, a: AjusteNegocio): Promise<Negocio> {
  const campos = (Object.keys(COLUNA_DO_AJUSTE) as (keyof AjusteNegocio)[]).filter((k) => a[k] !== undefined);
  // "id = id" deixa o comando válido quando não há nada a mudar.
  const trocas = ["id = id", ...campos.map((k, i) => `${COLUNA_DO_AJUSTE[k]} = $${i + 2}`)].join(", ");
  const r = await c.query<Negocio>(`update negocio set ${trocas} where id = $1 returning *`, [negocioId, ...campos.map((k) => a[k])]);
  return r.rows[0]!;
}
