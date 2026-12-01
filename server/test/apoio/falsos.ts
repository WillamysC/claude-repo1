/** Falsos nomeados para o I/O externo (WhatsApp, saída do log, HTTP). Nada de stub inline nos testes. */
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
