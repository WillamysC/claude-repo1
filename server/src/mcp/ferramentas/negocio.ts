import { z } from "zod";
import { criarAcesso } from "../../acesso.js";
import { brl } from "../../dominio/dinheiro.js";
import { emailDaPessoa } from "../../dominio/identidade.js";
import { ajustarNegocio, faltasDoPix, type Negocio } from "../../dominio/negocio.js";
import { RAMOS, vocabularioDo } from "../../dominio/ramo.js";
import { centavosOpcionais, type Contexto, Reais, type Resposta, responderTexto } from "./comum.js";

const VALIDADE_PAINEL_DIAS = 30;

/**
 * Ficha do negócio, com o que falta para a cobrança sair com Pix.
 *
 *   textoNegocio(neg) // "Negócio: Dudus da Vila\nRamo: produtos\nPix: ... · ... · ...\nMeta de lucro: —"
 */
export function textoNegocio(neg: Negocio): string {
  const faltas = faltasDoPix(neg);
  const meta = neg.meta_lucro_centavos ? brl(neg.meta_lucro_centavos) + " por mês" : "—";
  return (
    `Negócio: ${neg.nome ?? "(sem nome)"}\nRamo: ${vocabularioDo(neg.ramo).rotulo}\nPix: ${neg.pix_chave ?? "—"} · ${neg.pix_nome ?? "—"} · ${neg.pix_cidade ?? "—"}\nMeta de lucro: ${meta}` +
    (faltas.length ? `\nFalta para a cobrança sair com Pix: ${faltas.join(", ")}.` : "")
  );
}

/**
 * Data de vencimento do link, como a dona lê ("21/12"), no fuso do negócio.
 *
 *   vencimentoDoPainel("America/Recife", new Date("2026-11-21T12:00:00Z")) // "21/12"
 */
export function vencimentoDoPainel(fuso: string, agora: Date = new Date()): string {
  const vence = new Date(agora.getTime() + VALIDADE_PAINEL_DIAS * 86_400_000);
  return new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit" }).format(vence);
}

/** Negócio: configuração e link do painel. */
export function registrarNegocio(ctx: Contexto): void {
  registrarConfigurarNegocio(ctx);
  registrarLinkPainel(ctx);
}

const EntradaConfigurarNegocio = {
  nome: z.string().min(1).max(80).optional(),
  pix_chave: z.string().min(1).max(77).optional().describe("CPF, CNPJ, celular (+55...), e-mail ou chave aleatória"),
  pix_nome: z.string().min(1).max(60).optional().describe("Nome de quem recebe, como aparece no banco"),
  pix_cidade: z.string().min(1).max(40).optional(),
  ramo: z.enum(RAMOS).optional().describe("produtos = vende coisas; servicos = atende (manicure, conserto, diária). Só muda as palavras"),
  meta_lucro_mensal: Reais.optional().describe("Quanto quer lucrar por mês, em reais"),
};

function registrarConfigurarNegocio({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "configurar_negocio",
    {
      title: "Configurar o negócio",
      description:
        "Mostra ou altera os dados do negócio: nome que vai nas mensagens, ramo (produtos ou serviços), chave Pix (com nome e cidade do recebedor) e meta de lucro mensal. Chame sem argumentos para ver como está.",
      inputSchema: EntradaConfigurarNegocio,
      annotations: { idempotentHint: true },
    },
    async (a): Promise<Resposta> => {
      const ajuste = {
        nome: a.nome,
        ramo: a.ramo,
        pixChave: a.pix_chave,
        pixNome: a.pix_nome,
        pixCidade: a.pix_cidade,
        metaLucroCentavos: centavosOpcionais(a.meta_lucro_mensal),
      };
      // O mesmo objeto `neg` serve às outras ferramentas desta requisição: atualiza no lugar.
      Object.assign(neg, await ajustarNegocio(banco, neg.id, ajuste));
      return responderTexto(textoNegocio(neg));
    },
  );
}

function registrarLinkPainel(ctx: Contexto): void {
  ctx.s.registerTool(
    "link_painel",
    {
      title: "Link do painel",
      description:
        "Gera o link do painel visual do Caderninho (quem deve, extrato de cada cliente, lucro do mês), para abrir no navegador do celular. " +
        'Pelo painel também dá para anotar vendas e pagamentos e cadastrar clientes. Use SEMPRE que a pessoa pedir "o painel", "ver tudo", "a tela" ou "o link", ' +
        "e mostre o endereço https devolvido, por extenso. Esta é a única forma de obter o link: não monte um painel nem crie um link por conta própria.",
      inputSchema: {},
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    () => responderLinkPainel(ctx),
  );
}

/** Quem tem e-mail recebe o endereço do login; quem só tem link, um link secreto novo. */
async function responderLinkPainel({ banco, neg, usuarioId, urlBase, loginLigado }: Contexto): Promise<Resposta> {
  if (!urlBase) return responderTexto("O endereço público do servidor não está configurado (PUBLIC_URL).");
  const email = loginLigado ? await emailDaPessoa(banco, usuarioId) : null;
  if (email) return responderTexto(textoPainelComLogin(neg, `${urlBase}/painel/${neg.id}`, email));
  const token = await criarAcesso(banco, neg.id, {
    escopo: "painel",
    validadeDias: VALIDADE_PAINEL_DIAS,
    descricao: "pedido no chat",
    usuarioId,
  });
  return responderTexto(textoLinkPainel(neg, `${urlBase}/painel/${token}`));
}

/**
 * Resposta do link_painel para quem entra com o e-mail: o endereço não tem segredo e não vence.
 *
 *   textoPainelComLogin(neg, "https://caderninho.app/painel/<id>", "lucia@exemplo.com")
 */
export function textoPainelComLogin(neg: Negocio, endereco: string, email: string): string {
  return (
    `Painel do ${neg.nome ?? "Caderninho"}:\n${endereco}\n\n` +
    `Se pedir para entrar, use o e-mail ${email}: chega um código de 6 números. ` +
    "Salve na tela inicial (menu do navegador → Adicionar à tela inicial). O endereço não vence."
  );
}

/**
 * Resposta do link_painel: o endereço por extenso, a validade e o aviso de não encaminhar.
 *
 *   textoLinkPainel(neg, "https://caderninho.app/painel/abc") // "Painel do Dudus da Vila (vale até 31/12):\nhttps://…"
 */
export function textoLinkPainel(neg: Negocio, link: string): string {
  return (
    `Painel do ${neg.nome ?? "Caderninho"} (vale até ${vencimentoDoPainel(neg.fuso)}):\n${link}\n\n` +
    "Abra no celular e salve na tela inicial (menu do navegador → Adicionar à tela inicial). " +
    "Pelo painel dá para ver tudo e também anotar vendas e pagamentos. Quem tiver o link mexe no caderno: não encaminhe para outras pessoas."
  );
}
