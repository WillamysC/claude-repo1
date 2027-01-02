"use strict";
// Painel do Caderninho. Anotar: folhas de nova venda, receber pagamento, nova cliente, editar cliente e produtos.
// Usa a API de escrita (/api/painel/<token>/vendas, /pagamentos, /desfazer, /clientes, /produtos). As regras ficam no servidor.

const folha = () => $("#folha");
let carrinho = [];

async function enviar(metodo, caminho, corpo) {
  const r = await fetch(API + caminho, {
    method: metodo,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo ?? {}),
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, ...j };
}

function abrirFolha(titulo, corpo, aoAbrir) {
  $("#folha-in").innerHTML =
    `<div class="folha-topo"><h2>${esc(titulo)}</h2><button type="button" data-act="fechar" aria-label="Fechar">✕</button></div>${corpo}`;
  if (!folha().open) folha().showModal();
  aoAbrir?.();
}
function fecharFolha() {
  if (folha().open) folha().close();
}

/** Depois de gravar: fecha, recarrega os dados e mostra a confirmação com o botão Desfazer. */
async function gravou(mensagem) {
  fecharFolha();
  await carregar();
  avisoComDesfazer(mensagem);
}

function avisoComDesfazer(txt) {
  document.querySelector(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast com-botao";
  t.setAttribute("role", "status");
  t.innerHTML = `<span>${esc(txt)}</span><button type="button" data-act="desfazer">Desfazer</button>`;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 8000);
}

const reaisInput = (c) => (c / 100).toFixed(2).replace(".", ",");
const opcoesClientes = (sel) =>
  dados.clientes
    .map(
      (c) =>
        `<option value="${esc(c.id)}" ${c.id === sel ? "selected" : ""}>${esc(c.nome)}${c.saldo > 0 ? ` · deve ${brl(c.saldo)}` : ""}</option>`,
    )
    .join("");
const camposData = (id) =>
  `<label class="campo">Data<input id="${id}" type="date" value="${esc(dados.hoje)}" max="${esc(dados.hoje)}"></label>`;
const campoForma = (id) =>
  `<label class="campo">Forma<select id="${id}"><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="cartao">Cartão</option></select></label>`;

/* ----------------------------- Nova venda ----------------------------- */

function folhaVenda(clienteId) {
  carrinho = [];
  abrirFolha(
    "Nova venda",
    `<form id="f-venda" class="stack" style="gap:14px">
    <label class="campo">Cliente<select id="vd-cli">${clienteId ? "" : '<option value="">Escolha…</option>'}${opcoesClientes(clienteId)}<option value="__nova">+ Cliente nova</option><option value="__sem">Sem cliente (pagou na hora)</option></select></label>
    <div class="duas" id="vd-nova" hidden><label class="campo">Nome<input id="vd-nome" autocomplete="off"></label><label class="campo">WhatsApp<input id="vd-fone" inputmode="tel" placeholder="(81) 99999-9999"></label></div>
    <div class="stack" style="gap:6px"><span class="eyebrow">Toque para adicionar</span><div class="chips">${dados.produtos
      .map(
        (p) =>
          `<button type="button" data-act="cart-add" data-id="${esc(p.id)}">${esc(p.nome)} <span class="muted num">${brl(p.preco)}</span></button>`,
      )
      .join("")}<button type="button" data-act="cart-avulso">+ Avulso</button></div></div>
    <div class="carrinho" id="vd-carrinho"></div>
    <div class="total-venda"><span>Total</span><span class="num" id="vd-total">${brl(0)}</span></div>
    <label class="campo">Valor combinado (opcional)<input id="vd-combinado" inputmode="decimal" placeholder="Ex.: 3 por 5,00"></label>
    <div class="seg" id="vd-modos" role="radiogroup" aria-label="Pagamento"><input type="radio" name="vd-modo" id="vd-m1" value="fiado" checked><label for="vd-m1">Fiado</label><input type="radio" name="vd-modo" id="vd-m2" value="pago"><label for="vd-m2">Pagou</label><input type="radio" name="vd-modo" id="vd-m3" value="parte"><label for="vd-m3">Parte</label></div>
    <div class="duas"><label class="campo" id="vd-parte-w" hidden>Pagou agora (R$)<input id="vd-parte" inputmode="decimal" placeholder="0,00"></label><span id="vd-forma-w" hidden>${campoForma("vd-forma")}</span>${camposData("vd-data")}</div>
    <div id="vd-aviso"></div>
    <div class="folha-pe"><button type="button" data-act="fechar">Cancelar</button><button class="prim" type="submit">Anotar venda</button></div>
  </form>`,
    () => {
      const sel = $("#vd-cli");
      const modo = () => {
        const m = document.querySelector('input[name="vd-modo"]:checked').value;
        $("#vd-parte-w").hidden = m !== "parte";
        $("#vd-forma-w").hidden = m === "fiado";
      };
      sel.addEventListener("change", () => {
        $("#vd-nova").hidden = sel.value !== "__nova";
        // Sem cliente não há de quem cobrar: só existe a venda paga.
        const semCliente = sel.value === "__sem";
        $("#vd-modos").hidden = semCliente;
        if (semCliente) $("#vd-m2").checked = true;
        modo();
        if (sel.value === "__nova") $("#vd-nome").focus();
      });
      document.querySelectorAll('input[name="vd-modo"]').forEach((r) => r.addEventListener("change", modo));
      $("#vd-combinado").addEventListener("input", desenharCarrinho);
      desenharCarrinho();
    },
  );
}

