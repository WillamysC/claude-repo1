import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Papel } from "../dominio/equipe.js";
import { pode, type Acao } from "../dominio/permissoes.js";

/** Assinatura do registerTool do SDK, sem os genéricos (para poder embrulhá-lo). */
export type RegistrarFerramenta = (nome: string, config: unknown, cb: (...a: unknown[]) => Promise<unknown>) => RegisteredTool;

/**
 * Ação que cada ferramenta exige. Ferramenta nova precisa entrar aqui: sem isso o registro falha,
 * para nenhuma ficar aberta a todos por esquecimento.
 */
export const ACAO_DA_FERRAMENTA: Readonly<Record<string, Acao>> = {
  registrar_venda: "anotar",
  registrar_pagamento: "anotar",
  desfazer_ultimo: "anotar",
  buscar_clientes: "ver_clientes",
  consultar_cliente: "ver_clientes",
  listar_devedores: "ver_clientes",
  gerar_cobranca: "ver_clientes",
  cadastrar_cliente: "cadastrar_clientes",
  cadastrar_clientes_em_lote: "cadastrar_clientes",
  salvar_produto: "editar_catalogo",
  salvar_produtos_em_lote: "editar_catalogo",
  remover_produto: "editar_catalogo",
  listar_produtos: "ver_lucro", // a lista mostra custo e margem de cada produto
  definir_custo_fixo: "ver_lucro",
  resumo_do_mes: "ver_lucro",
  simular_preco: "ver_lucro",
  configurar_negocio: "configurar_negocio",
  link_painel: "abrir_painel",
};

/**
 * Esconde do chat as ferramentas que o papel não pode usar: elas somem da lista e a chamada é recusada pelo SDK.
 * Esconder (em vez de responder "não pode") evita que o assistente ofereça o que a pessoa não tem.
 *
 *   restringirFerramentas(servidor, sessao.papel); // antes de registrar as ferramentas
 */
export function restringirFerramentas(s: McpServer, papel: Papel): void {
  const original = s.registerTool.bind(s) as RegistrarFerramenta;
  const restrito: RegistrarFerramenta = (nome, config, cb) => {
    const acao = ACAO_DA_FERRAMENTA[nome];
    if (!acao) throw new Error(`Ferramenta ${nome} sem ação em ACAO_DA_FERRAMENTA (esperado uma entrada para cada ferramenta)`);
    const registrada = original(nome, config, cb);
    if (!pode(papel, acao)) registrada.disable();
    return registrada;
  };
  (s as unknown as { registerTool: RegistrarFerramenta }).registerTool = restrito;
}
