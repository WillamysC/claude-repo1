"use strict";
// Painel do Caderninho. Estado, navegação por #, carregamento e eventos.
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, logomarca.js, equipe.js, acesso.js, ajustes.js, app.js.
let dados = null,
  extrato = null,
  busca = "";

/** Telas com dados próprios, buscados só quando a pessoa abre. */
const TELAS_SOB_DEMANDA = {
  equipe: { pronta: () => equipe, abrir: abrirEquipe },
  acesso: { pronta: () => meuAcesso, abrir: abrirAcesso },
  ajustes: { pronta: () => ajustes, abrir: abrirAjustes },
};
/** Voltar para o app (ex.: depois de copiar a chave Pix no banco) não pode apagar o que está sendo digitado aqui. */
const TELAS_COM_FORMULARIO = ["acesso", "ajustes"];

async function render() {
  const { tela: pedida, id } = rota();
  // Lucro, Equipe e Ajustes só aparecem para quem pode (o servidor também não manda os dados nem aceita as ações).
  const bloqueada =
    (pedida === "lucro" && !dados.voce.verLucro) ||
    (pedida === "equipe" && !dados.voce.gerirEquipe) ||
    (pedida === "ajustes" && !dados.voce.configurar) ||
    (pedida === "acesso" && !dados.temLogin);
  const tela = bloqueada ? "inicio" : pedida;
  renderAbas(tela);
  const telas = {
    inicio: telaInicio,
    fiado: telaFiado,
    clientes: telaClientes,
    cliente: telaCliente,
    lucro: telaLucro,
    equipe: telaEquipe,
    acesso: telaAcesso,
    ajustes: telaAjustes,
  };
  const sobDemanda = TELAS_SOB_DEMANDA[tela];
  if (sobDemanda && !sobDemanda.pronta()) {
    $("#app").innerHTML = telas[tela]();
    try {
      await sobDemanda.abrir();
    } catch (e) {
      return erro(e);
    }
  }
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
    equipe = null;
    meuAcesso = null;
    ajustes = null;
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
  if (document.visibilityState === "visible" && dados && !TELAS_COM_FORMULARIO.includes(rota().tela)) carregar();
});
carregar();
