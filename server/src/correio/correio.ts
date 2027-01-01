import type { BuscarHttp } from "../whatsapp/mensageiro.js";

/** Um e-mail para uma pessoa. `chave` evita o envio em dobro do mesmo e-mail. */
export interface CartaEmail {
  para: string;
  assunto: string;
  texto: string;
  html: string;
  chave: string;
}

/** O que o resto do sistema precisa do e-mail. Nos testes entra um falso que só anota (CorreioFalso). */
export interface Correio {
  enviarCarta(carta: CartaEmail): Promise<void>;
}

/** Recusa do Resend, com o status HTTP (ex.: 403 com o domínio do remetente não verificado). */
export class ErroCorreio extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface OpcoesResend {
  chaveApi: string;
  /** Ex.: "Caderninho <entrar@seudominio.com.br>"; o domínio precisa estar verificado no Resend. */
  remetente: string;
  fetch?: BuscarHttp;
}

/**
 * E-mail de verdade, pela API do Resend (https://resend.com/docs/api-reference/emails/send-email).
 *
 *   const correio = new CorreioResend({ chaveApi: cfg.RESEND_API_KEY, remetente: cfg.EMAIL_REMETENTE });
 */
export class CorreioResend implements Correio {
  constructor(private readonly opts: OpcoesResend) {}

  async enviarCarta(carta: CartaEmail): Promise<void> {
    const buscar: BuscarHttp = this.opts.fetch ?? fetch;
    const r = await buscar("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.opts.chaveApi}`,
        "Content-Type": "application/json",
        "Idempotency-Key": carta.chave,
        "User-Agent": "caderninho/1.0", // o Resend recusa pedidos sem User-Agent
      },
      body: JSON.stringify({
        from: this.opts.remetente,
        to: [carta.para],
        subject: carta.assunto,
        text: carta.texto,
        html: carta.html,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (r.ok) return;
    const json = (await r.json().catch(() => ({}))) as { message?: string };
    throw new ErroCorreio(`Resend ${r.status}: ${json.message ?? r.statusText}`, r.status);
  }
}
