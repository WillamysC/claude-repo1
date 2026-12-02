import type { Conexao } from "../db/banco.js";
import type { SituacaoNegocio } from "./negocio.js";

/**
 * Números do console do admin. Só contagens: nada de nome de cliente nem valor em reais,
 * porque a vendedora é a controladora dos dados e o Caderninho é o operador (docs/ARQUITETURA.md, seção 0.1).
 * As consultas vieram do guia do piloto (docs/PILOTO.md, seção 5), que agora não precisa mais do SQL Editor.
 */
export interface NegocioNoAdmin {
  id: string;
  nome: string | null;
  situacao: SituacaoNegocio;
  equipe_liberada: boolean;
  criado_em: Date;
  membros: number;
  clientes: number;
  ultimo_uso: Date | null;
  dias_com_uso_7d: number;
  vendas_7d: number;
  recusas_7d: number;
  erros_7d: number;
}

export interface SemanaDoNegocio {
  semana: string; // AAAA-MM-DD da segunda-feira, no fuso do negócio
  vendas: number;
  vendas_pelo_chat: number;
  vendas_pelo_painel: number;
  pagamentos: number;
  correcoes: number;
  dias_com_uso: number;
}

export interface AcaoNaSemana {
  semana: string;
  canal: string;
  acao: string;
  vezes: number;
  recusadas: number;
  erros: number;
}

/**
 * Todos os negócios, com uso dos últimos 7 dias; os ativos há menos tempo primeiro.
 *
 *   const negocios = await listarNegociosAdmin(banco);
 */
export async function listarNegociosAdmin(c: Conexao): Promise<NegocioNoAdmin[]> {
  const r = await c.query<NegocioNoAdmin>(
    `select n.id, n.nome, n.situacao, n.equipe_liberada, n.criado_em,
            (select count(*) from membro m where m.negocio_id = n.id and m.removido_em is null)::int as membros,
            (select count(*) from cliente c where c.negocio_id = n.id)::int as clientes,
            u.ultimo_uso, coalesce(u.dias, 0)::int as dias_com_uso_7d, coalesce(u.recusas, 0)::int as recusas_7d,
            coalesce(u.erros, 0)::int as erros_7d,
            (select count(*) from lancamento l where l.negocio_id = n.id and l.tipo = 'compra'
                and l.criado_em > now() - interval '7 days')::int as vendas_7d
       from negocio n
       left join lateral (
         select max(x.criado_em) as ultimo_uso,
                count(distinct (x.criado_em at time zone n.fuso)::date) filter (where x.criado_em > now() - interval '7 days') as dias,
                count(*) filter (where x.resultado = 'recusado' and x.criado_em > now() - interval '7 days') as recusas,
                count(*) filter (where x.resultado = 'erro' and x.criado_em > now() - interval '7 days') as erros
           from uso x where x.negocio_id = n.id
       ) u on true
      order by u.ultimo_uso desc nulls last, n.criado_em desc`,
  );
  return r.rows;
}

/**
 * Resumo por semana (consulta 1 do guia do piloto), das últimas `semanas` semanas.
 *
 *   const s = await semanasDoNegocio(banco, neg.id, 8);
 */
export async function semanasDoNegocio(c: Conexao, negocioId: string, semanas = 8): Promise<SemanaDoNegocio[]> {
  const r = await c.query<SemanaDoNegocio>(
    `with n as (select id, fuso from negocio where id = $1),
     l as (select date_trunc('week', l.criado_em at time zone n.fuso)::date as semana, l.tipo, l.origem
             from lancamento l join n on n.id = l.negocio_id where l.criado_em > now() - make_interval(weeks => $2)),
     u as (select date_trunc('week', u.criado_em at time zone n.fuso)::date as semana, (u.criado_em at time zone n.fuso)::date as dia
             from uso u join n on n.id = u.negocio_id where u.criado_em > now() - make_interval(weeks => $2))
     select to_char(s.semana, 'YYYY-MM-DD') as semana,
            count(l.tipo) filter (where l.tipo = 'compra')::int as vendas,
            count(l.tipo) filter (where l.tipo = 'compra' and l.origem = 'mcp')::int as vendas_pelo_chat,
            count(l.tipo) filter (where l.tipo = 'compra' and l.origem = 'painel')::int as vendas_pelo_painel,
            count(l.tipo) filter (where l.tipo = 'pagamento')::int as pagamentos,
            count(l.tipo) filter (where l.tipo = 'estorno')::int as correcoes,
            (select count(distinct dia) from u where u.semana = s.semana)::int as dias_com_uso
       from (select semana from l union select semana from u) s
       left join l on l.semana = s.semana
      group by s.semana order by s.semana desc`,
    [negocioId, semanas],
  );
  return r.rows;
}

/**
 * O que mais se usa e quanto foi recusado, por semana (consulta 2 do guia do piloto).
 *
 *   const a = await acoesDoNegocio(banco, neg.id, 8);
 */
export async function acoesDoNegocio(c: Conexao, negocioId: string, semanas = 8): Promise<AcaoNaSemana[]> {
  const r = await c.query<AcaoNaSemana>(
    `select to_char(date_trunc('week', u.criado_em at time zone n.fuso), 'YYYY-MM-DD') as semana, u.canal, u.acao,
            count(*)::int as vezes,
            count(*) filter (where u.resultado = 'recusado')::int as recusadas,
            count(*) filter (where u.resultado = 'erro')::int as erros
       from uso u join negocio n on n.id = u.negocio_id
      where u.negocio_id = $1 and u.criado_em > now() - make_interval(weeks => $2)
      group by 1, 2, 3 order by 1 desc, 4 desc`,
    [negocioId, semanas],
  );
  return r.rows;
}
