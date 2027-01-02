import type { Conexao } from "../db/banco.js";

/** Logomarca do negócio: uma imagem pequena, que a página do painel já reduz antes de enviar (painel-web/logomarca.js). */

/** A página manda no máximo 256×256; um PNG desse tamanho, mesmo sem compressão, tem 262 KB. */
export const LOGOMARCA_MAX_BYTES = 300_000;

export type TipoLogomarca = "image/png" | "image/jpeg" | "image/webp";

export interface Logomarca {
  tipo: TipoLogomarca;
  imagem: Buffer;
}

/**
 * Tipo da imagem pelos primeiros bytes, sem confiar no que o navegador declara. Null para o resto.
 * SVG fica de fora de propósito: pode trazer script, e a imagem é servida no mesmo endereço do painel.
 *
 *   tipoDaImagem(bytes) // "image/png"
 */
export function tipoDaImagem(b: Buffer): TipoLogomarca | null {
  if (b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (b.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Grava (ou troca) a logomarca e devolve a versão nova, que vai no endereço da imagem para o navegador poder guardá-la.
 *
 *   await salvarLogomarca(banco, neg.id, { tipo: "image/png", imagem }); // "0b1e…"
 */
export async function salvarLogomarca(c: Conexao, negocioId: string, l: Logomarca): Promise<string> {
  const r = await c.query<{ versao: string }>(
    `insert into logomarca (negocio_id, tipo, imagem) values ($1, $2, $3)
     on conflict (negocio_id) do update set tipo = excluded.tipo, imagem = excluded.imagem, versao = excluded.versao
     returning versao`,
    [negocioId, l.tipo, l.imagem],
  );
  return r.rows[0]!.versao;
}

/**
 * A imagem do negócio, ou null se ele não tem.
 *
 *   const logo = await logomarcaDoNegocio(banco, neg.id);
 */
export async function logomarcaDoNegocio(c: Conexao, negocioId: string): Promise<Logomarca | null> {
  return (await c.query<Logomarca>("select tipo, imagem from logomarca where negocio_id = $1", [negocioId])).rows[0] ?? null;
}

/**
 * Só a versão, sem ler a imagem (vai no resumo do painel). Null se o negócio não tem logomarca.
 *
 *   await versaoDaLogomarca(banco, neg.id) // "0b1e…"
 */
export async function versaoDaLogomarca(c: Conexao, negocioId: string): Promise<string | null> {
  return (await c.query<{ versao: string }>("select versao from logomarca where negocio_id = $1", [negocioId])).rows[0]?.versao ?? null;
}

/**
 * Tira a logomarca; o painel volta a mostrar as iniciais. Não faz nada se já não havia.
 *
 *   await removerLogomarca(banco, neg.id);
 */
export async function removerLogomarca(c: Conexao, negocioId: string): Promise<void> {
  await c.query("delete from logomarca where negocio_id = $1", [negocioId]);
}
