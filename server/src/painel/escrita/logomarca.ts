import type { Hono } from "hono";
import { z } from "zod";
import type { Banco } from "../../db/banco.js";
import {
  LOGOMARCA_MAX_BYTES,
  logomarcaDoNegocio,
  removerLogomarca,
  salvarLogomarca,
  tipoDaImagem,
  type Logomarca,
} from "../../dominio/logomarca.js";
import { exigir, type ComNegocio, type RotaComNegocio } from "../comum.js";
import { lerCorpoJson, type Lido } from "./validacao.js";

/** Base64 ocupa 4/3 do arquivo; a folga é do prefixo "data:image/png;base64,". */
const MAX_CARACTERES = Math.ceil((LOGOMARCA_MAX_BYTES * 4) / 3) + 100;
const GRANDE_DEMAIS = "imagem grande demais (esperado até 300 KB)";
const PedidoLogomarca = z.object({ imagem: z.string().max(MAX_CARACTERES, GRANDE_DEMAIS) });

/**
 * Data URL enviado pela página → bytes e tipo conferido.
 *
 *   logomarcaOuErro("data:image/png;base64,iVBORw0KGgo…") // { ok: true, valor: { tipo: "image/png", imagem } }
 */
export function logomarcaOuErro(dataUrl: string): Lido<Logomarca> {
  const imagem = Buffer.from(/^data:[\w/+.-]+;base64,(.+)$/.exec(dataUrl)?.[1] ?? "", "base64");
  const tipo = tipoDaImagem(imagem);
  // O limite em caracteres tem folga; sem esta conta, um arquivo no limite passaria e o banco recusaria com erro 500.
  if (imagem.length > LOGOMARCA_MAX_BYTES) return { ok: false, erro: GRANDE_DEMAIS };
  if (!tipo) return { ok: false, erro: `Imagem inválida (recebi "${dataUrl.slice(0, 30)}"; esperado PNG, JPEG ou WebP)` };
  return { ok: true, valor: { tipo, imagem } };
}

/**
 * Logomarca do negócio: todos da equipe veem, só a dona troca.
 *   GET    /api/painel/<token>/logomarca?v=<versao>  a imagem
 *   PUT    /api/painel/<token>/logomarca             { imagem: data URL }
 *   DELETE /api/painel/<token>/logomarca
 *
 *   montarLogomarca(app, banco, comNegocio);
 */
export function montarLogomarca(app: Hono, banco: Banco, comNegocio: ComNegocio): void {
  app.get("/api/painel/:token/logomarca", comNegocio(rotaVerLogomarca(banco)));
  app.put("/api/painel/:token/logomarca", comNegocio(exigir("configurar_negocio", rotaSalvarLogomarca(banco))));
  app.delete(
    "/api/painel/:token/logomarca",
    comNegocio(
      exigir("configurar_negocio", async (c, neg) => {
        await removerLogomarca(banco, neg.id);
        return c.json({ mensagem: "✅ Logomarca removida." });
      }),
    ),
  );
}

function rotaVerLogomarca(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const logo = await logomarcaDoNegocio(banco, neg.id);
    if (!logo) return c.json({ erro: "Este negócio não tem logomarca." }, 404);
    // Exceção ao no-store do painel: cada tela redesenha a imagem, e o endereço muda (?v=) quando ela é trocada.
    return c.body(new Uint8Array(logo.imagem), 200, { "Content-Type": logo.tipo, "Cache-Control": "private, max-age=31536000, immutable" });
  };
}

function rotaSalvarLogomarca(banco: Banco): RotaComNegocio {
  return async (c, neg) => {
    const b = await lerCorpoJson(c, PedidoLogomarca);
    if (!b.ok) return c.json({ erro: b.erro }, 400);
    const logo = logomarcaOuErro(b.valor.imagem);
    if (!logo.ok) return c.json({ erro: logo.erro }, 400);
    return c.json({ mensagem: "✅ Logomarca salva.", versao: await salvarLogomarca(banco, neg.id, logo.valor) });
  };
}
