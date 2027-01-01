"use strict";
// Console do admin do Caderninho. Os dados vêm de /api/admin/<token>; só contagens, nada de fiado nem de clientes.
// Sem script inline (a CSP só aceita arquivos do servidor): os cliques são tratados por delegação, pelo data-acao.
const TOKEN = location.pathname.split("/").filter(Boolean)[1] || "";
const API = `/api/admin/${encodeURIComponent(TOKEN)}`;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca");
const NOMES_ACAO = {
  criar_negocio: "criou o negócio",
  mudar_situacao: "mudou a situação para",
  liberar_equipe: "deixou a tela Equipe",
  novos_links_dona: "gerou links novos da dona",
};
const PAPEL = { dono: "dona", membro: "membro" };
let negocios = [];

async function api(caminho = "", corpo) {
  const opcoes = corpo ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) } : {};
  const r = await fetch(API + caminho, { cache: "no-store", ...opcoes });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || "Não consegui falar com o servidor.");
  return j;
}

function numero(rotulo, valor, alerta) {
  return `<div class="${alerta ? "alerta" : ""}"><b>${esc(valor)}</b>${esc(rotulo)}</div>`;
}

function cartaoNegocio(n) {
  const suspenso = n.situacao !== "ativo";
  return `<article class="negocio">
    <header><h3>${esc(n.nome || "(sem nome)")}</h3><span class="selo ${esc(n.situacao)}">${esc(n.situacao)}</span></header>
    <div class="numeros">
      ${numero("último uso", dataHora(n.ultimo_uso))}
      ${numero("dias com uso (7 dias)", n.dias_com_uso_7d)}
      ${numero("vendas (7 dias)", n.vendas_7d)}
      ${numero("recusas (7 dias)", n.recusas_7d, n.recusas_7d > 0)}
      ${numero("erros (7 dias)", n.erros_7d, n.erros_7d > 0)}
      ${numero("clientes", n.clientes)}
      ${numero("equipe", n.membros)}
    </div>
    <div class="acoes">
      <button class="leve" data-acao="detalhe" data-id="${esc(n.id)}">Ver semanas</button>
      <button class="leve" data-acao="links" data-id="${esc(n.id)}">Novos links da dona</button>
      <button class="leve" data-acao="equipe" data-id="${esc(n.id)}" data-liberar="${n.equipe_liberada ? "" : "1"}">
        ${n.equipe_liberada ? "Fechar tela Equipe" : "Liberar tela Equipe"}</button>
      <button class="${suspenso ? "" : "perigo"}" data-acao="situacao" data-id="${esc(n.id)}" data-para="${suspenso ? "ativo" : "suspenso"}">
        ${suspenso ? "Reativar" : "Suspender"}</button>
    </div>
    <div class="links" id="links-${esc(n.id)}" hidden></div>
  </article>`;
}

function linhaAuditoria(a) {
  const detalhe = a.acao === "criar_negocio" ? "" : ` ${esc(a.detalhe || "")}`;
  return `<li><time>${esc(dataHora(a.quando))}</time><b>${esc(a.admin)}</b> ${esc(NOMES_ACAO[a.acao] || a.acao)}${detalhe}
    ${a.negocio ? `· ${esc(a.negocio)}` : ""}</li>`;
}

function blocoLinks(r) {
  if (r.porLogin)
    return `<p>A dona já pode entrar com o e-mail dela em <code>${esc(r.links.painel)}</code></p>
      <div><a class="botao" href="${esc(r.convite)}" target="_blank" rel="noopener noreferrer">Enviar convite pelo WhatsApp</a></div>`;
  return `<p class="aviso">Os links aparecem só agora. Envie à dona e não guarde em lugar aberto.</p>
    <div><b>Conector (Claude ou ChatGPT)</b><code>${esc(r.links.mcp)}</code></div>
    <div><b>Painel (vale 30 dias)</b><code>${esc(r.links.painel)}</code></div>
    <div><a class="botao" href="${esc(r.convite)}" target="_blank" rel="noopener noreferrer">Enviar convite pelo WhatsApp</a></div>`;
}

async function carregar() {
  try {
    const d = await api();
    negocios = d.negocios;
    $("#total").textContent = `(${negocios.length})`;
    $("#negocios").innerHTML = negocios.map(cartaoNegocio).join("") || '<p class="vazio">Nenhum negócio ainda.</p>';
    $("#auditoria").innerHTML = d.auditoria.map(linhaAuditoria).join("") || '<li class="vazio">Nenhuma ação ainda.</li>';
    $("#carregando").hidden = true;
  } catch (e) {
    $("#carregando").innerHTML = `<span class="erro">${esc(e.message)}</span>`;
  }
}

