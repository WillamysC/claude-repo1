import { z } from "zod";

const Esquema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, "Defina DATABASE_URL (ex.: postgres://usuario:senha@host:5432/caderninho)"),
  /** Endereço público do servidor (https://...), usado para mostrar os links de conexão. */
  PUBLIC_URL: z.string().url().optional(),
  /*
   * Robô do WhatsApp (opcional, desligado no piloto atual). Só liga se os quatro estiverem preenchidos.
   * Token de acesso da Cloud API · ID do número (Phone number ID) · chave secreta do app · texto de verificação do webhook.
   */
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  GRAPH_API_VERSION: z.string().default("v21.0"),
  /** Números (só dígitos, com 55) que podem usar o robô no piloto, separados por vírgula. Vazio = ninguém. */
  NUMEROS_PERMITIDOS: z
    .string()
    .default("")
    .transform((s) => new Set(s.split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean))),
  FUSO: z.string().default("America/Recife"),
});

export type Config = z.infer<typeof Esquema>;

export interface ConfigWhatsApp {
  token: string;
  phoneNumberId: string;
  appSecret: string;
  verifyToken: string;
}

/** Devolve a configuração do robô do WhatsApp, ou null se ele estiver desligado. */
export function configWhatsApp(c: Config): ConfigWhatsApp | null {
  const v = [c.WHATSAPP_TOKEN, c.WHATSAPP_PHONE_NUMBER_ID, c.WHATSAPP_APP_SECRET, c.WHATSAPP_VERIFY_TOKEN];
  if (v.every((x) => !x)) return null;
  if (v.some((x) => !x)) throw new Error("Robô do WhatsApp: preencha as quatro variáveis WHATSAPP_* ou deixe todas vazias");
  return { token: c.WHATSAPP_TOKEN!, phoneNumberId: c.WHATSAPP_PHONE_NUMBER_ID!, appSecret: c.WHATSAPP_APP_SECRET!, verifyToken: c.WHATSAPP_VERIFY_TOKEN! };
}

export function lerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = Esquema.safeParse(env);
  if (!r.success) {
    const faltas = r.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Configuração inválida:\n${faltas}`);
  }
  return r.data;
}
