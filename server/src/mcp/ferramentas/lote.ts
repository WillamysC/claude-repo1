import { z } from "zod";
import type { Conexao } from "../../db/banco.js";
import { salvarProduto } from "../../dominio/catalogo.js";
import { criarCliente, normalizarTelefone } from "../../dominio/clientes.js";
import { brl } from "../../dominio/dinheiro.js";
import { normalizar } from "../../dominio/resolucao.js";
import { centavosOpcionais, type Contexto, Reais, type Resposta, responderTexto } from "./comum.js";
import { textoCusto } from "./catalogo.js";

/**
 * Cadastro em lote, para a primeira semana: passar o caderno de papel de uma vez.
 * No ChatGPT cada gravação pede confirmação; com o lote, é uma confirmação só.
 */

const ClienteDoLote = z.object({
  nome: z.string().trim().min(1).max(80),
  telefone: z.string().max(30).optional(),
  endereco: z.string().trim().max(120).optional(),
  observacao: z.string().trim().max(300).optional(),
});
type ClienteDoLote = z.infer<typeof ClienteDoLote>;

const ProdutoDoLote = z.object({ nome: z.string().trim().min(1).max(80), preco: Reais, custo: Reais.optional() });
type ProdutoDoLote = z.infer<typeof ProdutoDoLote>;

/** O que aconteceu com cada cliente do lote, para a resposta. */
export interface ResumoLoteClientes {
  criados: string[];
  pulados: string[];
  semTelefone: string[];
}

/**
 * Resposta do lote de clientes: cadastradas, puladas (nome repetido) e telefones não reconhecidos.
 *
 *   textoLoteClientes({ criados: ["Bia"], pulados: [], semTelefone: [] }) // "✅ 1 cliente(s) cadastrada(s): Bia."
 */
export function textoLoteClientes(r: ResumoLoteClientes): string {
  return [
    `✅ ${r.criados.length} cliente(s) cadastrada(s)${r.criados.length ? `: ${r.criados.join(", ")}` : ""}.`,
    r.pulados.length ? `Já estavam no caderno (puladas): ${r.pulados.join(", ")}.` : "",
    r.semTelefone.length ? `Telefone não reconhecido, cadastradas sem telefone: ${r.semTelefone.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function nomesNoCaderno(c: Conexao, negocioId: string): Promise<Set<string>> {
  const r = await c.query<{ nome: string }>("select nome from cliente where negocio_id = $1 and not arquivado", [negocioId]);
  return new Set(r.rows.map((x) => normalizar(x.nome)));
}

/** Nome repetido (no caderno ou no próprio lote) é pulado; telefone inválido não impede o cadastro. */
async function cadastrarLoteDeClientes(c: Conexao, negocioId: string, lote: ClienteDoLote[]): Promise<ResumoLoteClientes> {
  const existentes = await nomesNoCaderno(c, negocioId);
  const r: ResumoLoteClientes = { criados: [], pulados: [], semTelefone: [] };
  for (const x of lote) {
    if (existentes.has(normalizar(x.nome))) {
      r.pulados.push(x.nome);
      continue;
    }
    const fone = x.telefone ? normalizarTelefone(x.telefone) : null;
    if (x.telefone && !fone) r.semTelefone.push(`${x.nome} ("${x.telefone}")`);
    const cli = await criarCliente(c, negocioId, x.nome, { telefone: fone, endereco: x.endereco, observacao: x.observacao });
    existentes.add(normalizar(x.nome));
    r.criados.push(cli.nome);
  }
  return r;
}

async function salvarLoteDeProdutos(c: Conexao, negocioId: string, lote: ProdutoDoLote[]): Promise<string[]> {
  const linhas: string[] = [];
  for (const p of lote) {
    const r = await salvarProduto(c, negocioId, {
      nome: p.nome,
      precoCentavos: centavosOpcionais(p.preco),
      custoCentavos: centavosOpcionais(p.custo),
    });
    // Só o custo (sem a margem): no lote a lista fica curta.
    linhas.push(`- ${r.criado ? "novo" : "atualizado"}: ${r.produto.nome} · ${brl(r.produto.preco_centavos)}${textoCusto(r.produto)}`);
  }
  return linhas;
}

/** Cadastro em lote de clientes e de produtos. */
export function registrarLote(ctx: Contexto): void {
  registrarLoteClientes(ctx);
  registrarLoteProdutos(ctx);
}

function registrarLoteClientes({ s, neg, tx }: Contexto): void {
  s.registerTool(
    "cadastrar_clientes_em_lote",
    {
      title: "Cadastrar várias clientes",
      description:
        "Cadastra uma lista de clientes de uma vez (até 100), por exemplo ao passar o caderno de papel para o Caderninho. " +
        "Nomes que já existem são pulados. Telefone inválido não impede o cadastro: a cliente entra sem telefone e isso é avisado. Não anota vendas.",
      inputSchema: { clientes: z.array(ClienteDoLote).min(1).max(100) },
    },
    async ({ clientes }): Promise<Resposta> =>
      responderTexto(textoLoteClientes(await tx((c) => cadastrarLoteDeClientes(c, neg.id, clientes)))),
  );
}

function registrarLoteProdutos({ s, neg, tx }: Contexto): void {
  s.registerTool(
    "salvar_produtos_em_lote",
    {
      title: "Cadastrar vários produtos",
      description:
        "Cadastra ou atualiza vários produtos de uma vez (até 50), com preço e, se souber, o custo por unidade. " +
        "Produto com o mesmo nome de um que já existe é atualizado.",
      inputSchema: { produtos: z.array(ProdutoDoLote).min(1).max(50) },
      annotations: { idempotentHint: true },
    },
    async ({ produtos }): Promise<Resposta> => {
      const linhas = await tx((c) => salvarLoteDeProdutos(c, neg.id, produtos));
      return responderTexto(`✅ ${linhas.length} produto(s):\n${linhas.join("\n")}`);
    },
  );
}
