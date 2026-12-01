/** Todo dinheiro no sistema é centavos inteiros. Nunca float para guardar valor. */
export type Centavos = number;

const FORMATO_BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/**
 * 1950 → "R$ 19,50" (com espaço comum, que fica melhor no WhatsApp que o espaço fixo do Intl).
 *
 *   brl(159681) // "R$ 1.596,81"
 */
export function brl(centavos: Centavos): string {
  return FORMATO_BRL.format(centavos / 100).replace(/\u00a0/g, " ");
}

/**
 * Lê valor em reais escrito do jeito brasileiro: "10", "10,5", "R$ 1.234,56", "0,85", "3.50".
 * Devolve centavos, ou null se não for um número.
 *
 *   lerReais("R$ 1.234,56") // 123456
 */
export function lerReais(texto: string): Centavos | null {
  const t = texto
    .trim()
    .replace(/^r\$\s*/i, "")
    .replace(/\s/g, "");
  if (!t || !/^-?[\d.,]+$/.test(t)) return null;
  const n = Number(paraNumeroJs(t));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** "1.234,56" → "1234.56"; "1.234" = mil duzentos e trinta e quatro; "3.50" fica como está. */
function paraNumeroJs(t: string): string {
  if (t.includes(",")) return t.replace(/\./g, "").replace(",", ".");
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return t.replace(/\./g, "");
  return t;
}

/**
 * Reais com ponto decimal (como chegam do chat de IA) → centavos.
 *
 *   centavosDeReais(2.5) // 250
 */
export function centavosDeReais(reais: number): Centavos {
  return Math.round(reais * 100);
}

/**
 * Garante que o valor é um inteiro de centavos; lança com o valor recebido se não for.
 *
 *   assertCentavos(250, "preço") // ok; assertCentavos(2.5, "preço") lança
 */
export function assertCentavos(n: number, nome: string): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${nome} precisa ser um número inteiro de centavos (recebi ${n})`);
}
