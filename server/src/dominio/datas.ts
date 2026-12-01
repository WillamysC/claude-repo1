/** Datas do caderno: sempre texto AAAA-MM-DD no fuso do negócio, para não cair no dia errado à meia-noite UTC. */

const MS_POR_DIA = 86_400_000;

export const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/**
 * Data de hoje (AAAA-MM-DD) no fuso do negócio.
 *
 *   hojeEm("America/Recife") // "2026-11-21"
 */
export function hojeEm(fuso: string, agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

/**
 * Dias corridos entre duas datas AAAA-MM-DD.
 *
 *   diasEntre("2026-11-01", "2026-11-21") // 20
 */
export function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(ate) - Date.parse(de)) / MS_POR_DIA);
}

/**
 * Véspera de uma data AAAA-MM-DD.
 *
 *   diaAnterior("2026-03-01") // "2026-02-28"
 */
export function diaAnterior(iso: string): string {
  // Meio-dia UTC: longe da virada do dia em qualquer fuso.
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * "2026-11-21" → "21/11/2026".
 *
 *   dataBR("2026-11-21") // "21/11/2026"
 */
export function dataBR(iso: string): string {
  return iso.split("-").reverse().join("/");
}

/**
 * "2026-11-21" → "21/11".
 *
 *   dataCurta("2026-11-21") // "21/11"
 */
export function dataCurta(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/**
 * Valida AAAA-MM-DD de verdade (formato e calendário).
 *
 *   ehDataIso("2026-02-30") // false
 */
export function ehDataIso(texto: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const d = new Date(`${texto}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
}
