"use strict";
// Painel do Caderninho. Utilitários: formatação, ícones, chamadas à API e a conta do ponto de equilíbrio.
// Scripts comuns carregados em ordem: util.js, telas.js, acoes.js, app.js.
// Os dados vêm de /api/painel/<token>; o que grava está em acoes.js.
const TOKEN = location.pathname.split("/").filter(Boolean)[1] || "";
// Com login, o endereço traz o id do negócio (uuid) e quem vale é o cookie; com link secreto, traz o código.
const POR_LOGIN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(TOKEN);
const API = `/api/painel/${encodeURIComponent(TOKEN)}`;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const brl = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (x) => `${Math.round(x * 100)}%`;
const dataCurta = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SEM = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dataLonga = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${SEM[new Date(y, m - 1, d).getDay()]}, ${dataCurta(iso)}`;
};
const diasAte = (iso, hoje) => Math.round((Date.parse(hoje) - Date.parse(iso)) / 86400000);
const quando = (iso, hoje) => {
  const n = diasAte(iso, hoje);
  return n === 0 ? "hoje" : n === 1 ? "ontem" : `há ${n} dias`;
};
const iniciais = (n) =>
  (
    String(n || "?")
      .replace(/[^\p{L}\s]/gu, " ")
      .trim() || "?"
  )
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
const fone = (d) => {
  const m = String(d || "").match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d || "";
};
/** Para comparar nomes sem ligar para acento, maiúscula e espaço (mesma regra de normalizar, no servidor). */
const semAcento = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
/** Palavras de cada ramo (mesma ideia de src/dominio/ramo.ts). Só o texto muda; as contas são as mesmas. */
const VOCABULARIOS = {
  produtos: {
    unidades: "unidades",
    porItem: "por unidade",
    oItem: "produto",
    catalogo: "Produtos, preços e custos",
    custoInclui: "ingredientes, saquinho, gás, taxa da maquininha",
    custoExemplo: "ingredientes, embalagem…",
    contaExemplo: "luz do freezer",
    avulso: "O que levou",
    observacao: "paga dia 5, prefere maracujá",
  },
  servicos: {
    unidades: "serviços",
    porItem: "por serviço",
    oItem: "serviço",
    catalogo: "Serviços, preços e custos",
    custoInclui: "material, deslocamento, taxa da maquininha",
    custoExemplo: "material, deslocamento…",
    contaExemplo: "aluguel da sala",
    avulso: "O que foi feito",
    observacao: "paga dia 5, prefere de manhã",
  },
};
const vocabulario = () => VOCABULARIOS[dados.negocio.ramo];
const descItens = (itens) => (itens || []).map((i) => `${i.qtd} ${i.nome}`).join(" + ") || "compra";
const ICO_WA = `<svg class="wa-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.6 11.6 0 0 0 4.4 3.9c1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.7-.3Z"/></svg>`;
const ICONES = {
  inicio:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  fiado:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h11l3 3v15H5z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>',
  clientes:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/></svg>',
  vender:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  lucro:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h18"/><path d="m4 16 5-5 4 3 7-8"/><path d="M15 6h5v5"/></svg>',
};

async function api(caminho = "") {
  const lento = setTimeout(() => {
    const el = $("#carregando");
    if (el) el.textContent = "Acordando o servidor… isso pode levar até 1 minuto na primeira vez.";
  }, 4000);
  try {
    const r = await fetch(API + caminho, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && POR_LOGIN) location.replace(`/entrar?negocio=${TOKEN}`);
    if (!r.ok) throw Object.assign(new Error(j.erro || "Não consegui carregar."), { status: r.status });
    return j;
  } finally {
    clearTimeout(lento);
  }
}

function contaPE(preco, custo, fixos) {
  const margem = preco > 0 ? (preco - custo) / preco : 0;
  if (margem <= 0) return { margem, pe: null, unidades: null };
  const pe = Math.round(fixos / margem);
  return { margem, pe, unidades: Math.ceil(pe / preco) };
}
const lerReais = (s) => {
  const t = String(s || "")
    .trim()
    .replace(/\s/g, "");
  const v = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

function aviso(txt) {
  document.querySelector(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = txt;
  t.setAttribute("role", "status");
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2400);
}
