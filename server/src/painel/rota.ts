import { readdirSync, readFileSync } from "node:fs";
import type { Context, Hono } from "hono";
import { negocioPorToken } from "../acesso.js";
import type { Banco } from "../db/banco.js";
import { hojeEm, listarProdutos } from "../dominio/catalogo.js";
import { devedores, emAberto, lancamentosValidos, saldo, type Cliente, type Negocio } from "../dominio/livro.js";
import { calcularMes, montarCobranca } from "../dominio/relatorios.js";

/**
 * Painel visual, só de leitura:
 *   GET /painel/<token>                    a página (HTML; CSS e JS em /painel-web/, sem build)
 *   GET /api/painel/<token>                resumo: mês, fiado, clientes, produtos
 *   GET /api/painel/<token>/clientes/<id>  extrato de um cliente
 * O token é de escopo "painel" (o link do conector não abre o painel, e vice-versa).
 * Valores sempre em centavos; a página formata.
 */
const PASTA = new URL("../../painel-web/", import.meta.url);
const HTML = readFileSync(new URL("index.html", PASTA), "utf8");
/** CSS e JS do painel (sem dados, iguais para todos), lidos uma vez na subida. */
const ESTATICOS = new Map(
  readdirSync(PASTA)
    .filter((f) => /^[a-z-]+\.(css|js)$/.test(f))
    .map((f) => [f, { corpo: readFileSync(new URL(f, PASTA), "utf8"), tipo: f.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8" }]),
);

const CABECALHOS_SEGUROS: Record<string, string> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer", // o token está no caminho: não vazar para sites abertos a partir do painel
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const PAGINA_INVALIDA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caderninho</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:#F3F5F4;color:#15202A}@media(prefers-color-scheme:dark){body{background:#0F1519;color:#E7EDF0}}main{max-width:420px;margin:0 auto}</style></head>
<body><main><h1>Link vencido ou inválido</h1><p>Peça um link novo no chat: <b>"me manda o painel do Caderninho"</b>.</p></main></body></html>`;

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dias = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000);

export function montarPainel(app: Hono, banco: Banco, log?: (m: string, e?: unknown) => void): void {
  const comNegocio = (fn: (c: Context, neg: Negocio) => Promise<Response>) => async (c: Context) => {
    for (const [k, v] of Object.entries(CABECALHOS_SEGUROS)) c.header(k, v);
    try {
      const neg = await negocioPorToken(banco, c.req.param("token") ?? "", "painel");
      if (!neg) return c.json({ erro: "Link vencido ou inválido. Peça um novo no chat." }, 401);
      return await fn(c, neg);
    } catch (e) {
      log?.("erro no painel", e);
      return c.json({ erro: "Erro no servidor. Tente de novo em instantes." }, 500);
    }
  };

  app.get("/painel-web/:arquivo", (c) => {
    const f = ESTATICOS.get(c.req.param("arquivo"));
    if (!f) return c.text("não encontrado", 404);
    return c.body(f.corpo, 200, { "Content-Type": f.tipo, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" });
  });

  app.get("/painel/:token", async (c) => {
    for (const [k, v] of Object.entries(CABECALHOS_SEGUROS)) c.header(k, v);
    c.header("Content-Security-Policy", CSP);
    const neg = await negocioPorToken(banco, c.req.param("token"), "painel").catch(() => null);
    return neg ? c.html(HTML) : c.html(PAGINA_INVALIDA, 401);
  });

  app.get(
    "/api/painel/:token",
    comNegocio(async (c, neg) => {
      const hoje = hojeEm(neg.fuso);
      const [mes, devs, clientes, produtos] = await Promise.all([
        calcularMes(banco, neg),
        devedores(banco, neg.id),
        banco.query<Cliente & { saldo: number; ultima_compra: string | null }>(
          `select c.id, c.nome, c.telefone, s.saldo_centavos as saldo,
                  (select to_char(max(l.ocorreu_em), 'YYYY-MM-DD') from lancamento l
                    where l.cliente_id = c.id and l.tipo = 'compra'
                      and not exists (select 1 from lancamento e where e.estorna_id = l.id)) as ultima_compra
             from cliente c join saldo_cliente s on s.cliente_id = c.id
            where c.negocio_id = $1 and not c.arquivado
            order by c.nome`,
          [neg.id],
        ),
        listarProdutos(banco, neg.id),
      ]);
      const fiado = await Promise.all(
        devs.map(async ({ cliente, saldo: s }) => {
          const cob = await montarCobranca(banco, neg, cliente);
          const desde = cob?.abertos[0]?.lancamento.ocorreu_em ?? null;
          return {
            id: cliente.id, nome: cliente.nome, telefone: cliente.telefone, saldo: s, desde,
            dias: desde ? dias(desde, hoje) : 0, limite: cliente.limite_centavos, cobranca: cob ? { texto: cob.texto, link: cob.link } : null,
          };
        }),
      );
      fiado.sort((a, b) => b.dias - a.dias || b.saldo - a.saldo);
      const r = mes!.resultado;
      return c.json({
        negocio: { nome: neg.nome, temPix: Boolean(neg.pix_chave && neg.pix_nome && neg.pix_cidade), metaLucro: neg.meta_lucro_centavos },
        hoje,
        mes: {
          mes: mes!.mes, nome: mes!.nomeMes, dia: mes!.dia, diasRestantes: mes!.diasRestantes, vendas: mes!.vendas, recebido: mes!.recebido,
          noFiado: mes!.noFiado, metaFaturamento: mes!.metaFaturamento,
          receita: r.receita, custoVariavel: r.custoVariavel, margem: r.margem, contribuicao: r.contribuicao, fixos: r.fixos, resultado: r.resultado,
          pontoEquilibrio: r.pontoEquilibrio, faltaParaEmpatar: r.faltaParaEmpatar, unidades: r.unidades, unidadesPE: r.unidadesPE,
          faltaUnidades: r.faltaUnidades, receitaSemCusto: r.receitaSemCusto,
          contasFixas: mes!.fixos.map((f) => ({ nome: f.nome, valor: f.valor_centavos })),
        },
        fiado: { total: fiado.reduce((t, d) => t + d.saldo, 0), devedores: fiado },
        clientes: clientes.rows.map((x) => ({ id: x.id, nome: x.nome, telefone: x.telefone, saldo: x.saldo, ultimaCompra: x.ultima_compra })),
        produtos: produtos.map((p) => ({ nome: p.nome, preco: p.preco_centavos, custo: p.custo_centavos })),
      });
    }),
  );

  app.get(
    "/api/painel/:token/clientes/:id",
    comNegocio(async (c, neg) => {
      const id = c.req.param("id") ?? "";
      if (!uuidRe.test(id)) return c.json({ erro: "Cliente não encontrado" }, 404);
      const cli = (
        await banco.query<Cliente>("select id, negocio_id, nome, apelidos, telefone, limite_centavos from cliente where id = $1 and negocio_id = $2", [id, neg.id])
      ).rows[0];
      if (!cli) return c.json({ erro: "Cliente não encontrado" }, 404);
      const [s, abertos, lancs, cob] = await Promise.all([saldo(banco, cli.id), emAberto(banco, cli.id), lancamentosValidos(banco, cli.id), montarCobranca(banco, neg, cli)]);
      return c.json({
        cliente: { id: cli.id, nome: cli.nome, telefone: cli.telefone, apelidos: cli.apelidos, limite: cli.limite_centavos },
        saldo: s,
        abertos: abertos.map((a) => ({ data: a.lancamento.ocorreu_em, itens: a.lancamento.itens ?? [], resta: a.restaCentavos })),
        historico: lancs
          .slice()
          .reverse()
          .slice(0, 100)
          .map((l) => ({ data: l.ocorreu_em, tipo: l.tipo, total: l.total_centavos, fiado: l.tipo === "compra" ? l.valor_centavos : null, valor: Math.abs(l.valor_centavos), forma: l.forma, itens: l.itens ?? [] })),
        cobranca: cob ? { texto: cob.texto, link: cob.link } : null,
      });
    }),
  );
}
