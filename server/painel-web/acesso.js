"use strict";
// Painel do Caderninho. Tela "Meu acesso" (fase 6d): trocar o link secreto pelo login com e-mail, conectar e desligar
// aplicativos, sair. As regras ficam no servidor (/api/painel/<token>/acesso).
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, logomarca.js, equipe.js, acesso.js, app.js.
let meuAcesso = null,
  pedidoEmail = "";

function cartaoMeuAcesso() {
  if (!dados.temLogin) return "";
  return `<a class="card" href="#acesso" style="text-decoration:none;color:inherit"><span class="eyebrow">Meu acesso</span>
    <b>${POR_LOGIN ? "Login e aplicativos conectados" : "Entre com o seu e-mail"}</b>
    <span class="small muted">${POR_LOGIN ? "Conecte o Claude ou o ChatGPT, veja quem está ligado, ou saia." : "Troque o link secreto por um login: não vence e ninguém entra só com o link."}</span></a>`;
}

function blocoEmail() {
  if (meuAcesso.email)
    return `<section class="card"><p>Você entra com <b>${esc(meuAcesso.email)}</b>.</p>
      ${POR_LOGIN ? `<div><button type="button" data-act="ac-sair">Sair deste aparelho</button></div>` : `<div><a class="btn" href="/entrar">Entrar com o e-mail</a></div>`}</section>`;
  const passo = pedidoEmail
    ? `<label class="campo">Código de 6 números<input id="ac-codigo" required inputmode="numeric" autocomplete="one-time-code" maxlength="10"></label>
       <p class="small muted">Olhe também o spam.</p>`
    : `<label class="campo">Seu e-mail<input id="ac-email" type="email" required maxlength="254" autocomplete="email"></label>`;
  return `<section class="card"><p><b>Cadastre seu e-mail</b> para entrar sem o link secreto. Use um e-mail só seu.</p>
    <form id="f-acesso" class="stack">${passo}<div id="ac-aviso"></div>
    <button class="prim" type="submit">${pedidoEmail ? "Confirmar" : "Receber o código"}</button></form></section>`;
}

function blocoAplicativos() {
  if (!meuAcesso.email) return "";
  const lista = meuAcesso.aplicativos.map(
    (a) => `<div class="item"><div class="grow"><p>${esc(a.nome)}</p><p class="small muted">desde ${esc(diaHora(a.desde))}</p></div>
      <button type="button" class="mini" data-act="ac-desligar" data-id="${esc(a.id)}" data-nome="${esc(a.nome)}">Desligar</button></div>`,
  );
  return `<section class="secao"><div><h2>Aplicativos conectados</h2><p class="small muted">Para anotar pelo Claude ou ChatGPT, adicione um conector com este endereço e entre com o seu e-mail:</p>
    <p><code style="word-break:break-all">${esc(meuAcesso.conector)}</code></p></div>
    <div class="lista">${lista.join("") || `<p class="vazio">Nenhum conectado por login ainda.</p>`}</div></section>`;
}

function telaAcesso() {
  if (!meuAcesso) return `<p class="carregando" id="carregando">Abrindo…</p>`;
  return cabecalho("Meu acesso", dados.negocio.nome || "Caderninho") + blocoEmail() + blocoAplicativos();
}

async function abrirAcesso() {
  meuAcesso = await api("/acesso");
}

async function enviarEmailOuCodigo() {
  const r = pedidoEmail
    ? await enviar("POST", "/acesso/email/confirmar", { pedidoId: pedidoEmail, codigo: $("#ac-codigo").value })
    : await enviar("POST", "/acesso/email", { email: $("#ac-email").value.trim() });
  if (!r.ok) {
    $("#ac-aviso").innerHTML = `<p class="aviso">${esc(r.erro || "Não consegui.")}</p>`;
    return;
  }
  if (r.irPara) return location.replace(r.irPara);
  pedidoEmail = r.pedidoId;
  $("#app").innerHTML = telaAcesso();
  $("#ac-codigo").focus();
}

document.addEventListener("submit", async (ev) => {
  if (ev.target.id !== "f-acesso") return;
  ev.preventDefault();
  const botao = ev.target.querySelector("button");
  botao.disabled = true;
  try {
    await enviarEmailOuCodigo();
  } finally {
    botao.disabled = false;
  }
});
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (el?.dataset.act === "ac-sair") {
    await fetch("/api/entrar/sair", { method: "POST" });
    location.replace("/entrar");
  }
  if (el?.dataset.act !== "ac-desligar" || !confirm(`Desligar o ${el.dataset.nome}? Ele para de ver o caderno na hora.`)) return;
  const r = await enviar("DELETE", `/acesso/aplicativos/${encodeURIComponent(el.dataset.id)}`);
  if (!r.ok) return aviso(r.erro || "Não consegui.");
  await abrirAcesso();
  $("#app").innerHTML = telaAcesso();
  aviso("Aplicativo desligado");
});
