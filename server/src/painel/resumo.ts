/** JSON das telas de leitura do painel. Valores sempre em centavos; a página formata. */
import type { Conexao } from "../db/banco.js";
import { listarProdutos, type Produto } from "../dominio/catalogo.js";
import { clientePorId, type Cliente } from "../dominio/clientes.js";
import { diasEntre, hojeEm } from "../dominio/datas.js";
import type { Centavos } from "../dominio/dinheiro.js";
import {
  devedores,
  emAberto,
  lancamentosValidos,
  NAO_ESTORNADO,
  saldo,
  type Aberto,
  type ItemCompra,
  type Lancamento,
} from "../dominio/livro.js";
import type { ResultadoPeriodo } from "../dominio/lucro.js";
import { versaoDaLogomarca } from "../dominio/logomarca.js";
import { temPix, type Negocio } from "../dominio/negocio.js";
import type { Ramo } from "../dominio/ramo.js";
import { nomesDaEquipe } from "../dominio/equipe.js";
import { calcularMes, montarCobranca, type Cobranca, type Mes } from "../dominio/relatorios.js";

const HISTORICO_MAXIMO = 100;

interface ClienteDaLista {
  id: string;
  nome: string;
  telefone: string | null;
  endereco: string | null;
  saldo: number;
  ultima_compra: string | null;
}

export interface DevedoraPainel {
  id: string;
  nome: string;
  telefone: string | null;
  saldo: Centavos;
  desde: string | null;
  dias: number;
  limite: Centavos | null;
  cobranca: { texto: string; link: string } | null;
}

type CobrancaPainel = { texto: string; link: string } | null;

export type MesPainel = Pick<Mes, "mes" | "dia" | "diasRestantes" | "vendas" | "recebido" | "noFiado" | "metaFaturamento"> &
  Omit<ResultadoPeriodo, "precoMedio"> & { nome: string; contasFixas: { nome: string; valor: Centavos }[] };

export interface ProdutoPainel {
  id: string;
  nome: string;
  preco: Centavos;
  custo: Centavos | null;
}

export interface ResumoPainel {
  /** `logomarca` é a versão da imagem (GET .../logomarca?v=), ou null sem imagem. */
  negocio: { nome: string | null; ramo: Ramo; temPix: boolean; metaLucro: Centavos | null; diasCobrar: number; logomarca: string | null };
  hoje: string;
  mes: MesPainel;
  fiado: { total: Centavos; devedores: DevedoraPainel[] };
  clientes: { id: string; nome: string; telefone: string | null; endereco: string | null; saldo: Centavos; ultimaCompra: string | null }[];
  produtos: ProdutoPainel[];
}

export type FichaPainel = Pick<Cliente, "id" | "nome" | "telefone" | "apelidos"> & {
  limite: Centavos | null;
  endereco: string | null;
  observacao: string | null;
};

export interface AbertoPainel {
  data: string;
  itens: ItemCompra[];
  resta: Centavos;
}

export interface HistoricoPainel {
  data: string;
  tipo: Lancamento["tipo"];
  total: Centavos | null;
  fiado: Centavos | null;
  valor: Centavos;
  forma: Lancamento["forma"];
  itens: ItemCompra[];
  /** Quem anotou, pelo nome (fase 6c); null nos lançamentos antigos. */
  autor: string | null;
}

export interface ExtratoPainel {
  cliente: FichaPainel;
  saldo: Centavos;
  abertos: AbertoPainel[];
  historico: HistoricoPainel[];
  cobranca: CobrancaPainel;
}

const cobrancaResumida = (cob: Cobranca | null): CobrancaPainel => (cob ? { texto: cob.texto, link: cob.link } : null);

/**
 * Números do mês no formato do painel (achatado: o que a tela usa).
 *
 *   mesDoPainel(await calcularMes(banco, neg))
 */
export function mesDoPainel(m: Mes): MesPainel {
  // precoMedio é conta interna; a tela não usa.
  const { precoMedio: _, ...resultado } = m.resultado;
  return {
    ...resultado,
    mes: m.mes,
    nome: m.nomeMes,
    dia: m.dia,
    diasRestantes: m.diasRestantes,
    vendas: m.vendas,
    recebido: m.recebido,
    noFiado: m.noFiado,
    metaFaturamento: m.metaFaturamento,
    contasFixas: m.fixos.map((f) => ({ nome: f.nome, valor: f.valor_centavos })),
  };
}

/**
 * Ordem da tela do fiado: quem deve há mais tempo primeiro; empate, quem deve mais.
 *
 *   devedoras.sort(ordemDoFiado)
 */
export function ordemDoFiado(a: DevedoraPainel, b: DevedoraPainel): number {
  return b.dias - a.dias || b.saldo - a.saldo;
}

