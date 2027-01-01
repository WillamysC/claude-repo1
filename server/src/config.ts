import { z } from "zod";

const EsquemaEnv = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, "Defina DATABASE_URL (ex.: postgres://usuario:senha@host:5432/caderninho)"),
  /** Certificado SSL do banco (Supabase), em texto. Vazio no Postgres local. */
  DATABASE_SSL_CA: z.string().optional(),
  /** Endereço público do servidor (https://...), usado para mostrar os links de conexão. */
  PUBLIC_URL: z.string().url().optional(),
  /*
   * Login por e-mail e OAuth (opcional). Só liga com as duas variáveis preenchidas; exige também PUBLIC_URL.
   * Chave da API do Resend · remetente, num domínio verificado lá (ex.: "Caderninho <entrar@exemplo.com.br>").
   */
  RESEND_API_KEY: z.string().optional(),
  EMAIL_REMETENTE: z.string().optional(),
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
    .transform(
      (s) =>
        new Set(
          s
            .split(",")
            .map((n) => n.replace(/\D/g, ""))
            .filter(Boolean),
        ),
    ),
  FUSO: z.string().default("America/Recife"),
});

export type Config = z.infer<typeof EsquemaEnv>;

export interface ConfigWhatsApp {
  token: string;
  phoneNumberId: string;
  appSecret: string;
  verifyToken: string;
}

export interface ConfigLogin {
  chaveApi: string;
  remetente: string;
  urlBase: string;
}

/**
 * Devolve a configuração do login por e-mail, ou null se ele estiver desligado (só links secretos).
 *
 *   const login = configLogin(lerConfig());
 */
export function configLogin(c: Config): ConfigLogin | null {
  if (!c.RESEND_API_KEY && !c.EMAIL_REMETENTE) return null;
  // PUBLIC_URL é obrigatória aqui: montar o endereço do OAuth pelo cabeçalho Host deixaria quem chama escolhê-lo.
  const faltando = (["RESEND_API_KEY", "EMAIL_REMETENTE", "PUBLIC_URL"] as const).filter((nome) => !c[nome]);
  if (faltando.length)
    throw new Error(`Login por e-mail: faltam ${faltando.join(", ")}. Preencha, ou deixe RESEND_API_KEY e EMAIL_REMETENTE vazias`);
  return { chaveApi: c.RESEND_API_KEY!, remetente: c.EMAIL_REMETENTE!, urlBase: new URL(c.PUBLIC_URL!).origin };
}

const VARIAVEIS_WHATSAPP = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"] as const;

/**
 * Devolve a configuração do robô do WhatsApp, ou null se ele estiver desligado.
 *
 *   const wa = configWhatsApp(lerConfig()); // null no piloto atual
 */
export function configWhatsApp(c: Config): ConfigWhatsApp | null {
  const faltando = VARIAVEIS_WHATSAPP.filter((nome) => !c[nome]);
  if (faltando.length === VARIAVEIS_WHATSAPP.length) return null;
  // Só os nomes: os valores são segredos e não vão para a mensagem de erro.
  if (faltando.length)
    throw new Error(`Robô do WhatsApp: faltam ${faltando.join(", ")}. Preencha as quatro variáveis WHATSAPP_* ou deixe todas vazias`);
  return {
    token: c.WHATSAPP_TOKEN!,
    phoneNumberId: c.WHATSAPP_PHONE_NUMBER_ID!,
    appSecret: c.WHATSAPP_APP_SECRET!,
    verifyToken: c.WHATSAPP_VERIFY_TOKEN!,
  };
}

/**
 * Lê e valida as variáveis de ambiente; lança listando cada variável inválida.
 *
 *   const cfg = lerConfig(); // ou lerConfig({ DATABASE_URL: "postgres://..." }) nos testes
 */
export function lerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = EsquemaEnv.safeParse(env);
  if (!r.success) {
    const faltas = r.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Configuração inválida:\n${faltas}`);
  }
  return r.data;
}
