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
  /** E-mail com que ela entra, se não há links secretos. */
  email?: string;
}

/** Endereços completos (os links secretos aparecem uma vez só) e o convite pronto num link wa.me. */
export interface LinksProntos {
  links: { mcp: string; painel: string };
  convite: string;
  /** A pessoa entra com o e-mail: os endereços não têm segredo. */
  porLogin: boolean;
}

/**
 * Monta os endereços completos e o convite pelo WhatsApp. Usado pelo console do admin e pela tela Equipe.
 * Sem tokens, os endereços são os do login por e-mail.
 *
 *   c.json(linksProntos(c, cfg.PUBLIC_URL, tokens, { negocio: "Dudus", nome: "Bia", telefone: null, para: "equipe" }))
 */
export function linksProntos(c: Context, publicUrl: string | undefined, t: TokensDaPessoa | null, quem: ConviteDe): LinksProntos {
  const base = urlBaseDaRequisicao(publicUrl, c.req.url, { proto: c.req.header("x-forwarded-proto"), host: c.req.header("host") });
  const links = t
    ? { mcp: `${base}/mcp/${t.mcp}`, painel: `${base}/painel/${t.painel}` }
    : { mcp: `${base}/mcp`, painel: `${base}/entrar` };
  const texto = textoConvite(quem.negocio, quem.nome, links, quem.para, t ? undefined : quem.email);
  return { links, convite: linkWhatsApp(quem.telefone, texto), porLogin: t === null };
}
