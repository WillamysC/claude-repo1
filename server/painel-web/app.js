"use strict";
// Painel do Caderninho. Estado, navegação por #, carregamento e eventos.
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, app.js.
let dados = null,
  extrato = null,
  busca = "";

async function render() {
  const { tela, id } = rota();
  renderAbas(tela);
  const telas = { inicio: telaInicio, fiado: telaFiado, clientes: telaClientes, cliente: telaCliente, lucro: telaLucro };
  if (tela === "cliente" && (!extrato || extrato.cliente.id !== id)) {
    extrato = null;
    $("#app").innerHTML = telaCliente();
    try {
      extrato = await api(`/clientes/${encodeURIComponent(id)}`);
    } catch (e) {
      return erro(e);
    }
  }
  $("#app").innerHTML = (telas[tela] || telaInicio)();
  document.title = `${dados.negocio.nome || "Caderninho"} · Caderninho`;
  const bi = $("#busca");
  if (bi)
    bi.addEventListener("input", (ev) => {
      busca = ev.target.value;
      $("#lista-clientes").innerHTML = listaClientes();
    });
  if (tela === "lucro") {
    ["#sm-preco", "#sm-custo", "#sm-fixos"].forEach((s) => $(s).addEventListener("input", simular));
    simular();
  }
}

async function carregar() {
  try {
    dados = await api();
    extrato = null;
    await render();
  } catch (e) {
    erro(e);
  }
}

document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el) return;
  if (el.dataset.act === "atualizar") {
    $("#app").innerHTML = `<p class="carregando" id="carregando">Atualizando…</p>`;
    await carregar();
    aviso("Atualizado");
  }
  if (el.dataset.act === "copiar" && extrato?.cobranca) {
    try {
      await navigator.clipboard.writeText(extrato.cobranca.texto);
      aviso("Mensagem copiada");
    } catch {
      aviso('Não deu para copiar. Abra "Ver a mensagem" e copie à mão.');
    }
  }
});
window.addEventListener("hashchange", () => {
  if (dados) {
    render();
    window.scrollTo(0, 0);
  }
});
// Ao voltar para o app (ex.: depois de anotar no chat), busca os dados de novo.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && dados) carregar();
});
carregar();