function totalCarrinho() {
  const comb = $("#vd-combinado")?.value.trim();
  return comb ? lerReais(comb) : carrinho.reduce((t, i) => t + Math.round(i.qtd * i.preco), 0);
}

function desenharCarrinho() {
  const el = $("#vd-carrinho");
  if (!el) return;
  el.innerHTML = carrinho.length
    ? carrinho
        .map(
          (i, k) => `<div class="linha${i.produtoId ? "" : " av"}">${
            i.produtoId
              ? `<span style="min-width:0;overflow-wrap:anywhere">${esc(i.nome)} <span class="muted small num">${brl(i.preco)}</span></span>`
              : `<span class="avulso"><input data-k="${k}" data-campo="nome" value="${esc(i.nome)}" placeholder="${vocabulario().avulso}" aria-label="Descrição"><input data-k="${k}" data-campo="preco" inputmode="decimal" value="${i.preco ? reaisInput(i.preco) : ""}" placeholder="R$" aria-label="Preço"></span>`
          }
        <span class="qtd"><button type="button" data-act="cart-menos" data-k="${k}" aria-label="Menos">−</button><span>${i.qtd}</span><button type="button" data-act="cart-mais" data-k="${k}" aria-label="Mais">+</button></span>
        <span class="valor" style="min-width:72px">${brl(Math.round(i.qtd * i.preco))}</span></div>`,
        )
        .join("")
    : `<p class="small muted">Nenhum item ainda.</p>`;
  // Digitar só atualiza o item e os totais. Redesenhar a lista aqui trocaria o campo que está sendo preenchido.
  el.querySelectorAll("input[data-k]").forEach((inp) =>
    inp.addEventListener("input", (ev) => {
      const k = +ev.target.dataset.k,
        i = carrinho[k];
      if (ev.target.dataset.campo === "preco") i.preco = lerReais(ev.target.value);
      else i.nome = ev.target.value;
      const linha = el.querySelectorAll(".linha")[k]?.querySelector(".valor");
      if (linha) linha.textContent = brl(Math.round(i.qtd * i.preco));
      $("#vd-total").textContent = brl(totalCarrinho());
    }),
  );
  $("#vd-total").textContent = brl(totalCarrinho());
}

function quemComprou(sel) {
  if (sel === "__sem") return { semCliente: true };
  if (sel !== "__nova") return { clienteId: sel };
  return { clienteNovo: { nome: $("#vd-nome").value.trim(), telefone: $("#vd-fone").value.trim() || undefined } };
}

