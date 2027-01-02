"use strict";
// Painel do Caderninho. Tela Ajustes (só a dona): nome, Pix, prazo de cobrança, contas fixas, meta e textos do WhatsApp.
// Cada cartão salva sozinho e só ele é redesenhado, para não perder o que foi digitado nos outros.
// As regras ficam no servidor (/api/painel/<token>/ajustes).
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, equipe.js, acesso.js, ajustes.js, app.js.
let ajustes = null;

async function abrirAjustes() {
  ajustes = await api("/ajustes");
}

const rodapeAjuste = (rotulo, extra = "") =>
  `<div data-aviso></div><div class="folha-pe">${extra}<button class="prim" type="submit">${rotulo}</button></div>`;

function cartaoNegocio() {
  const a = ajustes;
  const comecouPix = a.pixChave || a.pixNome || a.pixCidade;
  const falta = a.faltasDoPix.length
    ? `<p class="aviso">${comecouPix ? `Falta para a cobrança sair com Pix: ${esc(a.faltasDoPix.join(", "))}.` : "Sem Pix cadastrado, a cobrança sai sem o copia e cola."}</p>`
    : `<p class="small muted">A cobrança sai com o Pix copia e cola, já com o valor.</p>`;
  return `<form class="card" id="aj-negocio"><h2>Seu negócio</h2>
    <label class="campo">Nome que aparece nas mensagens<input id="aj-nome" value="${esc(a.nome)}" required maxlength="80" autocomplete="off"></label>
    <label class="campo">Chave Pix<input id="aj-pix" value="${esc(a.pixChave)}" maxlength="77" autocomplete="off" autocapitalize="off" placeholder="CPF, celular, e-mail ou chave aleatória"></label>
    <div class="duas"><label class="campo">Nome de quem recebe<input id="aj-pix-nome" value="${esc(a.pixNome)}" maxlength="60" autocomplete="off" placeholder="como está no banco"></label>
    <label class="campo">Cidade<input id="aj-pix-cidade" value="${esc(a.pixCidade)}" maxlength="40" autocomplete="off"></label></div>
    ${falta}
    <label class="campo">Cobrar fiado após (dias)<input id="aj-dias" type="number" inputmode="numeric" min="1" max="365" required value="${a.diasCobrar}"></label>
    ${rodapeAjuste("Salvar")}</form>`;
}

const linhaConta = (
  f,
) => `<div class="conta-linha"><input data-conta="nome" value="${esc(f.nome)}" maxlength="60" autocomplete="off" placeholder="Ex.: luz do freezer" aria-label="Conta">
  <input data-conta="valor" inputmode="decimal" value="${f.valor ? reaisInput(f.valor) : ""}" placeholder="R$" aria-label="Valor por mês"><button type="button" class="mini" data-act="aj-tirar-conta" aria-label="Tirar conta">✕</button></div>`;

function cartaoContas() {
  const contas = ajustes.contasFixas;
  return `<form class="card" id="aj-contas"><div><h2>Contas fixas do mês</h2><p class="small muted">O que você paga todo mês, vendendo ou não: luz, gás, aluguel, MEI.</p></div>
    <div class="stack" id="aj-lista">${(contas.length ? contas : [{ nome: "", valor: 0 }]).map(linhaConta).join("")}</div>
    <div class="row between"><button type="button" class="mini" data-act="aj-mais-conta">+ Conta fixa</button><span class="small">Total: <b class="num" id="aj-total">${brl(contas.reduce((t, f) => t + f.valor, 0))}</b></span></div>
    <label class="campo">Quanto quer lucrar por mês? (R$, opcional)<input id="aj-meta" inputmode="decimal" value="${ajustes.metaLucro ? reaisInput(ajustes.metaLucro) : ""}" placeholder="Ex.: 500"></label>
    ${rodapeAjuste("Salvar contas")}</form>`;
}

function cartaoMensagem(id, titulo, campos, texto, padrao) {
  return `<form class="card" id="${id}"><div><h2>${titulo}</h2>
    <p class="small muted">Os campos entre chaves são preenchidos sozinhos: ${campos.map((c) => `<code>{${c}}</code>`).join(" ")}.</p></div>
    <textarea name="texto" rows="9" maxlength="1000" data-padrao="${esc(padrao)}" aria-label="${titulo}">${esc(texto)}</textarea>
    ${rodapeAjuste("Salvar mensagem", '<button type="button" data-act="aj-padrao">Voltar ao padrão</button>')}</form>`;
}

const cartaoCobranca = () =>
  cartaoMensagem(
    "aj-cobranca",
    "Mensagem de cobrança",
    ["nome", "negocio", "itens", "valor", "pix"],
    ajustes.modeloCobranca,
    ajustes.modeloPadrao,
  );
const cartaoComprovante = () =>
  cartaoMensagem(
    "aj-comprovante",
    "Comprovante da venda",
    ["nome", "negocio", "data", "itens", "total", "situacao"],
    ajustes.modeloComprovante,
    ajustes.modeloComprovantePadrao,
  );

