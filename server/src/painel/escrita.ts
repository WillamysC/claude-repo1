import type { Hono } from "hono";
import type { Banco } from "../db/banco.js";
import { montarAjustes } from "./escrita/ajustes.js";
import { montarClientes } from "./escrita/clientes.js";
import { montarLogomarca } from "./escrita/logomarca.js";
import { montarProdutos } from "./escrita/produtos.js";
import { montarVendas } from "./escrita/vendas.js";
import type { ComNegocio } from "./comum.js";

/**
 * Painel: rotas que gravam. Mesmas regras do conector (src/dominio/operacoes.ts), mas o painel já manda ids,
 * então não há adivinhação de nomes. Tudo em centavos. Respostas:
 *   201/200 { mensagem, ... }   gravou
 *   422 { erro, motivo }        recusado pela regra (ex.: venda repetida → motivo "repetida", reenviar com confirmarRepeticao)
 *   400 { erro }                pedido mal formado
 *
 *   POST  /api/painel/<token>/vendas
 *   GET   /api/painel/<token>/vendas/<id>/comprovante
 *   POST  /api/painel/<token>/pagamentos
 *   POST  /api/painel/<token>/desfazer
 *   POST  /api/painel/<token>/clientes
 *   PATCH /api/painel/<token>/clientes/<id>
 *   POST  /api/painel/<token>/produtos
 *   PATCH /api/painel/<token>/produtos/<id>
 *   DELETE /api/painel/<token>/produtos/<id>
 *   PATCH /api/painel/<token>/ajustes
 *   PUT, DELETE /api/painel/<token>/logomarca
 *
 *   montarEscrita(app, banco, criarComNegocio(banco, log));
 */
export function montarEscrita(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  montarVendas(app, banco, comNegocio);
  montarClientes(app, banco, comNegocio);
  montarProdutos(app, banco, comNegocio);
  montarAjustes(app, banco, comNegocio);
  montarLogomarca(app, banco, comNegocio);
}
