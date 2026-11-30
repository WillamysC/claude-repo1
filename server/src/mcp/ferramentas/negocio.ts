import { z } from "zod";
import { criarAcesso } from "../../acesso.js";
import { brl } from "../../dominio/dinheiro.js";
import type { Negocio } from "../../dominio/livro.js";
import { type Contexto, ok, Reais, reais } from "./comum.js";

/** Negócio: configuração e link do painel. */
export function registrarNegocio({ s, banco, neg, urlBase }: Contexto): void {
  s.registerTool(
    "configurar_negocio",
    {
      title: "Configurar o negócio",
      description: "Mostra ou altera os dados do negócio: nome que vai nas mensagens, chave Pix (com nome e cidade do recebedor) e meta de lucro mensal. Chame sem argumentos para ver como está.",
      inputSchema: {
        nome: z.string().min(1).max(80).optional(),
        pix_chave: z.string().min(1).max(77).optional().describe("CPF, CNPJ, celular (+55...), e-mail ou chave aleatória"),
        pix_nome: z.string().min(1).max(60).optional().describe("Nome de quem recebe, como aparece no banco"),
        pix_cidade: z.string().min(1).max(40).optional(),
        meta_lucro_mensal: Reais.optional().describe("Quanto quer lucrar por mês, em reais"),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      const r = await banco.query<Negocio>(
        `update negocio set nome = coalesce($2, nome), pix_chave = coalesce($3, pix_chave), pix_nome = coalesce($4, pix_nome),
                pix_cidade = coalesce($5, pix_cidade), meta_lucro_centavos = coalesce($6, meta_lucro_centavos)
          where id = $1 returning *`,
        [neg.id, a.nome ?? null, a.pix_chave ?? null, a.pix_nome ?? null, a.pix_cidade ?? null, a.meta_lucro_mensal === undefined ? null : reais(a.meta_lucro_mensal)],
      );
      Object.assign(neg, r.rows[0]);
      const faltando = [!neg.pix_chave && "chave Pix", !neg.pix_nome && "nome do recebedor do Pix", !neg.pix_cidade && "cidade do Pix"].filter(Boolean);
      return ok(
        `Negócio: ${neg.nome ?? "(sem nome)"}\nPix: ${neg.pix_chave ?? "—"} · ${neg.pix_nome ?? "—"} · ${neg.pix_cidade ?? "—"}\nMeta de lucro: ${neg.meta_lucro_centavos ? brl(neg.meta_lucro_centavos) + " por mês" : "—"}` +
          (faltando.length ? `\nFalta para a cobrança sair com Pix: ${faltando.join(", ")}.` : ""),
      );
    },
  );

  s.registerTool(
    "link_painel",
    {
      title: "Link do painel",
      description:
        'Gera o link do painel visual do Caderninho (quem deve, extrato de cada cliente, lucro do mês), para abrir no navegador do celular. ' +
        'Pelo painel também dá para anotar vendas e pagamentos e cadastrar clientes. Vale 30 dias. Use SEMPRE que a pessoa pedir "o painel", "ver tudo", "a tela" ou "o link", ' +
        "e mostre o endereço https devolvido, por extenso. Esta é a única forma de obter o link: não monte um painel nem crie um link por conta própria.",
      inputSchema: {},
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    async () => {
      if (!urlBase) return ok("O endereço público do servidor não está configurado (PUBLIC_URL).");
      const token = await criarAcesso(banco, neg.id, { escopo: "painel", validadeDias: 30, descricao: "pedido no chat" });
      const vence = new Date(Date.now() + 30 * 86_400_000);
      const venceTxt = new Intl.DateTimeFormat("pt-BR", { timeZone: neg.fuso, day: "2-digit", month: "2-digit" }).format(vence);
      return ok(
        `Painel do ${neg.nome ?? "Caderninho"} (vale até ${venceTxt}):\n${urlBase}/painel/${token}\n\n` +
          "Abra no celular e salve na tela inicial (menu do navegador → Adicionar à tela inicial). " +
          "Pelo painel dá para ver tudo e também anotar vendas e pagamentos. Quem tiver o link mexe no caderno: não encaminhe para outras pessoas.",
      );
    },
  );
}
