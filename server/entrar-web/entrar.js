"use strict";
// Login do Caderninho: e-mail → código → negócio. Aberta por um aplicativo (/oauth/autorizar), termina pedindo a permissão.
// O servidor confere tudo de novo; aqui é só a tela.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const NOME_PAPEL = { dono: "dona", membro: "equipe" };
const PARA_APLICATIVO = location.pathname.startsWith("/oauth/");
const NEGOCIO_PEDIDO = new URLSearchParams(location.search).get("negocio");
let aplicativo = null,
  email = "",
  pedidoId = "";

async function chamar(caminho, corpo) {
  const init = corpo ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) } : {};
  try {
    const r = await fetch(`/api/entrar${caminho}`, { cache: "no-store", ...init });
    return { ok: r.ok, status: r.status, ...(await r.json().catch(() => ({}))) };
  } catch {
    return { ok: false, status: 0, erro: "Sem conexão com o servidor. Tente de novo." };
  }
}

function mostrar(html, aoEnviar) {
  $("#app").innerHTML = `<h1>Caderninho</h1>${html}`;
  const form = $("form");
  if (!form) return;
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const botoes = document.querySelectorAll("button");
    botoes.forEach((b) => (b.disabled = true));
    $("#erro").textContent = "";
    const erro = await aoEnviar(form, ev.submitter);
    if (!erro) return;
    botoes.forEach((b) => (b.disabled = false));
    $("#erro").textContent = erro;
  });
}
const ERRO = `<p class="erro" id="erro" role="alert"></p>`;

function telaEmail() {
  const para = aplicativo ? `<p>Para conectar o <b>${esc(aplicativo.aplicativo)}</b> ao seu caderno, entre primeiro.</p>` : "";
  mostrar(
    `${para}<form><label class="campo">Seu e-mail
      <input name="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" value="${esc(email)}" autofocus></label>
      <p class="small muted">Enviamos um código de 6 números. Não precisa de senha.</p>${ERRO}
      <button type="submit">Receber o código</button></form>`,
    async (form) => {
      email = form.email.value.trim();
      const r = await chamar("/codigo", { email });
      if (!r.ok) return r.erro || "Não consegui enviar.";
      pedidoId = r.pedidoId;
      telaCodigo();
    },
  );
}

function telaCodigo() {
  mostrar(
    `<form><p>Se <b>${esc(email)}</b> estiver cadastrado, o código chega em instantes. Olhe também o spam.</p>
      <label class="campo">Código de 6 números
      <input class="codigo" name="codigo" required inputmode="numeric" autocomplete="one-time-code" maxlength="10" autofocus></label>${ERRO}
      <button type="submit">Entrar</button>
      <button type="button" class="link" data-act="outro">Não chegou, ou e-mail errado? Voltar</button></form>`,
    async (form) => {
      const r = await chamar("/confirmar", { pedidoId, codigo: form.codigo.value });
      if (!r.ok) return r.erro || "Não consegui conferir.";
      await comecar();
    },
  );
}

function opcaoNegocio(n, i) {
  return `<label class="item"><input type="radio" name="negocio" value="${esc(n.id)}" ${i === 0 ? "checked" : ""}>
    <span class="grow"><p>${esc(n.nome || "(sem nome)")}</p></span><span class="chip neutro">${NOME_PAPEL[n.papel]}</span></label>`;
}
const rodapeConta = (quem) =>
  `<p class="small muted">Você entrou como ${esc(quem.email)}. <button type="button" class="link" data-act="sair">Trocar de conta</button></p>`;

function telaNegocios(quem) {
  const lista = quem.negocios.length
    ? `<div class="lista">${quem.negocios
        .map(
          (n) =>
            `<a class="item" href="/painel/${esc(n.id)}"><span class="grow"><p>${esc(n.nome || "(sem nome)")}</p></span><span class="chip neutro">${NOME_PAPEL[n.papel]}</span></a>`,
        )
        .join("")}</div>`
    : `<p class="vazio">Você não está na equipe de nenhum negócio ativo.</p>`;
  mostrar(`<h2>Qual caderno abrir?</h2>${lista}${rodapeConta(quem)}`);
}

function telaPermissao(quem) {
  if (!quem.negocios.length) return telaNegocios(quem);
  const varios = quem.negocios.length > 1;
  mostrar(
    `<form><h2>Conectar o ${esc(aplicativo.aplicativo)}?</h2>
      <p>Ele vai ver e anotar no caderno em seu nome: clientes, vendas, pagamentos e tudo o que você pode ver.</p>
      ${varios ? "<p><b>Em qual caderno?</b></p>" : ""}<div class="lista">${quem.negocios.map(opcaoNegocio).join("")}</div>
      <p class="small muted">A resposta vai para <b>${esc(aplicativo.destino)}</b>. Só permita se foi você que começou a conexão agora.
      Dá para desligar depois em "Meu acesso", no painel.</p>${ERRO}
      <button type="submit" value="sim">Permitir</button><button type="submit" value="nao" class="nao" style="background:none;color:var(--ink)">Cancelar</button></form>
      ${rodapeConta(quem)}`,
    async (form, botao) => {
      const r = await chamar(`/autorizar${location.search}`, { negocioId: form.negocio.value, permitir: botao?.value !== "nao" });
      if (!r.irPara) return r.erro || "Não consegui conectar.";
      location.assign(r.irPara);
    },
  );
}

async function comecar() {
  if (PARA_APLICATIVO && !aplicativo) {
    const p = await chamar(`/pedido${location.search}`);
    if (p.irPara) return location.assign(p.irPara);
    if (!p.ok) return mostrar(`<p class="erro">${esc(p.erro)}</p>`);
    aplicativo = p;
  }
  const quem = await chamar("");
  if (quem.status === 401) return telaEmail();
  if (!quem.ok) return mostrar(`<p class="erro">${esc(quem.erro)}</p>`);
  if (aplicativo) return telaPermissao(quem);
  const direto = quem.negocios.find((n) => n.id === NEGOCIO_PEDIDO) ?? (quem.negocios.length === 1 ? quem.negocios[0] : null);
  return direto ? location.replace(`/painel/${direto.id}`) : telaNegocios(quem);
}

document.addEventListener("click", async (ev) => {
  const act = ev.target.closest("[data-act]")?.dataset.act;
  if (act === "outro") telaEmail();
  if (act === "sair") {
    await chamar("/sair", {});
    telaEmail();
  }
});
comecar();