async function salvarVenda(confirmarRepeticao = false) {
  const sel = $("#vd-cli").value;
  const aviso = (m) => {
    $("#vd-aviso").innerHTML = m ? `<p class="aviso">${m}</p>` : "";
  };
  if (!sel) return aviso("Escolha a cliente, ou “Sem cliente” se pagou na hora.");
  if (!carrinho.length) return aviso("Adicione pelo menos um item.");
  if (carrinho.some((i) => !i.produtoId && (!i.nome.trim() || !(i.preco > 0))))
    return aviso("No item avulso, escreva o que foi e o preço.");
  const modo = document.querySelector('input[name="vd-modo"]:checked').value;
  const total = totalCarrinho();
  const pago = modo === "pago" ? total : modo === "parte" ? lerReais($("#vd-parte").value) : 0;
  const comb = $("#vd-combinado").value.trim();
  const corpo = {
    ...quemComprou(sel),
    itens: carrinho.map((i) =>
      i.produtoId ? { produtoId: i.produtoId, quantidade: i.qtd } : { nome: i.nome.trim(), quantidade: i.qtd, precoCentavos: i.preco },
    ),
    ...(comb ? { totalCombinadoCentavos: lerReais(comb) } : {}),
    pagoCentavos: pago,
    ...(pago > 0 ? { forma: $("#vd-forma").value } : {}),
    data: $("#vd-data").value || undefined,
    confirmarRepeticao,
  };
  if (sel === "__nova" && !corpo.clienteNovo.nome) return aviso("Escreva o nome da cliente nova.");
  const botao = $('#f-venda button[type="submit"]');
  botao.disabled = true;
  try {
    const r = await enviar("POST", "/vendas", corpo);
    if (r.ok) return gravou(r.mensagem + (r.passouLimite ? "\n⚠️ Passou do limite de fiado." : ""));
    if (r.motivo === "repetida") {
      $("#vd-aviso").innerHTML =
        `<p class="aviso">${esc(r.erro)} É outra venda?</p><button type="button" class="prim" data-act="venda-repetida">Sim, anotar de novo</button>`;
    } else aviso(esc(r.erro || "Não consegui anotar."));
  } catch {
    aviso("Sem conexão. Confira a internet e tente de novo.");
  } finally {
    botao.disabled = false;
  }
}

/* --------------------------- Receber pagamento --------------------------- */

function folhaPagamento() {
  const e = extrato;
  abrirFolha(
    "Receber pagamento",
    `<form id="f-pag" class="stack">
    <p>${esc(e.cliente.nome)} deve <b>${brl(e.saldo)}</b>.</p>
    <div class="seg" role="radiogroup" aria-label="Quanto"><input type="radio" name="pg-modo" id="pg-m1" value="tudo" checked><label for="pg-m1">Pagou tudo</label><input type="radio" name="pg-modo" id="pg-m2" value="parte"><label for="pg-m2">Parte</label></div>
    <label class="campo" id="pg-valor-w" hidden>Valor recebido (R$)<input id="pg-valor" inputmode="decimal" placeholder="0,00"></label>
    <div class="duas">${campoForma("pg-forma")}${camposData("pg-data")}</div>
    <p class="small muted">O pagamento abate primeiro as compras mais antigas.</p>
    <div id="pg-aviso"></div>
    <div class="folha-pe"><button type="button" data-act="fechar">Cancelar</button><button class="prim" type="submit">Registrar</button></div></form>`,
    () => {
      document.querySelectorAll('input[name="pg-modo"]').forEach((r) =>
        r.addEventListener("change", () => {
          const parte = document.querySelector('input[name="pg-modo"]:checked').value === "parte";
          $("#pg-valor-w").hidden = !parte;
          if (parte) $("#pg-valor").focus();
        }),
      );
    },
  );
}

async function salvarPagamento() {
  const parte = document.querySelector('input[name="pg-modo"]:checked').value === "parte";
  const corpo = {
    clienteId: extrato.cliente.id,
    forma: $("#pg-forma").value,
    data: $("#pg-data").value || undefined,
    ...(parte ? { valorCentavos: lerReais($("#pg-valor").value) } : { quitar: true }),
  };
  if (parte && !(corpo.valorCentavos > 0)) {
    $("#pg-aviso").innerHTML = '<p class="aviso">Informe o valor recebido.</p>';
    return;
  }
  const r = await enviar("POST", "/pagamentos", corpo);
  if (r.ok) return gravou(r.mensagem);
  $("#pg-aviso").innerHTML = `<p class="aviso">${esc(r.erro || "Não consegui registrar.")}</p>`;
}

/* ------------------------ Nova cliente / editar ------------------------ */

