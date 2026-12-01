import type { Context } from "hono";
import { textoConvite, type TokensDaPessoa } from "./dominio/plataforma.js";
import { linkWhatsApp } from "./dominio/relatorios.js";
import { urlBaseDaRequisicao } from "./mcp/rota.js";

/** Para quem vai o convite: nome do negócio, da pessoa, o celular dela (se houver) e se é a dona ou alguém da equipe. */
export interface ConviteDe {
  negocio: string;
  nome: string | null;
  telefone: string | null;
  para: "dona" | "equipe";
}

/** Links completos (aparecem uma vez só) e o convite pronto num link wa.me. */
export interface LinksProntos {
  links: { mcp: string; painel: string };
  convite: string;
}

/**
 * Monta os endereços completos dos tokens e o convite pelo WhatsApp. Usado pelo console do admin e pela tela Equipe.
 *
 *   c.json(linksProntos(c, cfg.PUBLIC_URL, tokens, { negocio: "Dudus", nome: "Bia", telefone: null, para: "equipe" }))
 */
export function linksProntos(c: Context, publicUrl: string | undefined, t: TokensDaPessoa, quem: ConviteDe): LinksProntos {
  const base = urlBaseDaRequisicao(publicUrl, c.req.url, { proto: c.req.header("x-forwarded-proto"), host: c.req.header("host") });
  const links = { mcp: `${base}/mcp/${t.mcp}`, painel: `${base}/painel/${t.painel}` };
  return { links, convite: linkWhatsApp(quem.telefone, textoConvite(quem.negocio, quem.nome, links, quem.para)) };
}
