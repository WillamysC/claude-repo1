import { criarBanco, migrar } from "./banco.js";

/** Linha de comando: `npm run migrate`. Saída em texto simples, para pessoas. */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Defina DATABASE_URL (ex.: postgres://usuario:senha@host:5432/caderninho).");
  process.exit(1);
}
const banco = criarBanco(url, { ca: process.env.DATABASE_SSL_CA });
try {
  await migrar(banco, console.log);
  console.log("Banco em dia.");
} finally {
  await banco.encerrar();
}