async function devedorasDoPainel(c: Conexao, neg: Negocio, hoje: string): Promise<DevedoraPainel[]> {
  const fiado = await Promise.all(
    (await devedores(c, neg.id)).map(async ({ cliente, saldo: s }) => {
      const cob = await montarCobranca(c, neg, cliente);
      const desde = cob?.abertos[0]?.lancamento.ocorreu_em ?? null;
      const dias = desde ? diasEntre(desde, hoje) : 0;
      return {
        id: cliente.id,
        nome: cliente.nome,
        telefone: cliente.telefone,
        saldo: s,
        desde,
        dias,
        limite: cliente.limite_centavos,
        cobranca: cobrancaResumida(cob),
      };
    }),
  );
  return fiado.sort(ordemDoFiado);
}

async function clientesDaLista(c: Conexao, negocioId: string): Promise<ClienteDaLista[]> {
  const r = await c.query<ClienteDaLista>(
    `select c.id, c.nome, c.telefone, c.endereco, s.saldo_centavos as saldo,
            (select to_char(max(l.ocorreu_em), 'YYYY-MM-DD') from lancamento l
              where l.cliente_id = c.id and l.tipo = 'compra' and ${NAO_ESTORNADO}) as ultima_compra
       from cliente c join saldo_cliente s on s.cliente_id = c.id
      where c.negocio_id = $1 and not c.arquivado
      order by c.nome`,
    [negocioId],
  );
  return r.rows;
}

const produtoDoPainel = (p: Produto): ProdutoPainel => ({ id: p.id, nome: p.nome, preco: p.preco_centavos, custo: p.custo_centavos });

/**
 * Resumo da tela inicial: mês, fiado, clientes e produtos.
 *
 *   c.json(await montarResumoPainel(banco, neg))
 */
export async function montarResumoPainel(c: Conexao, neg: Negocio): Promise<ResumoPainel> {
  const hoje = hojeEm(neg.fuso);
  const [mes, fiado, clientes, produtos, logomarca] = await Promise.all([
    calcularMes(c, neg),
    devedorasDoPainel(c, neg, hoje),
    clientesDaLista(c, neg.id),
    listarProdutos(c, neg.id),
    versaoDaLogomarca(c, neg.id),
  ]);
  return {
    negocio: {
      nome: neg.nome,
      ramo: neg.ramo,
      temPix: temPix(neg),
      metaLucro: neg.meta_lucro_centavos,
      diasCobrar: neg.dias_cobrar,
      logomarca,
    },
    hoje,
    // O mês atual sempre já começou, então calcularMes não volta null aqui.
    mes: mesDoPainel(mes!),
    fiado: { total: fiado.reduce((t, d) => t + d.saldo, 0), devedores: fiado },
    clientes: clientes.map((x) => ({
      id: x.id,
      nome: x.nome,
      telefone: x.telefone,
      endereco: x.endereco ?? null,
      saldo: x.saldo,
      ultimaCompra: x.ultima_compra,
    })),
    produtos: produtos.map(produtoDoPainel),
  };
}

const fichaDoPainel = (cli: Cliente): FichaPainel => ({
  id: cli.id,
  nome: cli.nome,
  telefone: cli.telefone,
  apelidos: cli.apelidos,
  limite: cli.limite_centavos,
  endereco: cli.endereco ?? null,
  observacao: cli.observacao ?? null,
});

const abertoDoPainel = (a: Aberto): AbertoPainel => ({
  data: a.lancamento.ocorreu_em,
  itens: a.lancamento.itens ?? [],
  resta: a.restaCentavos,
});

/**
 * Uma linha do histórico do painel. `fiado` só existe em compra; `valor` é sempre positivo.
 *
 *   historicoDoPainel(pagamento) // { tipo: "pagamento", valor: 500, fiado: null, autor: null, ... }
 *   historicoDoPainel(venda, nomes) // { ..., autor: "Bia" }
 */
export function historicoDoPainel(l: Lancamento, nomes: ReadonlyMap<string, string> = new Map()): HistoricoPainel {
  return {
    data: l.ocorreu_em,
    tipo: l.tipo,
    total: l.total_centavos,
    fiado: l.tipo === "compra" ? l.valor_centavos : null,
    valor: Math.abs(l.valor_centavos),
    forma: l.forma,
    itens: l.itens ?? [],
    autor: l.autor_id ? (nomes.get(l.autor_id) ?? null) : null,
  };
}

/**
 * Extrato de uma cliente do negócio (também das arquivadas). Null se não for do negócio.
 *
 *   const e = await montarExtratoPainel(banco, neg, id); if (!e) return c.json({ erro }, 404);
 */
export async function montarExtratoPainel(c: Conexao, neg: Negocio, clienteId: string): Promise<ExtratoPainel | null> {
  const cli = await clientePorId(c, neg.id, clienteId, true);
  if (!cli) return null;
  const [s, abertos, lancs, cob, nomes] = await Promise.all([
    saldo(c, cli.id),
    emAberto(c, cli.id),
    lancamentosValidos(c, cli.id),
    montarCobranca(c, neg, cli),
    nomesDaEquipe(c, neg.id),
  ]);
  return {
    cliente: fichaDoPainel(cli),
    saldo: s,
    abertos: abertos.map(abertoDoPainel),
    historico: lancs
      .slice()
      .reverse()
      .slice(0, HISTORICO_MAXIMO)
      .map((l) => historicoDoPainel(l, nomes)),
    cobranca: cobrancaResumida(cob),
  };
}
