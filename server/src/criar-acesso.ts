/**
 * Cria um negócio (ou usa um existente) e gera o link para conectar no Claude ou no ChatGPT.
 *
 *   npm run criar-acesso -- "Dudus da Vila"
 *   npm run criar-acesso -- --negocio <id> --revogar-antigos   (troca o link de um negócio)
 *
 * O link aparece só agora: guarde num lugar seguro. Quem tem o link mexe no caderno.
 */
import { parseArgs } from "node:util";
import { criarAcesso, revogarAcessos } from "./acesso.js";
import { criarBanco, migrar, transacao } from "./db/banco.js";
import { criarNegocio } from "./dominio/negocio.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { negocio: { type: "string" }, "revogar-antigos": { type: "boolean", default: false }, descricao: { type: "string" } },
});
const url = process.env.DATABASE_URL;
const base = (process.env.PUBLIC_URL ?? "https://SEU-SERVIDOR").replace(/\/$/, "");
if (!url) throw new Error("Defina DATABASE_URL (ex.: postgres://usuario:senha@host:5432/caderninho)");
if (!values.negocio && !positionals[0]) throw new Error('Informe o nome do negócio: npm run criar-acesso -- "Dudus da Vila"');

const banco = criarBanco(url, { ca: process.env.DATABASE_SSL_CA });
try {
  await migrar(banco);
  const { negocioId, token, revogados } = await transacao(banco, async (c) => {
    const negocioId = values.negocio ?? (await criarNegocio(c, positionals[0]!)).id;
    const revogados = values["revogar-antigos"] ? await revogarAcessos(c, negocioId, "mcp") : 0;
    return { negocioId, token: await criarAcesso(c, negocioId, { descricao: values.descricao }), revogados };
  });
  console.log(`Negócio: ${negocioId}`);
  if (revogados) console.log(`Links antigos revogados: ${revogados}`);
  console.log(`\nLink do conector MCP (guarde como senha):\n${base}/mcp/${token}\n`);
} finally {
  await banco.encerrar();
}
