"use strict";
// Painel do Caderninho. Tela Equipe (fase 6c): só a dona, quando o admin liberou a tela para o negócio.
// Adicionar pessoa, mudar papel, gerar links novos e tirar da equipe. As regras ficam no servidor (/api/painel/<token>/equipe).
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, logomarca.js, equipe.js, app.js.
let equipe = null;
const NOME_PAPEL = { dono: "dona", membro: "equipe" };
const diaHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "ainda não usou");

function itemPessoa(p) {
  const outroPapel = p.papel === "dono" ? "membro" : "dono";
  const botoes = p.voce
    ? `<span class="chip neutro">você</span>`
    : `<button type="button" class="mini" data-act="eq-papel" data-id="${esc(p.id)}" data-papel="${outroPapel}">Tornar ${NOME_PAPEL[outroPapel]}</button>
       <button type="button" class="mini" data-act="eq-links" data-id="${esc(p.id)}">Links novos</button>
       <button type="button" class="mini" data-act="eq-remover" data-id="${esc(p.id)}">Tirar</button>`;
  return `<div class="item" style="flex-wrap:wrap"><div class="avatar">${esc(iniciais(p.nome || "D"))}</div>
    <div class="grow" style="min-width:0"><p>${esc(p.nome || "(sem nome)")} <span class="chip ${p.papel === "dono" ? "alerta" : "neutro"}">${NOME_PAPEL[p.papel]}</span></p>
      <p class="small muted">último uso: ${esc(diaHora(p.ultimoUso))}${p.telefone ? ` · ${esc(fone(p.telefone))}` : ""}</p></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;${p.voce ? "" : "width:100%;justify-content:flex-end"}">${botoes}</div></div>`;
}

function telaEquipe() {
  if (!equipe) return `<p class="carregando" id="carregando">Abrindo a equipe…</p>`;
  let h = cabecalho("Equipe", dados.negocio.nome || "Caderninho");
  h += `<section class="secao"><div><h2>Quem anota no caderno</h2>
    <p class="small muted">Cada pessoa tem o próprio acesso. Quem sai da equipe perde o acesso na hora. Lucro, custos e configurações são só da dona.</p></div>
    <div class="lista">${equipe.pessoas.map(itemPessoa).join("")}</div></section>`;
  h += `<p><button type="button" class="prim" data-act="eq-convidar">Adicionar pessoa</button></p><div id="eq-resultado"></div>`;
  return h;
}

function blocoLinksEquipe(r, nome) {
  if (r.porLogin)
    return `<section class="card stack"><p>${esc(nome)} já pode entrar com o e-mail dela. Envie o convite com o passo a passo.</p>
      <a class="btn wa" href="${esc(r.convite)}" target="_blank" rel="noopener noreferrer">${ICO_WA}Enviar pelo WhatsApp</a></section>`;
  return `<section class="card stack"><p class="aviso">Links de ${esc(nome)}: aparecem só agora. Envie pelo WhatsApp e não guarde em lugar aberto.</p>
    <p class="small"><b>Conector (Claude ou ChatGPT)</b><br><code style="word-break:break-all">${esc(r.links.mcp)}</code></p>
    <p class="small"><b>Painel (vale 30 dias)</b><br><code style="word-break:break-all">${esc(r.links.painel)}</code></p>
    <a class="btn wa" href="${esc(r.convite)}" target="_blank" rel="noopener noreferrer">${ICO_WA}Enviar pelo WhatsApp</a></section>`;
}

function folhaConvite() {
  abrirFolha(
    "Adicionar pessoa",
    `<form id="f-equipe" class="stack">
    <label class="campo">Nome<input id="eq-nome" required maxlength="80" autocomplete="off"></label>
    ${dados.temLogin ? `<label class="campo">E-mail (para entrar com código, sem link secreto)<input id="eq-email" type="email" maxlength="254" autocomplete="off"></label>` : ""}
    <label class="campo">WhatsApp<input id="eq-fone" inputmode="tel" placeholder="(81) 99999-9999"></label>
    <fieldset class="campo"><legend>Papel</legend>
      <label><input type="radio" name="eq-papel" value="membro" checked> Equipe: anota vendas e pagamentos, vê clientes e cobra</label>
      <label><input type="radio" name="eq-papel" value="dono"> Dona: tudo, inclusive lucro, custos e a equipe</label></fieldset>
    <div id="eq-aviso"></div>
    <div class="folha-pe"><button type="button" data-act="fechar">Cancelar</button><button class="prim" type="submit">Adicionar</button></div></form>`,
    () => $("#eq-nome").focus(),
  );
}

async function abrirEquipe() {
  equipe = await api("/equipe");
}

async function recarregarEquipe(resultadoHtml) {
  await abrirEquipe();
  $("#app").innerHTML = telaEquipe();
  if (resultadoHtml) $("#eq-resultado").innerHTML = resultadoHtml;
}

async function salvarConvite() {
  const nome = $("#eq-nome").value.trim();
  const papel = document.querySelector('input[name="eq-papel"]:checked').value;
  const r = await enviar("POST", "/equipe", {
    nome,
    email: $("#eq-email")?.value.trim() || undefined,
    telefone: $("#eq-fone").value.trim() || undefined,
    papel,
  });
  if (!r.ok) {
    $("#eq-aviso").innerHTML = `<p class="aviso">${esc(r.erro || "Não consegui adicionar.")}</p>`;
    return;
  }
  fecharFolha();
  await recarregarEquipe(blocoLinksEquipe(r, nome));
}

const pessoaPorId = (id) => equipe.pessoas.find((p) => p.id === id);

async function acaoNaEquipe(el) {
  const p = pessoaPorId(el.dataset.id);
  if (!p) return;
  const nome = p.nome || "essa pessoa";
  if (el.dataset.act === "eq-remover" && !confirm(`Tirar ${nome} da equipe? Os links dela param de funcionar na hora.`)) return;
  if (el.dataset.act === "eq-links" && !confirm(`Gerar links novos para ${nome}? Os atuais param de funcionar.`)) return;
  const caminho = `/equipe/${encodeURIComponent(p.id)}`;
  const r =
    el.dataset.act === "eq-papel"
      ? await enviar("PATCH", caminho, { papel: el.dataset.papel })
      : el.dataset.act === "eq-links"
        ? await enviar("POST", `${caminho}/links`)
        : await enviar("DELETE", caminho);
  if (!r.ok) return aviso(r.erro || "Não consegui.");
  await recarregarEquipe(el.dataset.act === "eq-links" ? blocoLinksEquipe(r, nome) : "");
  if (el.dataset.act !== "eq-links") aviso("Equipe atualizada");
}

document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el || !el.dataset.act.startsWith("eq-")) return;
  if (el.dataset.act === "eq-convidar") return folhaConvite();
  el.disabled = true;
  try {
    await acaoNaEquipe(el);
  } finally {
    el.disabled = false;
  }
});
document.addEventListener("submit", (ev) => {
  if (ev.target.id === "f-equipe") salvarConvite();
});
