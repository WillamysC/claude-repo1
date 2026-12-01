import type { Banco } from "./db/banco.js";
import { garantirNegocio } from "./dominio/negocio.js";
import { concluir, registrarSaida, type MensagemFila, type Processador } from "./fila.js";
import type { Log } from "./log.js";
import type { Mensageiro } from "./whatsapp/mensageiro.js";
import { numeroPermitido } from "./whatsapp/webhook.js";

export interface DepsProcessador {
  banco: Banco;
  whatsapp: Mensageiro;
  numerosPermitidos: Set<string>;
  log?: Log;
}

export const TEXTO_BOAS_VINDAS =
  "Oi! Eu sou o Caderninho 📒\n" +
  "Vou anotar suas vendas, o fiado e os pagamentos, do jeito que você já escreve aqui.\n\n" +
  "Ainda estou aprendendo: por enquanto só confirmo que recebi. Logo você vai poder mandar coisas como:\n" +
  "• _Ana levou 3 dudu de morango, fiado_\n" +
  "• _Josué pagou 20_\n" +
  "• _Quem tá devendo?_";

/**
 * Resposta da fase 0: boas-vindas na primeira conversa; depois, só confirma o que chegou.
 *
 *   respostaFase0({ tipo: "audio", ... }, false) // "Recebi seu áudio 🎙️ ..."
 */
export function respostaFase0(m: Pick<MensagemFila, "tipo" | "conteudo">, primeiraConversa: boolean): string {
  if (primeiraConversa) return TEXTO_BOAS_VINDAS;
  if (m.tipo === "texto") return `Recebi: "${(m.conteudo ?? "").slice(0, 300)}" ✍️\nAinda não sei anotar sozinho, mas já guardei.`;
  if (m.tipo === "audio") return "Recebi seu áudio 🎙️ Ainda não sei ouvir, mas logo vou entender áudios também.";
  return "Por enquanto eu entendo só texto. 🙂";
}

/**
 * "Primeira conversa" = o robô ainda não conseguiu responder nada. Assim, se o envio da
 * boas-vindas falhar e a mensagem for tentada de novo, a boas-vindas não se perde.
 */
async function jaRespondeu(banco: Banco, negocioId: string): Promise<boolean> {
  const r = await banco.query("select 1 from mensagem where negocio_id = $1 and direcao = 'saida' limit 1", [negocioId]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Fase 0 do plano: confirma que a mensagem chegou e cria o negócio na primeira conversa.
 * A interpretação com o Claude (fase 1) entra aqui, no lugar do eco.
 *
 *   const trabalhador = new Trabalhador(banco, criarProcessador({ banco, whatsapp, numerosPermitidos }));
 */
export function criarProcessador(d: DepsProcessador): Processador {
  return async function processar(m: MensagemFila): Promise<void> {
    if (!numeroPermitido(m.wa_de, d.numerosPermitidos)) {
      // Piloto fechado: não responde quem não está na lista (nem gasta mensagem).
      d.log?.("mensagem de número fora da lista ignorada", { numero: `${m.wa_de.slice(0, 4)}…` });
      await concluir(d.banco, m.id, "ignorada");
      return;
    }
    const { negocio } = await garantirNegocio(d.banco, m.wa_de);
    const resposta = respostaFase0(m, !(await jaRespondeu(d.banco, negocio.id)));
    d.whatsapp.marcarLida(m.wa_message_id).catch((e: unknown) => d.log?.("não consegui marcar como lida", { erro: e }));
    const id = await d.whatsapp.enviarTexto(m.wa_de, resposta);
    await registrarSaida(d.banco, m.wa_de, resposta, id, negocio.id);
    await concluir(d.banco, m.id, "feita", { negocioId: negocio.id });
  };
}
