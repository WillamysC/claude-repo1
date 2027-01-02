"use strict";
// Painel do Caderninho. Logomarca do negócio: mostrar no cabeçalho, e a dona escolher, trocar ou remover.
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, logomarca.js, equipe.js, acesso.js, app.js.
const LOGOMARCA_LADO = 256;
let logomarcaNova = "";

const enderecoLogomarca = () => (dados.negocio.logomarca ? `${API}/logomarca?v=${encodeURIComponent(dados.negocio.logomarca)}` : "");
const podeTrocarLogomarca = () => dados.voce.papel === "dono";

/** A imagem ou, sem ela, as iniciais do negócio. `alt` vazio: o nome do negócio já está escrito ao lado. */
function seloLogomarca(src = enderecoLogomarca()) {
  return src
    ? `<img class="logomarca" src="${esc(src)}" alt="">`
    : `<span class="logomarca iniciais" aria-hidden="true">${esc(iniciais(dados.negocio.nome || "Caderninho"))}</span>`;
}

/** Cabeçalho da tela inicial: a logomarca maior, que a dona toca para trocar. */
function seloInicio() {
  if (!podeTrocarLogomarca()) return seloLogomarca();
  const rotulo = dados.negocio.logomarca ? "Trocar a logomarca" : "Colocar a logomarca";
  return `<button type="button" class="selo" data-act="logomarca" aria-label="${rotulo}" title="${rotulo}">${seloLogomarca()}</button>`;
}

function folhaLogomarca() {
  logomarcaNova = "";
  const tem = Boolean(dados.negocio.logomarca);
  abrirFolha(
    "Logomarca do negócio",
    `<form id="f-logomarca" class="stack" style="gap:14px">
    <div class="previa-logomarca" id="lg-previa">${seloLogomarca()}</div>
    <label class="campo">Escolha a imagem<input id="lg-arquivo" type="file" accept="image/png,image/jpeg,image/webp"></label>
    <p class="small muted">Aparece no painel para você e para a equipe. Fica melhor uma imagem quadrada.</p>
    <div id="lg-aviso"></div>
    <div class="folha-pe">${tem ? '<button type="button" class="perigo" data-act="remover-logomarca">Remover</button>' : ""}<button type="button" data-act="fechar">Cancelar</button><button class="prim" type="submit" disabled>Salvar</button></div></form>`,
    () => $("#lg-arquivo").addEventListener("change", escolherLogomarca),
  );
}

function avisoLogomarca(txt) {
  $("#lg-aviso").innerHTML = txt ? `<p class="aviso">${esc(txt)}</p>` : "";
}

/** Reduz no aparelho: foto de celular tem vários MB, e o painel mostra a imagem pequena. PNG mantém o fundo transparente. */
async function reduzirImagem(arquivo) {
  const img = await createImageBitmap(arquivo);
  const escala = Math.min(1, LOGOMARCA_LADO / Math.max(img.width, img.height));
  const tela = document.createElement("canvas");
  tela.width = Math.max(1, Math.round(img.width * escala));
  tela.height = Math.max(1, Math.round(img.height * escala));
  const pincel = tela.getContext("2d");
  pincel.imageSmoothingQuality = "high";
  pincel.drawImage(img, 0, 0, tela.width, tela.height);
  return tela.toDataURL("image/png");
}

async function escolherLogomarca(ev) {
  const arquivo = ev.target.files[0];
  logomarcaNova = "";
  avisoLogomarca("");
  try {
    if (arquivo) logomarcaNova = await reduzirImagem(arquivo);
  } catch {
    avisoLogomarca("Não consegui abrir essa imagem. Tente uma foto ou um arquivo PNG ou JPG.");
  }
  // A folha pode ter sido fechada enquanto a imagem era reduzida.
  if (!$("#lg-previa")) return;
  $("#lg-previa").innerHTML = seloLogomarca(logomarcaNova || undefined);
  $('#f-logomarca button[type="submit"]').disabled = !logomarcaNova;
}

// Não usa gravou(): o botão Desfazer de lá desfaz o último lançamento do caderno, não a logomarca.
async function gravarLogomarca(metodo, corpo) {
  const r = await enviar(metodo, "/logomarca", corpo);
  if (!r.ok) return avisoLogomarca(r.erro || "Não consegui salvar.");
  fecharFolha();
  await carregar();
  aviso(r.mensagem);
}

document.addEventListener("submit", async (ev) => {
  if (ev.target.id !== "f-logomarca") return;
  ev.preventDefault();
  const botao = ev.target.querySelector('button[type="submit"]');
  botao.disabled = true;
  try {
    await gravarLogomarca("PUT", { imagem: logomarcaNova });
  } catch {
    avisoLogomarca("Sem conexão. Tente de novo.");
  } finally {
    botao.disabled = false;
  }
});
document.addEventListener("click", (ev) => {
  const acao = ev.target.closest("[data-act]")?.dataset.act;
  if (acao === "logomarca") folhaLogomarca();
  if (acao === "remover-logomarca" && confirm("Remover a logomarca do painel?"))
    gravarLogomarca("DELETE").catch(() => avisoLogomarca("Sem conexão. Tente de novo."));
});