function tabela(colunas, linhas) {
  if (!linhas.length) return '<p class="vazio">Sem registros nas últimas 8 semanas.</p>';
  const cab = colunas.map(([, t]) => `<th>${esc(t)}</th>`).join("");
  const corpo = linhas.map((l) => `<tr>${colunas.map(([k]) => `<td>${esc(l[k])}</td>`).join("")}</tr>`).join("");
  return `<div class="tabela"><table><thead><tr>${cab}</tr></thead><tbody>${corpo}</tbody></table></div>`;
}

async function abrirDetalhe(id) {
  const d = await api(`/negocios/${encodeURIComponent(id)}`);
  const equipe = d.equipe.map((m) => `<li>${esc(m.nome || "(sem nome)")} · ${esc(PAPEL[m.papel] || m.papel)}</li>`).join("");
  $("#detalhe-in").innerHTML = `<h2>${esc(d.negocio.nome || "(sem nome)")}</h2>
    <h3>Equipe</h3><ul>${equipe}</ul>
    <h3>Por semana</h3>${tabela(
      [
        ["semana", "Semana"],
        ["vendas", "Vendas"],
        ["vendas_pelo_chat", "Pelo chat"],
        ["vendas_pelo_painel", "Pelo painel"],
        ["pagamentos", "Pagamentos"],
        ["correcoes", "Correções"],
        ["dias_com_uso", "Dias com uso"],
      ],
      d.semanas,
    )}
    <h3>O que mais usa</h3>${tabela(
      [
        ["semana", "Semana"],
        ["canal", "Canal"],
        ["acao", "Ação"],
        ["vezes", "Vezes"],
        ["recusadas", "Recusadas"],
        ["erros", "Erros"],
      ],
      d.acoes,
    )}
    <p><button class="leve" data-acao="fechar">Fechar</button></p>`;
  $("#detalhe").showModal();
}

async function novosLinks(id) {
  if (!confirm("Os links atuais da dona param de funcionar. Gerar links novos?")) return;
  const r = await api(`/negocios/${encodeURIComponent(id)}/links`, {});
  const caixa = $(`#links-${CSS.escape(id)}`);
  caixa.innerHTML = blocoLinks(r);
  caixa.hidden = false;
  await carregarAuditoria();
}

async function liberarEquipe(id, liberar) {
  const aviso = liberar
    ? "Liberar a tela Equipe? A dona passa a convidar e gerenciar pessoas pelo painel."
    : "Fechar a tela Equipe? Ninguém sai da equipe; só a tela some do painel da dona.";
  if (!confirm(aviso)) return;
  await api(`/negocios/${encodeURIComponent(id)}/equipe`, { liberada: liberar });
  await carregar();
}

async function mudarSituacao(id, para) {
  const aviso = para === "suspenso" ? "Suspender? Nenhum link do negócio vai abrir até reativar." : "Reativar o negócio?";
  if (!confirm(aviso)) return;
  await api(`/negocios/${encodeURIComponent(id)}/situacao`, { situacao: para });
  await carregar();
}

async function carregarAuditoria() {
  const d = await api();
  $("#auditoria").innerHTML = d.auditoria.map(linhaAuditoria).join("");
}

async function criarNegocio(ev) {
  ev.preventDefault();
  const form = ev.target;
  const botao = form.querySelector("button");
  const campos = Object.fromEntries([...new FormData(form)].filter(([, v]) => String(v).trim() !== ""));
  botao.disabled = true;
  try {
    const r = await api("/negocios", campos);
    $("#resultado").innerHTML = `<div class="links">${blocoLinks(r)}</div>`;
    form.reset();
    await carregar();
  } catch (e) {
    $("#resultado").innerHTML = `<p class="erro">${esc(e.message)}</p>`;
  } finally {
    $("#resultado").hidden = false;
    botao.disabled = false;
  }
}

const ACOES = {
  detalhe: (b) => abrirDetalhe(b.dataset.id),
  links: (b) => novosLinks(b.dataset.id),
  situacao: (b) => mudarSituacao(b.dataset.id, b.dataset.para),
  equipe: (b) => liberarEquipe(b.dataset.id, b.dataset.liberar === "1"),
  fechar: () => $("#detalhe").close(),
};

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-acao]");
  if (!b || !ACOES[b.dataset.acao]) return;
  b.disabled = true;
  try {
    await ACOES[b.dataset.acao](b);
  } catch (e) {
    alert(e.message);
  } finally {
    b.disabled = false;
  }
});
$("#form-novo").addEventListener("submit", criarNegocio);
carregar();
