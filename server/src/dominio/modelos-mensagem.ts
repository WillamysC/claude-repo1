/** Textos do WhatsApp que a dona pode editar na tela Ajustes. Os campos entre chaves são preenchidos pelo servidor. */

/** Um texto editável: o padrão e os campos que ele aceita. */
export interface ModeloMensagem<Campo extends string = string> {
  campos: readonly Campo[];
  padrao: string;
}

export const MODELO_COBRANCA: ModeloMensagem<"nome" | "negocio" | "itens" | "valor" | "pix"> = {
  campos: ["nome", "negocio", "itens", "valor", "pix"],
  padrao: [
    "Oi, {nome}! Tudo bem? 😊",
    "Passando pra lembrar do que ficou anotado aqui no {negocio}:",
    "{itens}",
    "Total em aberto: *{valor}*",
    "",
    "{pix}",
    "",
    "Qualquer coisa me chama. Obrigado(a)!",
  ].join("\n"),
};

export const MODELO_COMPROVANTE: ModeloMensagem<"nome" | "negocio" | "data" | "itens" | "total" | "situacao"> = {
  campos: ["nome", "negocio", "data", "itens", "total", "situacao"],
  padrao: [
    "Oi, {nome}! Anotei sua compra de {data}:",
    "{itens}",
    "Total: *{total}*",
    "{situacao}",
    "",
    "Obrigado(a) pela preferência! — {negocio}",
  ].join("\n"),
};

const CAMPO = /\{([^{}]*)\}/g;

/**
 * Campos entre chaves que o modelo não aceita (erro de digitação sairia na mensagem da cliente).
 *
 *   camposDesconhecidos("Oi, {nmoe}!", MODELO_COBRANCA) // ["{nmoe}"]
 */
export function camposDesconhecidos(texto: string, modelo: ModeloMensagem): string[] {
  return [...texto.matchAll(CAMPO)].filter(([, nome]) => !modelo.campos.includes(nome!)).map(([campo]) => campo);
}

/**
 * Preenche o texto da dona (ou o padrão). Troca tudo numa passada só, para um nome com "{pix}" ou "$&" sair como foi
 * escrito. Campo vazio (sem Pix, por exemplo) não deixa um buraco de linhas em branco.
 *
 *   preencherModelo(MODELO_COBRANCA, "Oi, {nome}!", { nome: "Ana", negocio: "", itens: "", valor: "", pix: "" }) // "Oi, Ana!"
 */
export function preencherModelo<Campo extends string>(
  modelo: ModeloMensagem<Campo>,
  textoDaDona: string | null | undefined,
  valores: Record<Campo, string>,
): string {
  const porCampo = new Map<string, string>(modelo.campos.map((c) => [c, valores[c]]));
  return (textoDaDona ?? modelo.padrao)
    .replace(CAMPO, (campo, nome: string) => porCampo.get(nome) ?? campo)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * O que vai para o banco: null quando é o texto padrão ou vazio, para quem não mexeu acompanhar as melhorias do padrão.
 *
 *   modeloParaGravar(MODELO_COBRANCA.padrao, MODELO_COBRANCA) // null
 */
export function modeloParaGravar(texto: string, modelo: ModeloMensagem): string | null {
  const t = texto.replace(/\r\n/g, "\n").trim();
  return !t || t === modelo.padrao ? null : t;
}
