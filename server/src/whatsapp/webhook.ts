import { z } from "zod";

/**
 * Formato do webhook da WhatsApp Cloud API (campo "messages").
 * Só validamos o que usamos; o resto passa sem quebrar, porque a Meta acrescenta campos com o tempo.
 */
const MensagemWa = z
  .object({
    from: z.string(),
    id: z.string(),
    timestamp: z.string(),
    type: z.string(),
    text: z.object({ body: z.string() }).optional(),
    audio: z.object({ id: z.string(), mime_type: z.string().optional(), voice: z.boolean().optional() }).optional(),
    interactive: z
      .object({
        type: z.string(),
        button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
        list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      })
      .optional(),
    button: z.object({ text: z.string(), payload: z.string().optional() }).optional(),
  })
  .passthrough();

const PayloadWebhook = z
  .object({
    object: z.string(),
    entry: z.array(
      z
        .object({
          changes: z.array(
            z
              .object({
                field: z.string(),
                value: z
                  .object({
                    metadata: z.object({ phone_number_id: z.string() }).passthrough().optional(),
                    contacts: z
                      .array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() }).passthrough())
                      .optional(),
                    messages: z.array(MensagemWa).optional(),
                  })
                  .passthrough(),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export type TipoMensagem = "texto" | "audio" | "botao" | "outro";

export interface MensagemRecebida {
  waMessageId: string;
  de: string; // wa_id de quem mandou (só dígitos)
  nomePerfil?: string;
  tipo: TipoMensagem;
  conteudo?: string; // texto, ou id do botão/lista
  midiaId?: string; // áudio
  recebidaEm: Date;
}

export type MensagemWa = z.infer<typeof MensagemWa>;
type ValorMudanca = z.infer<typeof PayloadWebhook>["entry"][number]["changes"][number]["value"];
export type BaseMensagem = Pick<MensagemRecebida, "waMessageId" | "de" | "nomePerfil" | "recebidaEm">;

/**
 * Extrai as mensagens do payload que são para o nosso número. Status de entrega e afins são ignorados.
 *
 *   const msgs = extrairMensagens(JSON.parse(corpo), cfg.phoneNumberId);
 */
export function extrairMensagens(json: unknown, phoneNumberId: string): MensagemRecebida[] {
  const r = PayloadWebhook.safeParse(json);
  if (!r.success || r.data.object !== "whatsapp_business_account") return [];
  return r.data.entry
    .flatMap((entry) => entry.changes)
    .filter((ch) => ch.field === "messages" && (!ch.value.metadata || ch.value.metadata.phone_number_id === phoneNumberId))
    .flatMap((ch) => (ch.value.messages ?? []).map((m) => converterMensagem(m, baseDaMensagem(m, ch.value))));
}

function baseDaMensagem(m: MensagemWa, v: ValorMudanca): BaseMensagem {
  const nome = v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name;
  return { waMessageId: m.id, de: m.from.replace(/\D/g, ""), nomePerfil: nome, recebidaEm: new Date(Number(m.timestamp) * 1000) };
}

/**
 * Uma mensagem da Meta no nosso formato: texto, áudio, botão ou "outro" (figurinha, foto...).
 *
 *   converterMensagem({ type: "text", text: { body: "oi" }, ... }, base) // { tipo: "texto", conteudo: "oi", ... }
 */
export function converterMensagem(m: MensagemWa, base: BaseMensagem): MensagemRecebida {
  if (m.type === "text" && m.text) return { ...base, tipo: "texto", conteudo: m.text.body };
  if (m.type === "audio" && m.audio) return { ...base, tipo: "audio", midiaId: m.audio.id };
  if (m.type === "interactive" && m.interactive) {
    const resp = m.interactive.button_reply ?? m.interactive.list_reply;
    return { ...base, tipo: "botao", conteudo: resp?.id ?? resp?.title };
  }
  if (m.type === "button" && m.button) return { ...base, tipo: "botao", conteudo: m.button.payload ?? m.button.text };
  return { ...base, tipo: "outro" };
}

/**
 * Celulares brasileiros às vezes chegam do WhatsApp sem o nono dígito (55 81 9999-1234 → 558199991234).
 * Devolve as duas formas para comparar com a lista de números permitidos.
 *
 *   variantesNumeroBR("5581999991234") // ["5581999991234", "558199991234"]
 */
export function variantesNumeroBR(numero: string): string[] {
  const d = numero.replace(/\D/g, "");
  const m13 = d.match(/^55(\d{2})9(\d{8})$/);
  if (m13) return [d, `55${m13[1]}${m13[2]}`];
  const m12 = d.match(/^55(\d{2})([6-9]\d{7})$/);
  if (m12) return [d, `55${m12[1]}9${m12[2]}`];
  return [d];
}

/**
 * O número (com ou sem o nono dígito) está na lista do piloto?
 *
 *   numeroPermitido("558199991234", new Set(["5581999991234"])) // true
 */
export function numeroPermitido(numero: string, permitidos: Set<string>): boolean {
  return variantesNumeroBR(numero).some((v) => permitidos.has(v));
}
