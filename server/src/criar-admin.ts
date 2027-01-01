/**
 * Cria (ou encontra pelo e-mail) uma pessoa admin da plataforma e gera o link do console do admin.
 *
 *   npm run criar-admin -- --email voce@exemplo.com --nome "Seu nome"
 *   npm run criar-admin -- --email voce@exemplo.com --revogar-antigos   (troca o link)
 *
 * O link aparece só agora e vence em 30 dias: guarde num lugar seguro. Quem tem o link vê todos os negócios.
 */
import { parseArgs } from "node:util";
import { criarAcessoAdmin, VALIDADE_ADMIN_DIAS } from "./acesso.js";
import { criarBanco, migrar, transacao } from "./db/banco.js";
import { tornarAdmin } from "./dominio/plataforma.js";

const { values } = parseArgs({
  options: { email: { type: "string" }, nome: { type: "string" }, "revogar-antigos": { type: "boolean", default: false } },
});
const url = process.env.DATABASE_URL;
const base = (process.env.PUBLIC_URL ?? "https://SEU-SERVIDOR").replace(/\/$/, "");
if (!url) throw new Error("Defina DATABASE_URL (ex.: postgres://usuario:senha@host:5432/caderninho)");
if (!values.email?.includes("@"))
  throw new Error(`Informe o e-mail do admin (recebi "${values.email ?? ""}"; esperado --email voce@exemplo.com)`);

const banco = criarBanco(url, { ca: process.env.DATABASE_SSL_CA });
try {
  await migrar(banco);
  const token = await transacao(banco, async (c) => {
    const id = await tornarAdmin(c, values.email!, values.nome);
    if (values["revogar-antigos"])
      await c.query("update acesso set revogado_em = now() where usuario_id = $1 and escopo = 'admin' and revogado_em is null", [id]);
    return criarAcessoAdmin(c, id);
  });
  console.log(`\nLink do console do admin (vale ${VALIDADE_ADMIN_DIAS} dias; guarde como senha):\n${base}/admin/${token}\n`);
} finally {
  await banco.encerrar();
}