const CARTOES_AJUSTES = {
  "aj-negocio": cartaoNegocio,
  "aj-contas": cartaoContas,
  "aj-cobranca": cartaoCobranca,
  "aj-comprovante": cartaoComprovante,
};

function telaAjustes() {
  if (!ajustes) return `<p class="carregando" id="carregando">Abrindo os ajustes…</p>`;
  return (
    cabecalho("Ajustes", "seu negócio, contas e mensagens") +
    Object.values(CARTOES_AJUSTES)
      .map((cartao) => cartao())
      .join("") +
    `<a class="card" href="#lucro" style="text-decoration:none;color:inherit"><span class="eyebrow">Catálogo</span><b>Produtos, preços e custos</b><span class="small muted">Ficam na tela Lucro, com a margem de cada um.</span></a>`
  );
}

const pedidoNegocio = () => ({
  nome: $("#aj-nome").value.trim(),
  pixChave: $("#aj-pix").value.trim(),
  pixNome: $("#aj-pix-nome").value.trim(),
  pixCidade: $("#aj-pix-cidade").value.trim(),
  diasCobrar: Number($("#aj-dias").value),
});

const contasDigitadas = () =>
  [...document.querySelectorAll("#aj-lista .conta-linha")]
    .map((l) => ({
      nome: l.querySelector("[data-conta=nome]").value.trim(),
      valorCentavos: lerReais(l.querySelector("[data-conta=valor]").value),
    }))
    .filter((f) => f.nome || f.valorCentavos);

/** Só as contas que estavam na tela e saíram são encerradas (valor 0): uma criada pelo chat neste meio-tempo fica. */
function pedidoContas() {
  const contas = contasDigitadas();
  if (contas.some((f) => !f.nome || !(f.valorCentavos > 0)))
    throw new Error("Cada conta precisa de nome e valor. Para encerrar, toque no ✕.");
  const ficaram = new Set(contas.map((f) => semAcento(f.nome)));
  const tiradas = ajustes.contasFixas.filter((f) => !ficaram.has(semAcento(f.nome))).map((f) => ({ nome: f.nome, valorCentavos: 0 }));
  return { contasFixas: [...contas, ...tiradas], metaLucroCentavos: lerReais($("#aj-meta").value) || null };
}

const PEDIDOS_AJUSTES = {
  "aj-negocio": pedidoNegocio,
  "aj-contas": pedidoContas,
  "aj-cobranca": () => ({ modeloCobranca: $("#aj-cobranca textarea").value }),
  "aj-comprovante": () => ({ modeloComprovante: $("#aj-comprovante textarea").value }),
};

async function salvarAjuste(form) {
  const r = await enviar("PATCH", "/ajustes", PEDIDOS_AJUSTES[form.id]());
  if (!r.ok) throw new Error(r.erro || "Não consegui salvar.");
  ajustes = r;
  form.outerHTML = CARTOES_AJUSTES[form.id]();
  aviso("Salvo");
  // Início, Fiado e Lucro usam o que mudou aqui. Se falhar, o botão Atualizar resolve: o ajuste já está gravado.
  extrato = null;
  dados = await api().catch(() => dados);
  // Já trocou de tela enquanto os números vinham: redesenha, senão ela fica com os antigos.
  if (rota().tela !== "ajustes") await render();
}

document.addEventListener("submit", async (ev) => {
  const form = ev.target;
  if (!PEDIDOS_AJUSTES[form.id]) return;
  ev.preventDefault();
  const botao = form.querySelector('button[type="submit"]');
  botao.disabled = true;
  try {
    await salvarAjuste(form);
  } catch (e) {
    const texto = e instanceof TypeError ? "Sem conexão. Confira a internet e tente de novo." : e.message;
    form.querySelector("[data-aviso]").innerHTML = `<p class="aviso" role="alert">${esc(texto)}</p>`;
  } finally {
    botao.disabled = false;
  }
});

const somarContas = () => ($("#aj-total").textContent = brl(contasDigitadas().reduce((t, f) => t + f.valorCentavos, 0)));

document.addEventListener("input", (ev) => {
  if (ev.target.dataset.conta) somarContas();
});
document.addEventListener("click", (ev) => {
  const el = ev.target.closest("[data-act]");
  if (el?.dataset.act === "aj-mais-conta") {
    $("#aj-lista").insertAdjacentHTML("beforeend", linhaConta({ nome: "", valor: 0 }));
    $("#aj-lista .conta-linha:last-child input").focus();
  }
  if (el?.dataset.act === "aj-tirar-conta") {
    el.closest(".conta-linha").remove();
    somarContas();
  }
  if (el?.dataset.act === "aj-padrao") {
    const campo = el.closest("form").querySelector("textarea");
    campo.value = campo.dataset.padrao;
  }
});