function folhaCliente(editar) {
  const c = editar ? extrato.cliente : { nome: "", telefone: "", endereco: "", observacao: "", limite: null };
  abrirFolha(
    editar ? "Editar cliente" : "Nova cliente",
    `<form id="f-cli" class="stack" data-editar="${editar ? "1" : ""}">
    <label class="campo">Nome<input id="cl-nome" value="${esc(c.nome)}" required autocomplete="off"></label>
    <label class="campo">WhatsApp<input id="cl-fone" inputmode="tel" value="${esc(fone(c.telefone))}" placeholder="(81) 99999-9999"></label>
    <label class="campo">Endereço / bairro<input id="cl-end" value="${esc(c.endereco)}" maxlength="120" autocomplete="off"></label>
    <label class="campo">Observação<textarea id="cl-obs" rows="2" maxlength="300" placeholder="Ex.: ${vocabulario().observacao}">${esc(c.observacao)}</textarea></label>
    <label class="campo">Limite de fiado (R$, vazio = sem limite)<input id="cl-limite" inputmode="decimal" value="${c.limite ? reaisInput(c.limite) : ""}"></label>
    <div id="cl-aviso"></div>
    <div class="folha-pe"><button type="button" data-act="fechar">Cancelar</button><button class="prim" type="submit">Salvar</button></div></form>`,
    () => $("#cl-nome").focus(),
  );
}

async function salvarCliente(editar) {
  const nome = $("#cl-nome").value.trim(),
    tel = $("#cl-fone").value.trim(),
    lim = $("#cl-limite").value.trim();
  const endereco = $("#cl-end").value.trim(),
    observacao = $("#cl-obs").value.trim();
  const r = editar
    ? await enviar("PATCH", `/clientes/${encodeURIComponent(extrato.cliente.id)}`, {
        nome,
        telefone: tel || null,
        endereco: endereco || null,
        observacao: observacao || null,
        limiteCentavos: lim ? lerReais(lim) : null,
      })
    : await enviar("POST", "/clientes", {
        nome,
        telefone: tel || undefined,
        endereco: endereco || undefined,
        observacao: observacao || undefined,
        limiteCentavos: lim ? lerReais(lim) : undefined,
      });
  if (!r.ok) {
    $("#cl-aviso").innerHTML = `<p class="aviso">${esc(r.erro || "Não consegui salvar.")}</p>`;
    return;
  }
  fecharFolha();
  if (!editar && r.clienteId) location.hash = `cliente/${r.clienteId}`;
  await carregar();
  aviso(r.mensagem);
}

/* ------------------------------- Produtos ------------------------------- */
// Folha "Novo item / Editar item" do protótipo (docs/prototipo, folhaCatalogo). Sem o campo de retorno: o servidor não guarda.

function folhaProduto(p) {
  const i = p || { id: "", nome: "", preco: 0, custo: null };
  abrirFolha(
    p ? "Editar item" : "Novo item",
    `<form id="f-prod" class="stack" data-id="${esc(i.id)}">
    <label class="campo">Nome<input id="pr-nome" value="${esc(i.nome)}" required maxlength="80" autocomplete="off"></label>
    <div class="duas"><label class="campo">Preço (R$)<input id="pr-preco" inputmode="decimal" value="${i.preco ? reaisInput(i.preco) : ""}" required></label>
    <label class="campo">Custo ${vocabulario().porItem} (R$)<input id="pr-custo" inputmode="decimal" value="${i.custo != null ? reaisInput(i.custo) : ""}" placeholder="${vocabulario().custoExemplo}"></label></div>
    <p class="small muted" id="pr-margem"></p>
    <div id="pr-aviso"></div>
    <div class="folha-pe">${p ? '<button type="button" class="perigo" data-act="remover-produto">Excluir</button>' : ""}<button type="button" data-act="fechar">Cancelar</button><button class="prim" type="submit">Salvar</button></div></form>`,
    () => {
      $("#pr-preco").addEventListener("input", mostrarMargem);
      $("#pr-custo").addEventListener("input", mostrarMargem);
      mostrarMargem();
      $("#pr-nome").focus();
    },
  );
}

