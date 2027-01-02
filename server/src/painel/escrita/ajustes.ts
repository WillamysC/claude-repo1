import type { Hono } from "hono";
import { z } from "zod";
import { transacao, type Banco, type Conexao } from "../../db/banco.js";
import { normalizarChavePix } from "../../dominio/chave-pix.js";
import { custosFixosVigentes, definirCustoFixo } from "../../dominio/custos-fixos.js";
import { hojeEm } from "../../dominio/datas.js";
import type { Centavos as ValorCentavos } from "../../dominio/dinheiro.js";
import {
  camposDesconhecidos,
  MODELO_COBRANCA,
  MODELO_COMPROVANTE,
  modeloParaGravar,
  type ModeloMensagem,
} from "../../dominio/modelos-mensagem.js";
import { ajustarNegocio, faltasDoPix, type AjusteNegocio, type Negocio } from "../../dominio/negocio.js";
import { normalizar } from "../../dominio/resolucao.js";
import { exigir, type ComNegocio, type RotaComNegocio } from "../comum.js";
import { Centavos, lerCorpoJson, Nome, type Lido } from "./validacao.js";

/**
 * Tela Ajustes: o que antes só dava para mudar pelo chat (configurar_negocio, definir_custo_fixo), mais o prazo e os
 * textos do WhatsApp. Só a dona. Cada cartão da tela manda só os próprios campos.
 *
 *   GET   /api/painel/<token>/ajustes   → AjustesPainel
 *   PATCH /api/painel/<token>/ajustes   campo ausente não mexe; vazio ou null apaga → AjustesPainel
 */
const ContaFixa = z.object({ nome: z.string().trim().min(1).max(60), valorCentavos: Centavos }); // valor 0 encerra a conta

const Ajustes = z.object({
  nome: Nome.optional(),
  pixChave: z.string().trim().max(77).optional(),
  pixNome: z.string().trim().max(60).optional(),
  pixCidade: z.string().trim().max(40).optional(),
  diasCobrar: z.number().int().min(1).max(365).optional(),
  metaLucroCentavos: Centavos.nullable().optional(),
  modeloCobranca: z.string().max(1000).optional(),
  modeloComprovante: z.string().max(1000).optional(),
  contasFixas: z.array(ContaFixa).max(50).optional(),
});
type Ajustes = z.infer<typeof Ajustes>;

export interface AjustesPainel {
  nome: string | null;
  pixChave: string | null;
  pixNome: string | null;
  pixCidade: string | null;
  faltasDoPix: string[];
  diasCobrar: number;
  metaLucro: ValorCentavos | null;
  modeloCobranca: string;
  modeloPadrao: string;
  modeloComprovante: string;
  modeloComprovantePadrao: string;
  contasFixas: { nome: string; valor: ValorCentavos }[];
}

/**
 * Registra as rotas da tela Ajustes.
 *
 *   montarAjustes(app, banco, comNegocio);
 */
export function montarAjustes(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.get(
    "/api/painel/:token/ajustes",
    comNegocio(exigir("configurar_negocio", async (c, neg) => c.json(await ajustesDoPainel(banco, neg)))),
  );
  app.patch("/api/painel/:token/ajustes", comNegocio(exigir("configurar_negocio", rotaSalvarAjustes(banco))));
}

async function ajustesDoPainel(c: Conexao, neg: Negocio): Promise<AjustesPainel> {
  const fixos = await custosFixosVigentes(c, neg.id, hojeEm(neg.fuso));
  return {
    nome: neg.nome,
    pixChave: neg.pix_chave,
    pixNome: neg.pix_nome,
    pixCidade: neg.pix_cidade,
    faltasDoPix: faltasDoPix(neg),
    diasCobrar: neg.dias_cobrar,
    metaLucro: neg.meta_lucro_centavos,
    modeloCobranca: neg.modelo_cobranca ?? MODELO_COBRANCA.padrao,
    modeloPadrao: MODELO_COBRANCA.padrao,
    modeloComprovante: neg.modelo_comprovante ?? MODELO_COMPROVANTE.padrao,
    modeloComprovantePadrao: MODELO_COMPROVANTE.padrao,
    contasFixas: fixos.map((f) => ({ nome: f.nome, valor: f.valor_centavos })),
  };
}

