// Lays a report out on A4 pages. render(data) fills them, show(n) leaves one visible for the native side to draw.
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const full = (s) => { const [y, m, d] = s.split("-").map(Number); return `${DAYS[new Date(y, m - 1, d).getDay()]} ${d} ${MONTHS[m - 1]} ${y}`; };
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((k) => k || k === 0)); return e; };
const row = (k, ...v) => el("div", "row", el("div", "k", k), el("div", "v", ...v));
const when = (i) => [i.date && full(i.date), i.time && L.clock(i.time)].filter(Boolean).join("، ");

/** A long text becomes several rows, so one of them always fits on a page. */
function texts(k, v) {
  const out = [];
  let part = "";
  for (const w of v.split(/(?<=\s)/)) {
    if (part && (part.length + w.length > 600 || part.split("\n").length > 12)) { out.push(part); part = ""; }
    part += w;
  }
  if (part.trim()) out.push(part);
  return out.map((t, n) => row(n ? "" : k, t.trim()));
}

function caseBlocks({ item: i, client, more }) {
  const today = L.iso(new Date()), court = i.section === "محكمة";
  const out = [el("p", "kind", court ? "تقرير عن قضية" : "تقرير"), el("h1", "", i.title)];
  const fact = (k, v) => v && out.push(...texts(k, v));
  fact("الموكل", client);
  fact(court ? "رقم القضية" : "الرقم", i.code);
  fact(court ? "المحكمة" : "المكان", i.place || (i.branch && `فرع ${i.branch}`));
  fact(!i.done && i.date >= today ? "الموعد القادم" : "آخر موعد", when(i));
  if (i.done) fact("الحالة", "منتهية");
  if (more) { fact("الطلب", i.ask); fact("الطلب البديل", i.alt); fact("ملاحظات", i.notes); }
  if (i.log.length) out.push(el("h2", "", "ما تم"), ...i.log.slice().sort((a, b) => a.date.localeCompare(b.date)).flatMap((l) => texts(full(l.date), l.text)));
  if (i.papers.length) out.push(el("h2", "", "الأوراق"), ...i.papers.map((p) => row(el("span", p.ok ? "ok" : "no", p.ok ? "جاهزة" : "ناقصة"), p.t)));
  return out;
}

function listBlocks({ title, items, clients }) {
  const out = [el("h1", "", title)];
  let day = null;
  for (const i of items) {
    if (i.date !== day) { day = i.date; out.push(el("h2", "", day ? full(day) : "بدون موعد")); }
    const sub = [i.place, i.branch && `فرع ${i.branch}`, clients && clients[i.id] && `الموكل: ${clients[i.id]}`].filter(Boolean).join(" · ");
    const papers = i.papers.filter((p) => !p.ok).map((p) => p.t).join("، ");
    out.push(row(i.time ? L.clock(i.time) : "", el("b", "", i.title), sub && el("small", "", sub), papers && el("small", "no", `أوراق ناقصة: ${papers}`)));
  }
  if (!items.length) out.push(row("", "لا توجد مواعيد"));
  return out;
}

async function render(data) {
  await document.fonts.load("700 20px Alexandria", "ا");
  await document.fonts.ready;
  const owner = window.OWNER || {}, pages = [];
  const page = () => {
    const logo = el("img"); logo.src = "logo.png";
    const p = el("section", "page", el("header", "", logo, el("div", "", el("b", "", owner.name || ""), el("span", "", owner.office || ""))), el("div", "content"), el("footer", "", el("span", "", "0"), el("span", "", "0")));
    document.body.append(p); pages.push(p);
    return p.querySelector(".content");
  };
  document.querySelectorAll(".page").forEach((p) => p.remove());
  let box = page();
  await Promise.all([...document.images].map((m) => m.decode().catch(() => m.remove())));
  for (const b of data.kind === "case" ? caseBlocks(data) : listBlocks(data)) {
    box.append(b);
    if (box.scrollHeight <= box.clientHeight || box.children.length === 1) continue;
    // a heading never stays alone at the foot of a page
    const carry = [b];
    while (box.children.length > 1 && b.previousElementSibling?.tagName === "H2" && carry.length < 2) carry.unshift(b.previousElementSibling);
    box = page(); box.append(...carry);
  }
  await Promise.all([...document.images].map((m) => m.decode().catch(() => m.remove())));
  pages.forEach((p, n) => p.querySelector("footer").replaceChildren(el("span", "", `حُرر في ${full(L.iso(new Date()))}`), el("span", "", pages.length > 1 ? `صفحة ${n + 1} من ${pages.length}` : "")));
  return pages.length;
}
const show = (n) => { document.querySelectorAll(".page").forEach((p, x) => (p.style.display = x === n ? "" : "none")); scrollTo(0, 0); };
const start = (data) => render(data).then((n) => { show(0); window.P?.ready(n); }, (e) => window.P?.failed(String(e)));