function mostrarMargem() {
  const pr = lerReais($("#pr-preco").value),
    txt = $("#pr-custo").value.trim(),
    cu = txt ? lerReais(txt) : null;
  $("#pr-margem").innerHTML =
    cu === null
      ? "Sem o custo, o Caderninho não calcula seu lucro."
      : pr > 0 && pr > cu
        ? `Margem: <b>${brl(pr - cu)}</b> ${vocabulario().porItem} (${pct((pr - cu) / pr)} do preço).`
        : `<span style="color:var(--perigo)">Preço igual ou abaixo do custo.</span>`;
}

async function salvarProdutoDoPainel(id) {
  const nome = $("#pr-nome").value.trim(),
    preco = $("#pr-preco").value.trim(),
    custo = $("#pr-custo").value.trim();
  const avisar = (m) => ($("#pr-aviso").innerHTML = `<p class="aviso">${esc(m)}</p>`);
  if (!nome) return avisar("Escreva o nome do item.");
  if (!preco) return avisar("Informe o preço.");
  const corpo = { nome, precoCentavos: lerReais(preco), custoCentavos: custo ? lerReais(custo) : null };
  const r = id ? await enviar("PATCH", `/produtos/${encodeURIComponent(id)}`, corpo) : await enviar("POST", "/produtos", corpo);
  if (!r.ok) return avisar(r.erro || "Não consegui salvar.");
  fecharFolha();
  await carregar();
  aviso("Item salvo");
}

// O protótipo exclui sem perguntar: o produto só sai do catálogo, as vendas antigas ficam.
async function removerProdutoDoPainel() {
  const id = $("#f-prod").dataset.id;
  const r = await enviar("DELETE", `/produtos/${encodeURIComponent(id)}`);
  if (!r.ok) return ($("#pr-aviso").innerHTML = `<p class="aviso">${esc(r.erro || "Não consegui excluir.")}</p>`);
  fecharFolha();
  await carregar();
  aviso("Item excluído");
}

/* -------------------------------- Eventos -------------------------------- */

document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el) return;
  const d = el.dataset;
  switch (d.act) {
    case "fechar":
      fecharFolha();
      break;
    case "nova-venda":
      folhaVenda(rota().tela === "cliente" ? extrato?.cliente.id : undefined);
      break;
    case "receber":
      if (extrato) folhaPagamento();
      break;
    case "nova-cliente":
      folhaCliente(false);
      break;
    case "editar-cliente":
      if (extrato) folhaCliente(true);
      break;
    case "novo-produto":
      folhaProduto(null);
      break;
    case "editar-produto":
      folhaProduto(dados.produtos.find((x) => x.id === d.id));
      break;
    case "remover-produto":
      removerProdutoDoPainel();
      break;
    case "cart-add": {
      const p = dados.produtos.find((x) => x.id === d.id);
      if (!p) break;
      const j = carrinho.find((x) => x.produtoId === p.id);
      if (j) j.qtd++;
      else carrinho.push({ produtoId: p.id, nome: p.nome, qtd: 1, preco: p.preco });
      desenharCarrinho();
      break;
    }
    case "cart-avulso":
      carrinho.push({ nome: "", qtd: 1, preco: 0 });
      desenharCarrinho();
      $(`#vd-carrinho input[data-k="${carrinho.length - 1}"]`)?.focus();
      break;
    case "cart-mais":
      carrinho[+d.k].qtd++;
      desenharCarrinho();
      break;
    case "cart-menos": {
      const k = +d.k;
      carrinho[k].qtd--;
      if (carrinho[k].qtd <= 0) carrinho.splice(k, 1);
      desenharCarrinho();
      break;
    }
    case "venda-repetida":
      salvarVenda(true);
      break;
    case "desfazer": {
      el.disabled = true;
      const r = await enviar("POST", "/desfazer");
      document.querySelector(".toast")?.remove();
      await carregar();
      aviso(r.ok ? r.mensagem : r.erro || "Não consegui desfazer.");
      break;
    }
  }
});

document.addEventListener("submit", (ev) => {
  ev.preventDefault();
  if (ev.target.id === "f-venda") salvarVenda();
  else if (ev.target.id === "f-pag") salvarPagamento();
  else if (ev.target.id === "f-cli") salvarCliente(Boolean(ev.target.dataset.editar));
  else if (ev.target.id === "f-prod") salvarProdutoDoPainel(ev.target.dataset.id);
});
folha().addEventListener("click", (ev) => {
  if (ev.target === folha()) fecharFolha();
});
