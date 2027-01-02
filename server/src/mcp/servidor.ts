import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { transacao, type Banco, type Conexao } from "../db/banco.js";
import type { Sessao } from "../acesso.js";
import type { Papel } from "../dominio/equipe.js";
import { vocabularioDo, type Ramo } from "../dominio/ramo.js";
import { medirUso, resultadoFerramenta, type AlvoDoUso } from "../uso.js";
import { registrarCatalogo } from "./ferramentas/catalogo.js";
import { registrarClientes } from "./ferramentas/clientes.js";
import type { Contexto } from "./ferramentas/comum.js";
import { registrarLote } from "./ferramentas/lote.js";
import { registrarLucro } from "./ferramentas/lucro.js";
import { registrarNegocio } from "./ferramentas/negocio.js";
import { registrarVendas } from "./ferramentas/vendas.js";
import { restringirFerramentas, type RegistrarFerramenta } from "./permissoes.js";

export const INSTRUCOES_BASE = `Você está conectado ao Caderninho, o caderno de vendas e fiado de um pequeno negócio.
QUEM_CONVERSA Ela fala do jeito dela ("EXEMPLO_VENDA", "o Josué pagou 20"); você traduz isso em chamadas das ferramentas.

Regras:
- Os números vêm sempre das ferramentas. Não calcule nem invente saldo, total, preço ou lucro por conta própria.
- Depois de anotar algo, mostre a confirmação devolvida pela ferramenta, sem mudar valores.
- Quando a ferramenta disser "NADA FOI ANOTADO", pergunte à pessoa o que falta (qual cliente, qual preço) e chame de novo. Nunca escolha sozinho entre dois clientes parecidos.
- Só use cliente_novo=true quando a pessoa confirmar que é uma cliente nova.
- Venda paga na hora de quem ela não quer identificar: registrar_venda com sem_cliente=true. Fiado sempre precisa de cliente.
- Valores em reais com ponto decimal (2.5 = R$ 2,50). Datas em AAAA-MM-DD; sem data, vale hoje.
- Uma mensagem pode ter várias operações ("Ana levou 2 e a Bia pagou 10"): faça uma chamada para cada.
- Se ela errou, use desfazer_ultimo. Nada é apagado: o caderno guarda o estorno.
- Cobrança: gerar_cobranca devolve o texto pronto, o Pix e um link do WhatsApp. Mostre o texto e o link; quem envia para a cliente é a pessoa, pelo WhatsApp dela.
- Painel: quando a pessoa pedir o painel, a tela, o link ou "ver tudo", chame link_painel e mostre o endereço https completo exatamente como ele veio. Não monte um painel ou resumo próprio no lugar.
- Nunca invente links, botões ou atalhos. Todo link do Caderninho vem de uma ferramenta (link_painel ou gerar_cobranca), escrito por extenso.`;

const QUEM_CONVERSA: Readonly<Record<Papel, string>> = {
  dono: "A pessoa que conversa com você é a dona do negócio.",
  membro:
    "A pessoa que conversa com você faz parte da equipe do negócio, mas não é a dona. Ela anota vendas e pagamentos, consulta clientes e gera cobranças. " +
    "Lucro, custos, catálogo e configurações são só da dona: se ela pedir, explique que só a dona tem acesso. Ela só desfaz o que ela mesma anotou.",
};

/**
 * Instruções do conector para o papel de quem está no link, com um exemplo do ramo do negócio.
 *
 *   instrucoesPara("membro") // começa com "Você está conectado ao Caderninho" e explica o que a equipe não vê
 */
export function instrucoesPara(papel: Papel, ramo: Ramo = "produtos"): string {
  return INSTRUCOES_BASE.replace("QUEM_CONVERSA", QUEM_CONVERSA[papel]).replace("EXEMPLO_VENDA", vocabularioDo(ramo).exemploVenda);
}

/**
 * Cada ferramenta registra o uso (nome e resultado, sem conteúdo) ao terminar.
 * Troca o registerTool do servidor por um que embrulha o callback: assim nenhuma ferramenta
 * precisa lembrar de medir. Os casts são o preço de embrulhar um método genérico do SDK.
 */
function medirFerramentas(s: McpServer, alvo: AlvoDoUso): void {
  const original = s.registerTool.bind(s) as RegistrarFerramenta;
  const medido: RegistrarFerramenta = (nome, config, cb) =>
    original(nome, config, (...args: unknown[]) => medirUso(alvo, nome, () => cb(...args), resultadoFerramenta));
  (s as unknown as { registerTool: RegistrarFerramenta }).registerTool = medido;
}

/**
 * Monta o servidor MCP de UM negócio, para a pessoa do link, com as ferramentas que o papel dela permite.
 * As ferramentas ficam em ./ferramentas/, um arquivo por assunto.
 *
 *   const servidor = criarServidorMcp(banco, sessao, { urlBase: "https://caderninho.exemplo" });
 */
export function criarServidorMcp(banco: Banco, sessao: Sessao, opts: { urlBase?: string; loginLigado?: boolean } = {}): McpServer {
  const s = new McpServer({ name: "caderninho", version: "0.3.0" }, { instructions: instrucoesPara(sessao.papel, sessao.negocio.ramo) });
  const neg = sessao.negocio;
  medirFerramentas(s, { banco, negocioId: neg.id, canal: "mcp" });
  restringirFerramentas(s, sessao.papel);
  const tx = <T>(fn: (c: Conexao) => Promise<T>): Promise<T> => transacao(banco, fn);
  const { usuarioId, papel } = sessao;
  const ctx: Contexto = { s, banco, neg, usuarioId, papel, tx, urlBase: opts.urlBase, loginLigado: opts.loginLigado };
  registrarNegocio(ctx);
  registrarClientes(ctx);
  registrarVendas(ctx);
  registrarCatalogo(ctx);
  registrarLucro(ctx);
  registrarLote(ctx);
  return s;
}
