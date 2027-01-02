"use strict";
// Painel do Caderninho. Comprovante da venda pelo WhatsApp: logo depois de anotar e, mais tarde, pelo histórico da cliente.
// O texto e o link vêm prontos do servidor; a dona confere e envia do próprio número.

function corpoComprovante(comprovante, temTelefone) {
  return `<div class="previa">${esc(comprovante.texto)}</div>
    ${temTelefone ? "" : '<p class="small muted">Sem telefone: o WhatsApp vai pedir para você escolher o contato.</p>'}
    <div class="folha-pe"><button type="button" data-act="fechar">Agora não</button><a class="btn wa" data-act="fechar" href="${esc(comprovante.link)}" target="_blank" rel="noopener noreferrer">${ICO_WA}Enviar comprovante</a></div>`;
}

/** Venda gravada: oferece o comprovante. O Desfazer aparece ao fechar, porque a folha cobre o aviso. */
async function vendaAnotada(r) {
  const limite = r.passouLimite ? '<p class="aviso">Passou do limite de fiado.</p>' : "";
  abrirFolha(
    "Venda anotada ✓",
    `<div class="stack" style="gap:14px"><p class="quebra">${esc(r.mensagem.replace(/^✅ /, ""))}</p>${limite}
    <p class="small muted">Quer mandar o comprovante? A mensagem abre no WhatsApp para você conferir antes de enviar.</p>${corpoComprovante(r.comprovante, r.temTelefone)}</div>`,
  );
  folha().addEventListener("close", () => avisoComDesfazer(r.mensagem), { once: true });
  await carregar();
}

async function abrirComprovante(vendaId) {
  const comprovante = await api(`/vendas/${encodeURIComponent(vendaId)}/comprovante`);
  abrirFolha(
    "Comprovante da venda",
    `<div class="stack" style="gap:14px">${corpoComprovante(comprovante, extrato.cliente.telefone)}</div>`,
  );
}

document.addEventListener("click", async (ev) => {
  const el = ev.target.closest('[data-act="comprovante"]');
  if (!el) return;
  el.disabled = true;
  try {
    await abrirComprovante(el.dataset.id);
  } catch (e) {
    aviso(e instanceof TypeError ? "Sem conexão. Tente de novo." : e.message);
  } finally {
    el.disabled = false;
  }
});
