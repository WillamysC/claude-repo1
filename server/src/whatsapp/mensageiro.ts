/** O que o resto do sistema precisa do WhatsApp. Nos testes entra um falso que só anota. */
export interface Mensageiro {
  /** Envia texto e devolve o id da mensagem criada pela Meta. */
  enviarTexto(para: string, texto: string): Promise<string | undefined>;
  /** Marca como lida (dois tiques azuis), para ela ver que chegou. */
  marcarLida(waMessageId: string): Promise<void>;
}

/** Erro da Cloud API, com o status HTTP para decidir se vale tentar de novo. */
export class ErroWhatsApp extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly corpo: unknown,
  ) {
    super(message);
  }
  /** 429 e 5xx valem nova tentativa; o resto (token vencido, número fora da janela) não. */
  get temporario(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

/** Limite de texto da Cloud API. */
export const MAX_TEXTO = 4096;

/** Só o que lemos da resposta da Graph API; o resto é ignorado. */
interface RespostaGraph {
  messages?: { id?: string }[];
  error?: { message?: string };
}

/** Parte de fetch que o mensageiro usa (injetada; nos testes entra um falso). */
export type BuscarHttp = (url: string, init: RequestInit) => Promise<Response>;

export interface OpcoesCloudApi {
  token: string;
  phoneNumberId: string;
  versao: string;
  fetch?: BuscarHttp;
}

/**
 * Mensageiro de verdade, pela WhatsApp Cloud API (Graph API da Meta).
 *
 *   const whatsapp = new MensageiroCloudApi({ token, phoneNumberId, versao: "v21.0" });
 */
export class MensageiroCloudApi implements Mensageiro {
  constructor(private readonly opts: OpcoesCloudApi) {}

  private async post(corpo: object): Promise<RespostaGraph> {
    const f: BuscarHttp = this.opts.fetch ?? fetch;
    const r = await f(`https://graph.facebook.com/${this.opts.versao}/${this.opts.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.opts.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await r.json().catch(() => ({}))) as RespostaGraph;
    if (!r.ok) {
      const msg = json.error?.message ?? r.statusText;
      throw new ErroWhatsApp(`Cloud API ${r.status}: ${msg}`, r.status, json);
    }
    return json;
  }

  async enviarTexto(para: string, texto: string): Promise<string | undefined> {
    const body = texto.length > MAX_TEXTO ? texto.slice(0, MAX_TEXTO - 1) + "…" : texto;
    const r = await this.post({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: para,
      type: "text",
      text: { preview_url: false, body },
    });
    return r.messages?.[0]?.id;
  }

  async marcarLida(waMessageId: string): Promise<void> {
    await this.post({ messaging_product: "whatsapp", status: "read", message_id: waMessageId });
  }
}
