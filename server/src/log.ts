/**
 * Log estruturado: uma linha JSON por evento, para a hospedagem filtrar e contar.
 * Saída de terminal para pessoas (scripts de linha de comando) continua em texto simples, sem passar por aqui.
 */

/** Campos aceitos no log. Explícitos para o log não virar depósito de qualquer coisa. */
export interface CamposLog {
  erro?: unknown;
  metodo?: string;
  caminho?: string;
  status?: number;
  duracaoMs?: number;
  agente?: string;
  quantidade?: number;
  numero?: string;
  waMessageId?: string;
  desfecho?: string;
  porta?: number;
}

export type Log = (mensagem: string, campos?: CamposLog) => void;

/** Onde as linhas são escritas (process.stdout em produção; um falso nos testes). */
export interface SaidaLog {
  write(linha: string): unknown;
}

interface ErroSerializado {
  nome: string;
  mensagem: string;
  pilha?: string;
}

/**
 * Erros viram objeto simples (JSON.stringify de um Error dá "{}").
 *
 *   serializarErro(new Error("x")) // { nome: "Error", mensagem: "x", pilha: "..." }
 */
export function serializarErro(e: unknown): ErroSerializado {
  if (e instanceof Error) return { nome: e.name, mensagem: e.message, pilha: e.stack };
  return { nome: "valor", mensagem: String(e) };
}

/**
 * Log que escreve JSON por linha. Com `erro`, o nível é "erro"; sem, "info".
 *
 *   const log = criarLogJson();
 *   log("ouvindo", { porta: 3000 }); // {"hora":"...","nivel":"info","mensagem":"ouvindo","porta":3000}
 */
export function criarLogJson(saida: SaidaLog = process.stdout, agora: () => Date = () => new Date()): Log {
  return (mensagem, campos = {}) => {
    const { erro, ...resto } = campos;
    const linha = {
      hora: agora().toISOString(),
      nivel: erro === undefined ? "info" : "erro",
      mensagem,
      ...resto,
      ...(erro === undefined ? {} : { erro: serializarErro(erro) }),
    };
    saida.write(JSON.stringify(linha) + "\n");
  };
}
