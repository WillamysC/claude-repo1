import type { Banco } from "./db/banco.js";

/**
 * Registro de uso para medir o piloto. Guarda só: negócio, canal, ação, resultado e horário.
 * Nada do que foi escrito, nenhum nome ou valor. Falha ao registrar nunca atrapalha a resposta.
 */
export type Canal = "mcp" | "painel";
export type ResultadoUso = "ok" | "recusado" | "erro";

export async function registrarUso(banco: Banco, negocioId: string, canal: Canal, acao: string, resultado: ResultadoUso): Promise<void> {
  await banco
    .query("insert into uso (negocio_id, canal, acao, resultado) values ($1, $2, $3, $4)", [negocioId, canal, acao.slice(0, 60), resultado])
    .catch(() => {});
}

/** Resultado de uma ferramenta MCP: recusa é o "NADA FOI ANOTADO"; erro é isError. */
export function resultadoFerramenta(r: unknown): ResultadoUso {
  const x = r as { isError?: boolean; content?: { text?: string }[] } | undefined;
  if (x?.isError) return "erro";
  return x?.content?.[0]?.text?.startsWith("NADA FOI ANOTADO") ? "recusado" : "ok";
}

/** Resultado de uma chamada da API do painel pelo status HTTP. */
export const resultadoHttp = (status: number): ResultadoUso => (status < 400 ? "ok" : status >= 500 ? "erro" : "recusado");