/** Chave que já estava gravada passa como está: pode ter vindo do chat num formato que aqui seria recusado. */
function chaveParaGravar(digitada: string | undefined, atual: string | null): Lido<string | null | undefined> {
  if (digitada === undefined || digitada === atual) return { ok: true, valor: undefined };
  if (!digitada) return { ok: true, valor: null };
  const r = normalizarChavePix(digitada);
  return r.ok ? { ok: true, valor: r.chave } : r;
}

function textoParaGravar(texto: string | undefined, modelo: ModeloMensagem): Lido<string | null | undefined> {
  if (texto === undefined) return { ok: true, valor: undefined };
  const desconhecidos = camposDesconhecidos(texto, modelo);
  if (!desconhecidos.length) return { ok: true, valor: modeloParaGravar(texto, modelo) };
  const esperado = modelo.campos.map((c) => `{${c}}`).join(", ");
  return { ok: false, erro: `Campo que não existe na mensagem (recebi ${desconhecidos.join(", ")}; esperado ${esperado}).` };
}

const vazioApaga = (texto: string | undefined): string | null | undefined => (texto === "" ? null : texto);

/**
 * Pedido da tela → ajuste do domínio, com a chave Pix no formato do banco.
 *
 *   ajusteDoPedido({ pixCidade: "" }, neg) // { ok: true, valor: { pixCidade: null, ... } }
 */
export function ajusteDoPedido(a: Ajustes, neg: Pick<Negocio, "pix_chave">): Lido<AjusteNegocio> {
  const cobranca = textoParaGravar(a.modeloCobranca, MODELO_COBRANCA);
  if (!cobranca.ok) return cobranca;
  const comprovante = textoParaGravar(a.modeloComprovante, MODELO_COMPROVANTE);
  if (!comprovante.ok) return comprovante;
  const chave = chaveParaGravar(a.pixChave, neg.pix_chave);
  if (!chave.ok) return chave;
  const valor: AjusteNegocio = {
    nome: a.nome,
    pixChave: chave.valor,
    pixNome: vazioApaga(a.pixNome),
    pixCidade: vazioApaga(a.pixCidade),
    diasCobrar: a.diasCobrar,
    metaLucroCentavos: a.metaLucroCentavos === 0 ? null : a.metaLucroCentavos,
    modeloCobranca: cobranca.valor,
    modeloComprovante: comprovante.valor,
  };
  return { ok: true, valor };
}

/**
 * Nome de conta que aparece duas vezes: a segunda apagaria o valor da primeira sem ninguém notar.
 *
 *   contaRepetida([{ nome: "Luz" }, { nome: "luz " }]) // "luz "
 */
export function contaRepetida(contas: { nome: string }[]): string | undefined {
  const nomes = contas.map((f) => normalizar(f.nome));
  return contas.find((_, i) => nomes.indexOf(nomes[i]!) !== i)?.nome;
}

function rotaSalvarAjustes(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const b = await lerCorpoJson(c, Ajustes);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const contas = b.valor.contasFixas ?? [];
    const repetida = contaRepetida(contas);
    if (repetida) return c.json({ erro: `A conta "${repetida}" aparece duas vezes. Junte os valores numa linha só.` }, 400);
    const ajuste = ajusteDoPedido(b.valor, neg);
    if (!ajuste.ok) return c.json({ erro: ajuste.erro }, 400);
    const salvo = await transacao(banco, async (t) => {
      for (const f of contas) await definirCustoFixo(t, neg.id, f.nome, f.valorCentavos, hojeEm(neg.fuso));
      return ajustesDoPainel(t, await ajustarNegocio(t, neg.id, ajuste.valor));
    });
    return c.json(salvo);
  };
}
