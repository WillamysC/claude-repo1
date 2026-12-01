import type { Conexao } from "./db/banco.js";

/**
 * Registro de uso para medir o piloto. Guarda só: negócio, canal, ação, resultado e horário.
 * Nada do que foi escrito, nenhum nome ou valor. Falha ao registrar nunca atrapalha a resposta.
 */
export type Canal = "mcp" | "painel";
export type ResultadoUso = "ok" | "recusado" | "erro";

/** Onde e de quem registrar: o mesmo para todas as ações de uma requisição. */
export interface AlvoDoUso {
  banco: Conexao;
  negocioId: string;
  canal: Canal;
}

/**
 * Grava uma linha de uso; erro ao gravar é engolido de propósito (medir não pode derrubar a venda).
 *
 *   await registrarUso(banco, neg.id, "mcp", "registrar_venda", "ok");
 */
export async function registrarUso(banco: Conexao, negocioId: string, canal: Canal, acao: string, resultado: ResultadoUso): Promise<void> {
  await banco
    .query("insert into uso (negocio_id, canal, acao, resultado) values ($1, $2, $3, $4)", [negocioId, canal, acao.slice(0, 60), resultado])
    .catch(() => {});
}

/**
 * Roda a ação e registra o resultado (exceção conta como "erro" e é relançada).
 *
 *   return medirUso(alvo, "POST /vendas", () => fn(c, neg), (r) => resultadoHttp(r.status));
 */
export async function medirUso<T>(
  alvo: AlvoDoUso,
  acao: string,
  executar: () => Promise<T>,
  classificar: (r: T) => ResultadoUso,
): Promise<T> {
  try {
    const r = await executar();
    await registrarUso(alvo.banco, alvo.negocioId, alvo.canal, acao, classificar(r));
    return r;
  } catch (e) {
    await registrarUso(alvo.banco, alvo.negocioId, alvo.canal, acao, "erro");
    throw e;
  }
}

/**
 * Resultado de uma ferramenta MCP: recusa é o "NADA FOI ANOTADO"; erro é isError.
 * Recebe unknown porque o SDK devolve o retorno do callback sem tipo.
 *
 *   resultadoFerramenta(naoAnotado("Informe o valor.")) // "recusado"
 */
export function resultadoFerramenta(r: unknown): ResultadoUso {
  const x = r as { isError?: boolean; content?: { text?: string }[] } | undefined;
  if (x?.isError) return "erro";
  return x?.content?.[0]?.text?.startsWith("NADA FOI ANOTADO") ? "recusado" : "ok";
}

/**
 * Resultado de uma chamada da API do painel pelo status HTTP.
 *
 *   resultadoHttp(422) // "recusado"
 */
export function resultadoHttp(status: number): ResultadoUso {
  if (status < 400) return "ok";
  return status >= 500 ? "erro" : "recusado";
}
