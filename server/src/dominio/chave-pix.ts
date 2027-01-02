import { normalizarTelefone } from "./clientes.js";

/** Chave pronta para o BR Code, ou o motivo para perguntar de novo. */
export type ChavePix = { ok: true; chave: string } | { ok: false; erro: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALEATORIA = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CPF_PONTUADO = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;
const CARA_DE_TELEFONE = /^\+|^\(|^\d{2}\s/;
const ESPERADO = "CPF, CNPJ, celular com DDD, e-mail ou chave aleatória";

/**
 * Confere os dois dígitos finais do CPF (11 números, sem pontuação).
 *
 *   cpfValido("52998224725") // true
 */
export function cpfValido(d: string): boolean {
  if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const digito = (tamanho: number): number => {
    const soma = [...d.slice(0, tamanho)].reduce((t, n, i) => t + Number(n) * (tamanho + 1 - i), 0);
    return ((soma * 10) % 11) % 10;
  };
  return digito(9) === Number(d[9]) && digito(10) === Number(d[10]);
}

const recusar = (recebida: string): ChavePix => ({ ok: false, erro: `Chave Pix inválida (recebi "${recebida}"; esperado ${ESPERADO}).` });

function chaveTelefone(s: string): ChavePix {
  const fone = normalizarTelefone(s);
  return fone?.startsWith("55") ? { ok: true, chave: `+${fone}` } : recusar(s);
}

/** 11 números servem para CPF e para celular: só decide quando um dos dois não cabe. */
function chaveDeOnzeNumeros(s: string, numeros: string): ChavePix {
  const celular = /^[1-9]{2}9/.test(numeros);
  const cpf = cpfValido(numeros);
  if (cpf && celular && !CPF_PONTUADO.test(s))
    return { ok: false, erro: `"${s}" pode ser CPF ou celular. Escreva o CPF com pontos (000.000.000-00) ou o celular com +55.` };
  if (cpf) return { ok: true, chave: numeros };
  return celular && !CPF_PONTUADO.test(s) ? chaveTelefone(s) : recusar(s);
}

/**
 * Chave Pix como a dona digita → como o banco espera. O BR Code leva a chave ao pé da letra: um celular sem +55
 * ou um CPF com pontos gera um Pix que o banco da cliente recusa.
 *
 *   normalizarChavePix("(81) 99999-1234") // { ok: true, chave: "+5581999991234" }
 */
export function normalizarChavePix(digitada: string): ChavePix {
  const s = digitada.trim();
  if (EMAIL.test(s) || ALEATORIA.test(s)) return { ok: true, chave: s.toLowerCase() };
  if (!/^[\d\s().+/-]+$/.test(s)) return recusar(s);
  if (CARA_DE_TELEFONE.test(s)) return chaveTelefone(s);
  const numeros = s.replace(/\D/g, "");
  if (numeros.length === 14) return { ok: true, chave: numeros };
  return numeros.length === 11 ? chaveDeOnzeNumeros(s, numeros) : recusar(s);
}
