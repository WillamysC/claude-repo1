"use strict";
// Painel do Caderninho. Telas: cada função devolve o HTML de uma tela a partir de `dados`/`extrato`.
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, app.js.
function rota() {
  const h = location.hash.replace(/^#\/?/, "");
  const [tela, id] = h.split("/");
  return { tela: tela || "inicio", id };
}

function renderAbas(atual) {
  // Mesma barra do app: Vender no centro, em destaque.
  const ab = [
    ["inicio", "Início"],
    ["clientes", "Clientes"],
    ["vender", "Vender"],
    ["fiado", "Fiado"],
    ["lucro", "Lucro"],
  ];
  $("#abas").innerHTML = ab
    .filter(([k]) => k !== "lucro" || dados.voce.verLucro)
    .map(([k, r]) =>
      k === "vender"
        ? `<button type="button" class="vender" data-act="nova-venda"><span class="bola">${ICONES.vender}</span>${r}</button>`
        : `<a href="#${k}" ${atual === k || (atual === "cliente" && k === "clientes") ? 'aria-current="page"' : ""}>${ICONES[k]}${r}</a>`,
    )
    .join("");
}

// Nas outras telas o selo só aparece com logomarca: as iniciais soltas ao lado de "Fiado" não dizem nada.
function cabecalho(titulo, sub, extra = "", selo = dados.negocio.logomarca ? seloLogomarca() : "") {
  return `<header class="top"><div class="row grow">${selo}<div class="stack grow" style="gap:2px"><span class="small muted">${esc(sub)}</span><h1>${esc(titulo)}</h1></div></div>
    <div class="row" style="gap:6px">${extra}<button class="mini" data-act="atualizar" aria-label="Atualizar">Atualizar</button></div></header>`;
}

const botaoAjustes = (rotulo = "Ajustes") => (dados.voce.configurar ? `<a class="btn mini" href="#ajustes">${rotulo}</a>` : "");

function botaoCobrar(cob, rotulo = "Cobrar", extra = "mini") {
  return cob ? `<a class="btn wa ${extra}" href="${esc(cob.link)}" target="_blank" rel="noopener noreferrer">${ICO_WA}${rotulo}</a>` : "";
}

function cartaoMeta(m) {
  if (m.margem === null || !m.fixos || m.pontoEquilibrio === null) {
    return `<a class="card" href="#lucro" style="text-decoration:none;color:inherit"><span class="eyebrow">Lucro do mês</span><b>Quanto você precisa vender pra ter lucro?</b>
      <span class="small muted">Informe o custo dos produtos e as contas fixas do mês, e o Caderninho faz a conta.</span></a>`;
  }
  const prog = Math.min(1, m.receita / m.pontoEquilibrio),
    passou = m.receita >= m.pontoEquilibrio;
  return `<a class="card" href="#lucro" style="text-decoration:none;color:inherit">
    <div class="row between"><span class="eyebrow">Ponto de equilíbrio de ${esc(m.nome)}</span><span class="small muted num">${brl(m.receita)} de ${brl(m.pontoEquilibrio)}</span></div>
    <div class="barra ${passou ? "ok" : ""}" role="img" aria-label="${Math.round(prog * 100)}% do ponto de equilíbrio"><i style="width:${(prog * 100).toFixed(1)}%"></i></div>
    <b>${passou ? `Passou do empate: lucro estimado de ${brl(m.resultado)}` : `Faltam ${brl(m.faltaParaEmpatar)}${m.faltaUnidades ? ` (≈ ${m.faltaUnidades} unidades)` : ""} pra empatar`}</b>
    <span class="small muted">${passou ? "Cada venda a mais agora é lucro." : m.diasRestantes > 0 ? `${m.diasRestantes} dias pela frente.` : "Hoje é o último dia do mês."}</span></a>`;
}

function telaInicio() {
  const d = dados,
    m = d.mes;
  const cobrar = d.fiado.devedores.filter((x) => x.dias >= d.negocio.diasCobrar);
  let h = cabecalho(d.negocio.nome || "Caderninho", dataLonga(d.hoje), botaoAjustes(), seloInicio());
  h += `<section class="stats" aria-label="Resumo">
    <div class="stat fiado"><span class="eyebrow">No fiado</span><b>${brl(d.fiado.total)}</b><span class="small">${d.fiado.devedores.length} cliente${d.fiado.devedores.length === 1 ? "" : "s"}</span></div>
    <div class="stat"><span class="eyebrow">Vendido em ${esc(m.nome)}</span><b>${brl(m.receita)}</b><span class="small muted">${m.vendas} venda${m.vendas === 1 ? "" : "s"}</span></div>
    <div class="stat"><span class="eyebrow">Recebido em ${esc(m.nome)}</span><b>${brl(m.recebido)}</b><span class="small muted">na hora + pagamentos</span></div></section>`;
  if (d.voce.verLucro) h += cartaoMeta(m);
  if (d.voce.gerirEquipe)
    h += `<a class="card" href="#equipe" style="text-decoration:none;color:inherit"><span class="eyebrow">Equipe</span><b>Quem anota no caderno</b>
      <span class="small muted">Adicione ajudantes, cada uma com o próprio acesso. Lucro e custos continuam só seus.</span></a>`;
  h += `<section class="secao"><div><h2>Pra cobrar</h2><p class="small muted">fiado com ${d.negocio.diasCobrar} dia${d.negocio.diasCobrar === 1 ? "" : "s"} ou mais</p></div><div class="lista">${
    cobrar.length ? cobrar.slice(0, 8).map(itemDevedor).join("") : `<p class="vazio">Ninguém com fiado atrasado. 👌</p>`
  }</div></section>`;
  if (!d.negocio.temPix && d.voce.configurar)
    h += `<p class="aviso">A cobrança sai sem Pix. Para incluir, <a href="#ajustes">cadastre sua chave em Ajustes</a>.</p>`;
  h += cartaoMeuAcesso();
  return h;
}

function itemDevedor(x) {
  const faixa = x.dias >= 30 ? "perigo" : x.dias >= dados.negocio.diasCobrar ? "alerta" : "neutro";
  return `<div class="item"><div class="avatar">${esc(iniciais(x.nome))}</div>
    <a class="grow" href="#cliente/${esc(x.id)}" style="text-decoration:none;color:inherit;min-width:0"><p>${esc(x.nome)}</p>
      <p class="small muted">${x.desde ? `desde ${dataCurta(x.desde)} · ` : ""}<span class="chip ${faixa}">${x.dias} dia${x.dias === 1 ? "" : "s"}</span>${x.limite && x.saldo > x.limite ? ' <span class="chip perigo">acima do limite</span>' : ""}</p></a>
    <div class="stack" style="gap:6px;align-items:flex-end"><span class="valor">${brl(x.saldo)}</span>${botaoCobrar(x.cobranca)}</div></div>`;
}

function telaFiado() {
  const f = dados.fiado;
  return (
    cabecalho("Fiado", "quem está devendo") +
    `<section class="stat fiado" style="padding:16px;border-radius:var(--r)"><span class="eyebrow">Total na rua</span><b style="font-size:1.8rem">${brl(f.total)}</b><span class="small">${f.devedores.length} cliente${f.devedores.length === 1 ? "" : "s"}</span></section>
     <div class="lista">${f.devedores.length ? f.devedores.map(itemDevedor).join("") : `<p class="vazio">Ninguém devendo. Caderninho limpo! ✨</p>`}</div>
     <p class="small muted">O botão <b>Cobrar</b> abre o WhatsApp com a mensagem pronta, a lista do que está em aberto e o Pix com o valor. Você confere e envia.</p>`
  );
}

function listaClientes() {
  const q = semAcento(busca);
  const l = dados.clientes.filter((c) => !q || semAcento(c.nome).includes(q) || (c.telefone || "").includes(q.replace(/\D/g, "") || "§"));
  if (!l.length)
    return `<p class="vazio">${dados.clientes.length ? "Ninguém encontrado." : "Nenhum cliente ainda. As clientes aparecem aqui quando você anota uma venda no chat."}</p>`;
  return l
    .map(
      (c) => `<a class="item" href="#cliente/${esc(c.id)}"><div class="avatar">${esc(iniciais(c.nome))}</div>
    <div class="grow"><p>${esc(c.nome)}</p><p class="small muted">${esc(fone(c.telefone)) || "sem telefone"}${c.endereco ? " · " + esc(c.endereco) : ""}${c.ultimaCompra ? ` · comprou ${quando(c.ultimaCompra, dados.hoje)}` : ""}</p></div>
    ${c.saldo > 0 ? `<span class="chip fiado num">${brl(c.saldo)}</span>` : c.saldo < 0 ? `<span class="chip ok num">crédito ${brl(-c.saldo)}</span>` : ""}</a>`,
    )
    .join("");
}

function telaClientes() {
  return (
    cabecalho("Clientes", `${dados.clientes.length} no caderno`) +
    `<div class="row"><input id="busca" type="search" placeholder="Buscar por nome ou telefone" value="${esc(busca)}" aria-label="Buscar cliente"><button class="prim" data-act="nova-cliente">+ Cliente</button></div>
     <div class="lista" id="lista-clientes">${listaClientes()}</div>`
  );
}

function telaCliente() {
  if (!extrato) return `<p class="carregando" id="carregando">Abrindo o extrato…</p>`;
  const e = extrato,
    c = e.cliente,
    hoje = dados.hoje;
  const hist = e.historico
    .map((l) => {
      const tipo = l.tipo === "compra" ? (l.fiado > 0 ? "fiado" : "venda") : l.tipo;
      const desc =
        l.tipo === "compra"
          ? descItens(l.itens)
          : l.tipo === "pagamento"
            ? `Pagamento${l.forma ? ` (${l.forma === "cartao" ? "cartão" : l.forma})` : ""}`
            : "Ajuste";
      const sub =
        l.tipo === "compra"
          ? l.fiado > 0
            ? l.total > l.fiado
              ? `pagou ${brl(l.total - l.fiado)}, ${brl(l.fiado)} no fiado`
              : "no fiado"
            : "pago"
          : "";
      const val =
        l.tipo === "pagamento"
          ? `<span class="valor" style="color:var(--ok)">− ${brl(l.valor)}</span>`
          : `<span class="valor">${brl(l.total ?? l.valor)}</span>`;
      return `<div class="item" style="align-items:flex-start"><span class="marca ${tipo}"></span><div class="grow"><p>${esc(desc)}</p><p class="small muted">${dataLonga(l.data)}${sub ? " · " + sub : ""}${dados.voce.mostrarAutor && l.autor ? ` · por ${esc(l.autor)}` : ""}</p></div>${l.tipo === "compra" ? `<div class="stack" style="gap:6px;align-items:flex-end">${val}<button type="button" class="mini" data-act="comprovante" data-id="${esc(l.id)}">Comprovante</button></div>` : val}</div>`;
    })
    .join("");
  return `<header class="top"><a class="link" href="#clientes">‹ Clientes</a><div class="row" style="gap:6px"><button class="mini" data-act="editar-cliente">Editar</button><button class="mini" data-act="atualizar">Atualizar</button></div></header>
  <section class="card">
    <div class="row"><div class="avatar" style="width:52px;height:52px;font-size:1.1rem">${esc(iniciais(c.nome))}</div>
      <div class="grow"><h1 style="font-size:1.4rem">${esc(c.nome)}</h1><p class="small muted">${esc(fone(c.telefone)) || "sem telefone cadastrado"}${c.endereco ? " · " + esc(c.endereco) : ""}</p></div></div>
    ${c.observacao ? `<p class="nota">📝 ${esc(c.observacao)}</p>` : ""}
    <div><span class="eyebrow">${e.saldo > 0 ? "Deve" : e.saldo < 0 ? "Tem crédito" : "Saldo"}</span><div class="saldo-grande ${e.saldo > 0 ? "deve" : ""}">${brl(Math.abs(e.saldo))}</div>
      <p class="small muted">${c.limite ? `limite de fiado ${brl(c.limite)}` : "sem limite de fiado"}${c.limite && e.saldo > c.limite ? ' · <span class="chip perigo">passou do limite</span>' : ""}</p></div>
    <div class="acoes"><button class="prim" data-act="nova-venda">Nova venda</button>${e.saldo > 0 ? '<button data-act="receber">Receber pagamento</button>' : ""}</div>
    ${
      e.cobranca
        ? `<div class="row wrapr">${botaoCobrar(e.cobranca, "Cobrar no WhatsApp", "")}<button data-act="copiar">Copiar mensagem</button></div>
      <details><summary class="small muted" style="cursor:pointer">Ver a mensagem</summary><div class="previa" style="margin-top:8px">${esc(e.cobranca.texto)}</div></details>
      ${c.telefone ? "" : '<p class="small muted">Sem telefone: o WhatsApp vai pedir para você escolher o contato.</p>'}`
        : ""
    }
  </section>
  ${
    e.abertos.length
      ? `<section class="secao"><div><h2>Em aberto</h2><p class="small muted">do mais antigo pro mais novo</p></div><div class="lista">${e.abertos
          .map(
            (a) =>
              `<div class="item"><div class="grow"><p>${esc(descItens(a.itens))}</p><p class="small muted">${dataLonga(a.data)} · ${quando(a.data, hoje)}</p></div><span class="valor">${brl(a.resta)}</span></div>`,
          )
          .join("")}</div></section>`
      : ""
  }
  <section class="secao"><h2>Histórico</h2><div class="lista">${hist || '<p class="vazio">Nada anotado ainda.</p>'}</div></section>`;
}

function telaLucro() {
  const m = dados.mes,
    d = dados;
  const ok = m.margem !== null && m.fixos > 0 && m.pontoEquilibrio !== null;
  let h = cabecalho("Lucro", `mês de ${m.nome}`);
  if (ok) {
    const passou = m.receita >= m.pontoEquilibrio,
      prog = Math.min(1, m.receita / m.pontoEquilibrio);
    h += `<section class="card">
      <p class="resultado ${passou ? "lucro" : ""}">${passou ? `Lucro estimado: ${brl(m.resultado)}` : `Faltam ${brl(m.faltaParaEmpatar)} pra empatar`}</p>
      <div class="barra ${passou ? "ok" : ""}"><i style="width:${(prog * 100).toFixed(1)}%"></i></div>
      <p class="small muted">Ponto de equilíbrio: <b>${brl(m.pontoEquilibrio)}</b>${m.unidadesPE ? ` ≈ <b>${m.unidadesPE} unidades</b> no mês` : ""}.${!passou && m.faltaUnidades && m.diasRestantes > 0 ? ` Faltam ≈ ${m.faltaUnidades} em ${m.diasRestantes} dias (≈ ${Math.ceil(m.faltaUnidades / m.diasRestantes)} por dia).` : ""}</p>
      <div class="conta">
        <span>Vendido no mês</span><span>${brl(m.receita)}</span>
        <span>− Custo do que foi vendido</span><span>${brl(m.custoVariavel)}</span>
        <span>= Margem de contribuição (${pct(m.margem)})</span><span>${brl(m.contribuicao)}</span>
        <span>− Contas fixas</span><span>${brl(m.fixos)}</span>
        <span class="total">= Resultado do mês</span><span class="total" style="color:${m.resultado >= 0 ? "var(--ok)" : "var(--perigo)"}">${brl(m.resultado)}</span>
      </div>
      ${m.metaFaturamento ? `<p class="small">Para lucrar <b>${brl(d.negocio.metaLucro)}</b> no mês, a meta de vendas é <b>${brl(m.metaFaturamento)}</b>.</p>` : ""}
      ${m.noFiado > 0 ? `<p class="aviso">${brl(m.noFiado)} das vendas deste mês ficaram no fiado. O lucro só vira dinheiro no bolso quando o fiado volta.</p>` : ""}
      ${m.receitaSemCusto > 0 ? `<p class="small muted">${brl(m.receitaSemCusto)} em vendas de itens sem custo informado: usei a margem média dos outros.</p>` : ""}
    </section>`;
  } else {
    h += `<section class="card"><h2>Quanto você precisa vender pra ter lucro?</h2>
      <p class="small">São dois números: <b>quanto custa cada produto</b> (no catálogo abaixo) e <b>as contas fixas do mês</b> (luz, gás, MEI), que você cadastra logo abaixo. Com eles aparece aqui o ponto de equilíbrio: quanto vender para ficar no zero a zero.</p></section>`;
  }
  h += `<section class="secao"><div class="secao-head"><h2>Contas fixas</h2>${botaoAjustes(m.contasFixas.length ? "Editar" : "Cadastrar")}</div><div class="lista">${
    m.contasFixas
      .map((f) => `<div class="item"><div class="grow"><p>${esc(f.nome)}</p></div><span class="valor">${brl(f.valor)}</span></div>`)
      .join("") || `<p class="vazio">Nenhuma conta fixa cadastrada.</p>`
  }</div></section>`;
  h += secaoProdutos(d.produtos, m.fixos);
  const ex = d.produtos.find((p) => p.custo != null) || { preco: 800, custo: 299 };
  const v = (c) => (c / 100).toFixed(2).replace(".", ",");
  h += `<section class="card"><h2>E se eu mudar o preço?</h2><p class="small muted">Simulação: não muda nada no caderno.</p>
    <div class="duas"><label class="campo">Vendo por (R$)<input id="sm-preco" inputmode="decimal" value="${v(ex.preco)}"></label><label class="campo">Custa (R$)<input id="sm-custo" inputmode="decimal" value="${v(ex.custo)}"></label></div>
    <label class="campo">Contas fixas do mês (R$)<input id="sm-fixos" inputmode="decimal" value="${v(m.fixos || 100000)}"></label>
    <div class="tres" id="sm-saida"></div>
    <div class="formula">Margem = (preço − custo) ÷ preço · Ponto de equilíbrio = fixos ÷ margem · Unidades = ponto de equilíbrio ÷ preço</div></section>`;
  return h;
}

// Mesma tabela do protótipo (docs/prototipo): linha inteira tocável; sem custo, botão "Informar custo"
// (à esquerda, e não à direita como lá, para não sumir na rolagem lateral do celular).
function linhaProduto(p, fixos) {
  const abrir = `data-act="editar-produto" data-id="${esc(p.id)}"`;
  if (p.custo == null)
    return `<tr><td>${esc(p.nome)}</td><td>${brl(p.preco)}</td><td colspan="3" style="text-align:left"><button type="button" class="mini" ${abrir}>Informar custo</button></td></tr>`;
  const c = contaPE(p.preco, p.custo, fixos);
  const ruim = c.margem <= 0;
  return `<tr class="clicavel" ${abrir}><td>${esc(p.nome)}</td><td>${brl(p.preco)}</td><td>${brl(p.custo)}</td><td>${ruim ? '<span class="chip perigo">prejuízo</span>' : `${brl(p.preco - p.custo)} · ${pct(c.margem)}`}</td><td>${ruim || !fixos ? "—" : c.unidades}</td></tr>`;
}

function secaoProdutos(produtos, fixos) {
  const corpo = produtos.length
    ? `<div class="tabela"><table><thead><tr><th>Item</th><th>Preço</th><th>Custo</th><th>Margem</th><th>Pra empatar*</th></tr></thead><tbody>${produtos.map((p) => linhaProduto(p, fixos)).join("")}</tbody></table></div>
    <p class="small muted">* Quantos seria preciso vender no mês, só desse item, para pagar os custos fixos. No custo entra tudo que acompanha cada venda: ingredientes, saquinho, gás, taxa da maquininha.</p>`
    : `<div class="lista"><p class="vazio">Cadastre seus produtos com preço e custo.</p></div>`;
  return `<section class="secao"><div class="secao-head"><div><h2>Margem de cada produto</h2><p class="small muted">toque para mudar preço ou custo</p></div><button class="mini prim" data-act="novo-produto">+ Item</button></div>${corpo}</section>`;
}

function simular() {
  const out = $("#sm-saida");
  if (!out) return;
  const c = contaPE(lerReais($("#sm-preco").value), lerReais($("#sm-custo").value), lerReais($("#sm-fixos").value));
  out.innerHTML =
    c.pe === null
      ? `<div style="grid-column:1/-1"><b style="color:var(--perigo);font-size:1rem">Preço abaixo do custo: cada venda dá prejuízo.</b></div>`
      : `<div><span class="eyebrow">Margem</span><b>${(c.margem * 100).toFixed(1).replace(".", ",")}%</b></div><div><span class="eyebrow">Empate</span><b>${brl(c.pe)}</b></div><div><span class="eyebrow">Unidades</span><b>${c.unidades}</b></div>`;
}

function erro(e) {
  const vencido = e.status === 401;
  $("#app").innerHTML =
    `<section class="card"><h1 style="font-size:1.3rem">${vencido ? "Link vencido ou inválido" : "Não consegui abrir o caderno"}</h1>
    <p>${vencido ? 'Peça um link novo no chat: <b>"me manda o painel do Caderninho"</b>.' : esc(e.message)}</p>
    ${vencido ? "" : '<button data-act="atualizar">Tentar de novo</button>'}</section>`;
  $("#abas").innerHTML = "";
}
