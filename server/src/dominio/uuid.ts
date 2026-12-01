const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confere o formato antes de mandar ao Postgres, que lançaria erro com um uuid malformado.
 *
 *   ehUuid("3f2b...") // true só para 8-4-4-4-12 hexadecimais
 */
export function ehUuid(texto: string): boolean {
  return UUID_RE.test(texto);
}
