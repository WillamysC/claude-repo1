import type { Centavos } from "./dinheiro.js";

/**
 * Pix "copia e cola" estático (BR Code, padrão EMV do Banco Central), gerado sem banco nem intermediário.
 * Campos: 00 formato · 26 conta (GUI + chave) · 52 categoria · 53 moeda (986 = BRL) · 54 valor
 *         58 país · 59 nome · 60 cidade · 62 dados adicionais (05 = txid) · 63 CRC16.
 */
export interface DadosPix {
  chave: string;
  nome: string;
  cidade: string;
  valorCentavos?: Centavos;
  /** Identificador que aparece no extrato de quem recebe. Até 25 letras/números. */
  txid?: string;
}

/** Campo EMV: id (2 dígitos) + tamanho (2 dígitos) + valor. */
function campoEmv(id: string, valor: string): string {
  if (valor.length > 99) throw new Error(`Campo ${id} do Pix com ${valor.length} caracteres (máximo 99): "${valor.slice(0, 30)}…"`);
  return id + String(valor.length).padStart(2, "0") + valor;
}

/** Tira acentos e caracteres fora do padrão; o BR Code aceita só ASCII. */
function limparParaBrCode(s: string, max: number): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 .\-@]/g, "")
    .trim()
    .slice(0, max);
}

/**
 * CRC16-CCITT (polinômio 0x1021, início 0xFFFF), em 4 dígitos hexadecimais maiúsculos.
 *
 *   crc16("123456789") // "29B1"
 */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(texto, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Monta o "copia e cola" completo, com CRC no fim.
 *
 *   pixCopiaECola({ chave: "dudus@exemplo.com", nome: "Maria", cidade: "Recife", valorCentavos: 1950 })
 */
export function pixCopiaECola(d: DadosPix): string {
  const chave = d.chave.trim();
  if (!chave) throw new Error(`Chave Pix vazia (recebi "${d.chave}"; esperado CPF, CNPJ, celular, e-mail ou chave aleatória)`);
  const p = cabecalhoPix(chave) + campoValor(d.valorCentavos) + rodapePix(d) + "6304";
  return p + crc16(p);
}

function cabecalhoPix(chave: string): string {
  return (
    campoEmv("00", "01") +
    campoEmv("26", campoEmv("00", "br.gov.bcb.pix") + campoEmv("01", chave)) +
    campoEmv("52", "0000") +
    campoEmv("53", "986")
  );
}

const campoValor = (centavos?: Centavos): string =>
  centavos !== undefined && centavos > 0 ? campoEmv("54", (centavos / 100).toFixed(2)) : "";

function rodapePix(d: DadosPix): string {
  const nome = limparParaBrCode(d.nome, 25) || "RECEBEDOR";
  const cidade = limparParaBrCode(d.cidade, 15) || "BRASIL";
  const txid = (d.txid ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  return campoEmv("58", "BR") + campoEmv("59", nome) + campoEmv("60", cidade) + campoEmv("62", campoEmv("05", txid));
}
