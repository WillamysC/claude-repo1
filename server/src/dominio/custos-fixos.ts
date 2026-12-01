import type { Conexao } from "../db/banco.js";
import { diaAnterior } from "./datas.js";
import { assertCentavos, type Centavos } from "./dinheiro.js";

export interface CustoFixo {
  id: string;
  nome: string;
  valor_centavos: number;
}

/**
 * Soma das contas fixas do mês.
 *
 *   somaFixos([{ valor_centavos: 9000 }, { valor_centavos: 5000 }]) // 14000
 */
export function somaFixos(fixos: Pick<CustoFixo, "valor_centavos">[]): Centavos {
  return fixos.reduce((t, f) => t + f.valor_centavos, 0);
}

/**
 * Contas fixas valendo na data `em` (padrão: hoje no banco).
 *
 *   await custosFixosVigentes(banco, neg.id, "2026-11-30");
 */
export async function custosFixosVigentes(c: Conexao, negocioId: string, em?: string): Promise<CustoFixo[]> {
  const r = await c.query<CustoFixo>(
    `select id, nome, valor_centavos from custo_fixo
      where negocio_id = $1 and vigente_desde <= coalesce($2::date, current_date)
        and (vigente_ate is null or vigente_ate >= coalesce($2::date, current_date))
      order by nome`,
    [negocioId, em ?? null],
  );
  return r.rows;
}

type CustoFixoAberto = CustoFixo & { vigente_desde: string };

/**
 * Define o valor mensal de uma conta fixa ("luz do freezer", 9000). Valor 0 encerra a conta.
 * Mudar o valor fecha a linha antiga e abre outra, para meses passados continuarem com o valor da época.
 *
 *   await definirCustoFixo(banco, neg.id, "Luz do freezer", 9000, hoje);
 */
export async function definirCustoFixo(c: Conexao, negocioId: string, nome: string, valorCentavos: Centavos, hoje: string): Promise<void> {
  const n = validarCustoFixo(nome, valorCentavos);
  const atual = await custoFixoAberto(c, negocioId, n);
  if (atual?.valor_centavos === valorCentavos) return;
  // Corrigiu no mesmo dia em que cadastrou: só troca o valor.
  if (atual?.vigente_desde === hoje) return corrigirNoMesmoDia(c, atual.id, valorCentavos);
  if (atual) await c.query("update custo_fixo set vigente_ate = $2 where id = $1", [atual.id, diaAnterior(hoje)]);
  if (valorCentavos > 0)
    await c.query("insert into custo_fixo (negocio_id, nome, valor_centavos, vigente_desde) values ($1, $2, $3, $4)", [
      negocioId,
      n,
      valorCentavos,
      hoje,
    ]);
}

function validarCustoFixo(nome: string, valorCentavos: Centavos): string {
  assertCentavos(valorCentavos, "valor");
  if (valorCentavos < 0) throw new Error(`Valor da conta fixa negativo (recebi ${valorCentavos}; esperado centavos ≥ 0)`);
  const n = nome.trim();
  if (!n) throw new Error(`Nome da conta vazio (recebi "${nome}"; esperado ao menos uma letra)`);
  return n;
}

async function custoFixoAberto(c: Conexao, negocioId: string, nome: string): Promise<CustoFixoAberto | undefined> {
  const r = await c.query<CustoFixoAberto>(
    `select id, nome, valor_centavos, to_char(vigente_desde, 'YYYY-MM-DD') as vigente_desde from custo_fixo
      where negocio_id = $1 and vigente_ate is null and normalizar(nome) = normalizar($2)`,
    [negocioId, nome],
  );
  return r.rows[0];
}

async function corrigirNoMesmoDia(c: Conexao, id: string, valorCentavos: Centavos): Promise<void> {
  if (valorCentavos === 0) await c.query("delete from custo_fixo where id = $1", [id]);
  else await c.query("update custo_fixo set valor_centavos = $2 where id = $1", [id, valorCentavos]);
}
