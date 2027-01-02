/** Texto da cobrança que a dona pode editar na tela Ajustes. Os campos entre chaves são preenchidos pelo servidor. */

export const CAMPOS_COBRANCA = ["nome", "negocio", "itens", "valor", "pix"] as const;
export type CampoCobranca = (typeof CAMPOS_COBRANCA)[number];

export const MODELO_COBRANCA_PADRAO = [
  "Oi, {nome}! Tudo bem? 😊",
  "Passando pra lembrar do que ficou anotado aqui no {negocio}:",
  "{itens}",
  "Total em aberto: *{valor}*",
  "",
  "{pix}",
  "",
  "Qualquer coisa me chama. Obrigado(a)!",
].join("\n");

const ehCampo = (nome: string): nome is CampoCobranca => (CAMPOS_COBRANCA as readonly string[]).includes(nome);

/**
 * Campos entre chaves que não existem (erro de digitação sairia na mensagem da cliente).
 *
 *   camposDesconhecidos("Oi, {nmoe}!") // ["{nmoe}"]
 */
export function camposDesconhecidos(modelo: string): string[] {
  return [...modelo.matchAll(/\{([^{}]*)\}/g)].filter(([, nome]) => !ehCampo(nome!)).map(([campo]) => campo);
}

/**
 * Preenche o modelo. Troca tudo numa passada só, para um nome com "{pix}" ou "$&" sair como foi escrito.
 * Campo vazio (sem Pix, por exemplo) não deixa um buraco de linhas em branco.
 *
 *   preencherCobranca("Oi, {nome}!", { nome: "Ana", negocio: "", itens: "", valor: "", pix: "" }) // "Oi, Ana!"
 */
export function preencherCobranca(modelo: string, valores: Record<CampoCobranca, string>): string {
  return modelo
    .replace(/\{([^{}]*)\}/g, (campo, nome: string) => (ehCampo(nome) ? valores[nome] : campo))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * O que vai para o banco: null quando é o texto padrão ou vazio, para quem não mexeu acompanhar as melhorias do padrão.
 *
 *   modeloParaGravar(MODELO_COBRANCA_PADRAO) // null
 */
export function modeloParaGravar(texto: string): string | null {
  const t = texto.replace(/\r\n/g, "\n").trim();
  return !t || t === MODELO_COBRANCA_PADRAO ? null : t;
}
