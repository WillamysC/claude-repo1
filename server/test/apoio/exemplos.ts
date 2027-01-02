/** Objetos de exemplo para testes de unidade (sem banco). Cada fábrica aceita só o que o teste quer mudar. */
import type { Produto } from "../../src/dominio/catalogo.js";
import type { Cliente } from "../../src/dominio/clientes.js";
import type { Lancamento } from "../../src/dominio/livro.js";
import type { Negocio } from "../../src/dominio/negocio.js";

export function exemploCliente(extra: Partial<Cliente> = {}): Cliente {
  return {
    id: "c1",
    negocio_id: "n1",
    nome: "Ana Paula",
    apelidos: [],
    telefone: null,
    limite_centavos: null,
    endereco: null,
    observacao: null,
    ...extra,
  };
}

export function exemploNegocio(extra: Partial<Negocio> = {}): Negocio {
  return {
    id: "n1",
    wa_id_dono: "",
    nome: "Dudus da Vila",
    pix_chave: null,
    pix_nome: null,
    pix_cidade: null,
    fuso: "America/Recife",
    meta_lucro_centavos: null,
    situacao: "ativo",
    equipe_liberada: false,
    dias_cobrar: 7,
    modelo_cobranca: null,
    modelo_comprovante: null,
    ...extra,
  };
}

export function exemploProduto(extra: Partial<Produto> = {}): Produto {
  return { id: "p1", nome: "Dudu de morango", apelidos: [], preco_centavos: 250, custo_centavos: 85, ...extra };
}

export function exemploLancamento(extra: Partial<Lancamento> = {}): Lancamento {
  return {
    id: "l1",
    negocio_id: "n1",
    cliente_id: "c1",
    tipo: "compra",
    valor_centavos: 750,
    total_centavos: 750,
    pago_na_hora_centavos: 0,
    itens: [{ nome: "dudu", qtd: 3, precoCentavos: 250 }],
    forma: null,
    ocorreu_em: "2026-11-12",
    estorna_id: null,
    autor_id: null,
    criado_em: new Date("2026-11-12T12:00:00Z"),
    ...extra,
  };
}

/** Bytes com a assinatura de um PNG (o servidor confere só o começo; a imagem em si não abre). */
export function exemploPng(miolo = "logo"): Buffer {
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(miolo)]);
}
