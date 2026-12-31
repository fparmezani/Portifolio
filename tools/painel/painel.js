import { exigirCadastro, barraDoUsuario, accessToken, toolsApiBase } from "../auth.js?v=16";

const PRECO_PACOTE = 17.99; // mesmo valor de auth.js
const $ = (id) => document.getElementById(id);
const num = (n) => n.toLocaleString("pt-BR");
const reais = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const plural = (n, um, varios) => `${num(n)} ${n === 1 ? um : varios}`;
const diaCurto = (iso) => iso.slice(8) + "/" + iso.slice(5, 7);

function no(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos);
  return e;
}
function svg(tag, attrs = {}, texto) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (texto != null) e.textContent = texto;
  return e;
}

function mostrarDica(alvo, valor, dia) {
  const dica = $("dica");
  dica.replaceChildren(no("strong", { textContent: valor }), ` em ${dia}`);
  dica.hidden = false;
  const r = alvo.getBoundingClientRect();
  const x = r.left + r.width / 2 - dica.offsetWidth / 2;
  dica.style.left = Math.max(8, Math.min(x, innerWidth - dica.offsetWidth - 8)) + "px";
  dica.style.top = Math.max(8, r.top - dica.offsetHeight + 4) + "px";
}
const esconderDica = () => { $("dica").hidden = true; };

function grafico(caixa, dias, chave, um, varios) {
  const L = 480, A = 200, esq = 30, topo = 12, base = 170;
  const maior = Math.max(...dias.map((d) => d[chave]));
  const passo = Math.max(1, Math.ceil(maior / 4));
  const teto = passo * Math.max(2, Math.ceil(maior / passo));
  const total = dias.reduce((t, d) => t + d[chave], 0);
  const s = svg("svg", { viewBox: `0 0 ${L} ${A}`, role: "group", "aria-label": `${plural(total, um, varios)} no período` });
  const y = (v) => base - (v / teto) * (base - topo);
  for (let v = 0; v <= teto; v += passo) {
    s.append(svg("line", { class: "grade", x1: esq, x2: L, y1: y(v), y2: y(v) }),
      svg("text", { x: esq - 8, y: y(v) + 4, "text-anchor": "end" }, num(v)));
  }
  const faixa = (L - esq) / dias.length;
  const larg = Math.min(24, faixa - 2);
  dias.forEach((d, i) => {
    const v = d[chave], x = esq + i * faixa, bx = x + (faixa - larg) / 2, h = base - y(v), r = Math.min(4, larg / 2, h);
    const g = svg("g");
    if (v) g.append(svg("path", { class: "barra", d: `M${bx} ${base}V${y(v) + r}q0 ${-r} ${r} ${-r}h${larg - 2 * r}q${r} 0 ${r} ${r}V${base}z` }));
    const rotulo = plural(v, um, varios);
    const alvo = svg("rect", { class: "alvo", x, y: topo, width: faixa, height: base - topo, role: "img", "aria-label": `${diaCurto(d.dia)}: ${rotulo}` });
    if (v) alvo.setAttribute("tabindex", "0");
    const abrir = () => mostrarDica(alvo, rotulo, diaCurto(d.dia));
    alvo.addEventListener("pointerenter", abrir);
    alvo.addEventListener("focus", abrir);
    alvo.addEventListener("pointerleave", esconderDica);
    alvo.addEventListener("blur", esconderDica);
    g.append(alvo);
    s.append(g);
  });
  const ultimo = dias.length - 1;
  for (const [i, ancora] of [[0, "start"], [Math.floor(ultimo / 2), "middle"], [ultimo, "end"]]) {
    const x = ancora === "start" ? esq : ancora === "end" ? L : esq + (i + 0.5) * faixa;
    s.append(svg("text", { x, y: A - 8, "text-anchor": ancora }, diaCurto(dias[i].dia)));
  }
  caixa.replaceChildren(s);
}

function desenhar({ dias, jornada, contas }) {
  for (const d of dias) d.analises = d.raiox - d.devolvidas + d.simulados;
  const soma = (k) => dias.reduce((t, d) => t + d[k], 0);
  const raiox = soma("raiox") - soma("devolvidas");
  const tiles = [
    ["Cadastros", num(soma("cadastros")), `${plural(contas, "conta", "contas")} desde o início`],
    ["Análises concluídas", num(soma("analises")), `${num(raiox)} Raio-X e ${plural(soma("simulados"), "simulado", "simulados")}. ${plural(soma("devolvidas"), "falha devolvida", "falhas devolvidas")}`],
    ["Créditos usados", num(soma("usados")), `${num(soma("comprados"))} comprados no período`],
    ["Receita estimada", reais(soma("compras") * PRECO_PACOTE), `${plural(soma("compras"), "pacote", "pacotes")} a ${reais(PRECO_PACOTE)}, sem descontar taxas`],
  ];
  $("tiles").replaceChildren(...tiles.map(([nome, valor, nota]) => no("div", {},
    no("dt", { textContent: nome }), no("dd", { className: "p-valor", textContent: valor }), no("dd", { className: "p-nota", textContent: nota }))));

  grafico(document.querySelector('[data-grafico="cadastros"]'), dias, "cadastros", "cadastro", "cadastros");
  grafico(document.querySelector('[data-grafico="analises"]'), dias, "analises", "análise", "análises");

  const base = jornada.cadastraram;
  $("jornada").replaceChildren(...[
    ["Criaram conta", base], ["Usaram uma ferramenta", jornada.usaram],
    ["Voltaram em outro dia", jornada.voltaram], ["Compraram créditos", jornada.compraram],
  ].map(([nome, n]) => {
    const barra = no("i");
    barra.style.width = base ? `${(n / base) * 80}%` : "0";
    const trilho = no("div", { className: "p-trilho" }, barra, no("b", { textContent: num(n) }));
    return no("li", {}, no("span", { textContent: nome }), trilho);
  }));

  $("tabela").replaceChildren(...[...dias].reverse().map((d) => no("tr", {},
    ...[diaCurto(d.dia), d.cadastros, d.raiox, d.devolvidas, d.simulados, d.usados, d.comprados].map((v) => no("td", { textContent: v })))));
}

let pedido = 0;
async function carregar() {
  const atual = ++pedido;
  const f = new FormData($("filtros"));
  $("erro").textContent = "";
  $("numeros").classList.add("is-carregando");
  try {
    const res = await fetch(`${toolsApiBase()}/me/painel?dias=${f.get("dias")}&meus=${f.get("meus") || 0}`, {
      headers: { Authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => ({}));
    if (atual !== pedido) return;
    if (!res.ok) throw Object.assign(new Error(body.error), { privado: res.status === 403 });
    desenhar(body);
    $("numeros").hidden = false;
  } catch (error) {
    if (atual !== pedido) return;
    $("numeros").hidden = true;
    $("filtros").hidden = Boolean(error.privado);
    $("erro").textContent = error.privado ? "Este painel é privado." : "Não consegui ler os números agora. Recarregue a página em instantes.";
  } finally {
    if (atual === pedido) $("numeros").classList.remove("is-carregando");
  }
}

const { user, perfil } = await exigirCadastro({
  origem: "painel",
  copy: { eyebrow: "Área privada", title: "Entre para ver o painel", sub: "Acesso só para o dono do site.", submit: "Criar conta" },
});
barraDoUsuario(user, perfil);
$("filtros").addEventListener("change", carregar);
$("filtros").addEventListener("submit", (e) => e.preventDefault());
carregar();
