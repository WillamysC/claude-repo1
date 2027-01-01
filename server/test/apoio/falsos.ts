/** Falsos nomeados para o I/O externo (WhatsApp, saída do log, HTTP). Nada de stub inline nos testes. */
import { ErroCorreio, type CartaEmail, type Correio } from "../../src/correio/correio.js";
import type { SaidaLog } from "../../src/log.js";
import { ErroWhatsApp, type BuscarHttp, type Mensageiro } from "../../src/whatsapp/mensageiro.js";

/** WhatsApp que só anota o que enviaria. `falharProximas` simula a Cloud API fora do ar (503). */
export class WhatsAppFalso implements Mensageiro {
  enviadas: { para: string; texto: string }[] = [];
  lidas: string[] = [];
  falharProximas = 0;

  async enviarTexto(para: string, texto: string): Promise<string> {
    if (this.falharProximas > 0) {
      this.falharProximas--;
      throw new ErroWhatsApp("Cloud API 503: indisponível", 503, {});
    }
    this.enviadas.push({ para, texto });
    return `wamid.saida.${this.enviadas.length}`;
  }

  async marcarLida(id: string): Promise<void> {
    this.lidas.push(id);
  }
}

/** Saída de log que guarda as linhas JSON já interpretadas. */
export class SaidaLogFalsa implements SaidaLog {
  linhas: string[] = [];

  write(linha: string): boolean {
    this.linhas.push(linha);
    return true;
  }

  get objetos(): Record<string, unknown>[] {
    return this.linhas.map((l) => JSON.parse(l) as Record<string, unknown>);
  }
}

/** Graph API falsa: responde sempre o mesmo status e corpo, e guarda os pedidos. */
export class GraphApiFalsa {
  pedidos: { url: string; corpo: unknown }[] = [];

  constructor(
    private readonly status: number,
    private readonly corpo: unknown,
  ) {}

  readonly fetch: BuscarHttp = async (url, init) => {
    this.pedidos.push({ url, corpo: JSON.parse(String(init.body)) as unknown });
    return new Response(JSON.stringify(this.corpo), { status: this.status, headers: { "content-type": "application/json" } });
  };
}

/** E-mail que só anota o que enviaria. `falhar` simula o Resend recusando. */
export class CorreioFalso implements Correio {
  cartas: CartaEmail[] = [];
  falhar = false;

  async enviarCarta(carta: CartaEmail): Promise<void> {
    if (this.falhar) throw new ErroCorreio("Resend 403: domínio não verificado", 403);
    this.cartas.push(carta);
  }

  /** Código da última carta. */
  get ultimoCodigo(): string {
    return /\d{6}/.exec(this.cartas.at(-1)?.assunto ?? "")?.[0] ?? "";
  }
}

/** Navegador mínimo: guarda o cookie e manda Origin, como o de verdade. */
export class NavegadorFalso {
  cookie = "";

  constructor(
    private readonly app: { request(url: string, init?: RequestInit): Response | Promise<Response> },
    readonly origem: string,
  ) {}

  async pedir(metodo: string, caminho: string, corpo?: unknown, origem: string | null = this.origem): Promise<Response> {
    const headers: Record<string, string> = { cookie: this.cookie, "content-type": "application/json" };
    if (metodo !== "GET" && origem) headers.origin = origem;
    const body = corpo === undefined ? undefined : JSON.stringify(corpo);
    const r = await this.app.request(caminho, { method: metodo, headers, body });
    const novo = r.headers.get("set-cookie");
    if (novo) this.cookie = novo.split(";")[0]!;
    return r;
  }

  async json(metodo: string, caminho: string, corpo?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    const r = await this.pedir(metodo, caminho, corpo);
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  }

  /** Entra com o e-mail, lendo o código no correio falso. */
  async entrar(email: string, correio: CorreioFalso): Promise<void> {
    const { json } = await this.json("POST", "/api/entrar/codigo", { email });
    const r = await this.pedir("POST", "/api/entrar/confirmar", { pedidoId: json.pedidoId, codigo: correio.ultimoCodigo });
    if (r.status !== 200) throw new Error(`login de ${email} falhou (recebi ${r.status}; esperado 200)`);
  }
}
