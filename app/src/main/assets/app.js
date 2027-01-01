// Screens. Data and alarms live in the native side (window.G); in a plain browser a small stand-in keeps them in memory.
const SECTIONS = ["مرور", "محكمة", "مكتب", "شخصي", "ملاحظات"];
const TITLES = { مرور: "شغل المرور", محكمة: "المحكمة", مكتب: "المكتب", شخصي: "مواعيد شخصية", ملاحظات: "معلومات وملاحظات" };
const REMIND = [[10080, "قبلها بأسبوع"], [1440, "قبلها بيوم"], [120, "قبلها بساعتين"], [30, "قبلها بنص ساعة"], [0, "في ميعادها"]];
const ICONS = {
  day: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  sec: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  bell: '<path d="M6 16v-5a6 6 0 0112 0v5l1.5 2h-15zM10 21h4"/>',
  done: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  back: '<path d="M9 5l7 7-7 7"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
};
const G = window.G || stand();
let S = { items: [], priv: {}, alarms: [], armed: [], checks: [], connected: false };
let tab = "day", section = "", branch = "", query = null;
const stack = [];

/** h("button.card", {onclick}, ...children): text is always text, never markup. */
function h(spec, props, ...kids) {
  const [tag, ...cls] = spec.split(".");
  const el = document.createElement(tag || "div");
  if (cls.length) el.className = cls.join(" ");
  for (const k in props || {}) k.startsWith("aria") ? el.setAttribute(k, props[k]) : (el[k] = props[k]);
  for (const c of kids.flat(9)) if (c !== null && c !== undefined && c !== false && c !== "") el.append(c);
  return el;
}
const svg = (n) => { const t = document.createElement("template"); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`; return t.content.firstChild; };
const $ = (id) => document.getElementById(id);
const count = (n, one, two, few) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${one}`);
const secret = (i) => S.priv[i.id] || {};

function pull() { S = JSON.parse(G.state()); }
function refresh() { pull(); draw(); const top = stack[stack.length - 1]; if (top?.live) top.redraw(); }
window.onNative = refresh;

function save(item, priv) {
  if (!item.id) item.id = G.newId();
  if (priv) G.savePriv(item.id, JSON.stringify(priv));
  G.saveItem(JSON.stringify(item));
  refresh();
  return item.id;
}
const blank = (x) => ({ section: "", title: "", code: "", date: "", time: "", place: "", branch: "", ask: "", alt: "", notes: "", papers: [], log: [], remind: [1440, 120], done: false, done_at: "", ...x });

// ── main screens ──
function card(i, showDay) {
  const sub = [TITLES[i.section] === undefined ? "" : i.section === "مكتب" && i.branch ? `مكتب ${i.branch}` : i.section, i.place, secret(i).client].filter(Boolean).join(" · ");
  const left = i.papers.filter((p) => !p.ok).length;
  const day = i.date && showDay ? L.near(i.date) : "";
  return h("button.card" + (i.done ? ".done" : ""), { onclick: () => detail(i.id) },
    (i.time || day) && h(".when", null, i.time && h("span", null, L.clock(i.time)), day && h("small", null, day)),
    h(".body", null, h("b", null, i.title), h("span", null, sub),
      !i.done && left > 0 && h("span.warn", null, `ناقص ${count(left, "ورقة", "ورقتين", "ورقات")}`)));
}
const block = (title, list, showDay, hot, note) => list.length ? [h("h2" + (hot ? ".hot" : ""), null, title, note && h("small", null, note)), list.map((i) => card(i, showDay))] : [];

function dayView() {
  const g = L.groups(S.items), t = new Date();
  const todo = S.checks.filter((c) => !c.ok);
  const out = [
    todo.length > 0 && h("button.card", { onclick: () => go("bell") }, h(".body", null, h("b", null, "المنبه ناقصه إذن"), h("span.warn", null, "دوس هنا وكمّله عشان يرن في ميعاده"))),
    block("مستنية تكتب حصل إيه", g.waiting, true, true),
    block("النهارده", g.today, false),
    block("بكرة", g.tomorrow, false, false, L.long(L.day(L.iso(t), 1))),
    block("خلال أسبوع", g.week, true),
    block("بعد كده", g.later, true),
    block("من غير ميعاد", g.undated, false),
  ].flat(3).filter(Boolean);
  const any = S.items.some((i) => !i.done && i.section !== "ملاحظات");
  if (!any) out.push(h(".empty", null, h("b", null, "لسه مفيش مواعيد"), "دوس «سجّل حاجة» واكتب زي ما بتتكلم: جلسة كود 15 الأحد 10 ص"));
  if (g.tomorrow.length) out.push(h("button.big.ghost", { onclick: () => G.share(dayText(g.tomorrow, L.day(L.iso(t), 1))) }, "ابعت جدول بكرة"));
  if (any) out.push(h("button.big.ghost", { onclick: () => listReport("") }, "تقرير PDF بالمواعيد"));
  return out;
}
const dayText = (list, d) => [`جدول ${L.long(d)}`, ...list.map((i) => `• ${[i.time && L.clock(i.time), i.title, i.place].filter(Boolean).join(" - ")}` + (i.papers.length ? `\n  الورق: ${i.papers.map((p) => p.t).join("، ")}` : ""))].join("\n");

function sectionsView() {
  if (!section) return SECTIONS.map((s) => {
    const open = S.items.filter((i) => i.section === s && !i.done), next = open.filter((i) => i.date >= L.iso(new Date())).sort(L.order)[0];
    return h("button.card.sec", { onclick: () => { section = s; branch = ""; draw(); scrollTo(0, 0); } }, h("b", null, TITLES[s]),
      h("span", null, open.length ? `${open.length} ${s === "ملاحظات" ? "محفوظ" : "مفتوح"}` : "فاضي", next && h("br"), next && `الجاي ${L.near(next.date)}`));
  });
  const list = S.items.filter((i) => i.section === section && !i.done && (!branch || i.branch === branch)).sort(L.order);
  return [
    h("h2", null, TITLES[section], h("button.chip", { onclick: () => { section = ""; draw(); } }, "كل الأقسام")),
    section === "مكتب" && h(".chips", null, ["", "العاشر", "بلبيس"].map((b) => h("button.chip" + (b === branch ? ".on" : ""), { onclick: () => { branch = b; draw(); } }, b ? `فرع ${b}` : "الفرعين"))),
    list.length ? list.map((i) => card(i, true)) : h(".empty", null, h("b", null, "فاضي"), "اللي تسجله هنا هيظهر بترتيب ميعاده"),
    list.length > 0 && section !== "ملاحظات" && h("button.big.ghost", { onclick: () => listReport(section) }, "تقرير PDF بالقسم"),
  ];
}

function bellView() {
  const armed = Object.fromEntries(S.armed.map((a) => [a.id, a.next]));
  const next = S.armed.slice().sort((a, b) => a.next - b.next)[0];
  const at = (ms) => { const d = new Date(ms); return `${L.near(L.iso(d))} ${L.clock(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`)}`; };
  const todo = S.checks.filter((c) => !c.ok);
  const DAY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const name = (id) => S.alarms.find((a) => a.id === id)?.label || S.items.find((i) => id.startsWith(i.id + "-"))?.title || "منبه";
  return [
    todo.length > 0 && [h("h2.hot", null, "ناقص عشان يرن في ميعاده"), todo.map((c) => h(".card", null, h(".body", null, h("b", null, c.title), h("span", null, c.why),
      h("button.big.ghost", { onclick: () => G.fix(c.key) }, "افتح الإعداد"),
      c.key === "vendor" && h("button.big.ghost", { onclick: () => { G.vendorDone(); refresh(); } }, "ظبطتها"))))],
    h("h2", null, "الرنة الجاية"),
    h(".card", null, h(".body", null, h("b", null, next ? at(next.next) : "مفيش"), h("span", null, next ? name(next.id) : "أي ميعاد تسجله هيرن قبله لوحده"))),
    h("h2", null, "منبهات عادية"),
    S.alarms.map((a) => h(".card", null,
      h("button.body", { onclick: () => alarmSheet(a) }, h("b", null, L.clock(a.time)),
        h("span", null, [a.label, a.days.length === 7 ? "كل يوم" : a.days.length ? a.days.map((d) => L.NAMES[DAY.indexOf(d)]).join("، ") : a.date ? L.near(a.date) : "مرة واحدة"].filter(Boolean).join(" · ")),
        a.enabled && !armed[a.id] && h("span.warn", null, "مش متظبط على الموبايل")),
      h("button.sw" + (a.enabled ? ".on" : ""), { "aria-label": "تشغيل", onclick: () => { G.saveAlarm(JSON.stringify({ ...a, enabled: !a.enabled, date: a.days.length ? "" : a.enabled ? a.date : "" })); refresh(); } }))),
    h("button.big.ghost", { onclick: () => alarmSheet() }, "منبه جديد"),
    h("button.big.ghost", { onclick: () => G.testRing() }, "جرّب الرنة 10 ثواني"),
    h("h2", null, "كلود والنسخة الاحتياطية"),
    h(".card", null, h(".body", null, h("b", null, h("i.dot" + (S.connected ? ".on" : "")), S.connected ? "كلود متوصل" : "كلود مش متوصل دلوقتي"),
      h("span", null, S.connected ? "اللي تقوله لكلود بينزل هنا، واللي تكتبه هنا كلود بيشوفه" : "كل حاجة شغالة عادي وبترن من غير نت"))),
    h("button.big.ghost", { onclick: () => G.backup() }, "احفظ نسخة احتياطية"),
    h("button.big.ghost", { onclick: () => G.restore() }, "رجّع من نسخة"),
    h("p.hint", null, "النسخة فيها أسماء وتليفونات الموكلين، فاحفظها في مكان ليك لوحدك."),
  ];
}

function doneView() {
  const list = S.items.filter((i) => i.done).sort((a, b) => (b.done_at || "").localeCompare(a.done_at || ""));
  return [h("h2", null, "اللي خلص", h("small", null, list.length || "")), list.length ? list.map((i) => card(i, true)) : h(".empty", null, h("b", null, "لسه مفيش"), "اللي تخلصه بيتحفظ هنا بكل اللي حصل فيه")];
}

function findView() {
  const q = L.norm(query);
  const hit = (i) => L.norm(JSON.stringify([i.title, i.code, i.place, i.notes, i.ask, i.alt, i.log, i.papers, i.branch, secret(i)])).includes(q);
  const list = q ? S.items.filter(hit).sort(L.order) : [];
  return list.length ? list.map((i) => card(i, true)) : [h(".empty", null, q ? "مفيش حاجة بالاسم ده" : "اسم، كود، رقم قضية، أو أي كلمة كتبتها")];
}

const TABS = [["day", "المواعيد"], ["sec", "الأقسام"], ["bell", "المنبهات"], ["done", "اللي خلص"]];
function go(t) { tab = t; section = ""; query = null; draw(); scrollTo(0, 0); }
function draw() {
  $("today").textContent = L.long(L.iso(new Date()));
  $("nav").replaceChildren(...TABS.map(([k, n]) => h("button" + (k === tab && query === null ? ".on" : ""), { onclick: () => go(k) }, svg(k), n)));
  $("add").hidden = tab === "bell" && query === null;
  const m = $("main");
  if (query !== null) {
    let box = $("q");
    if (!box) {
      box = h("input.find", { id: "q", placeholder: "دوّر", value: query, oninput: () => { query = box.value; draw(); } });
      m.replaceChildren(box); box.focus();
    }
    while (box.nextSibling) box.nextSibling.remove();
    m.append(...findView());
    return;
  }
  m.replaceChildren(...[{ day: dayView, sec: sectionsView, bell: bellView, done: doneView }[tab]()].flat(9).filter(Boolean));
}

// ── sheets ──
function sheet(title, build, live) {
  const el = h(".sheet", { role: "dialog" });
  const me = { el, live, redraw() { const y = el.scrollTop; el.replaceChildren(h(".bar", null, h("button.icon", { "aria-label": "رجوع", onclick: back }, svg("back")), h("h2", null, title)), ...[build(me)].flat(9).filter(Boolean)); el.scrollTop = y; } };
  document.querySelector(".toast")?.remove();
  stack.push(me); $("sheets").append(el); me.redraw();
  document.body.style.overflow = "hidden";
  return me;
}
function back() {
  if (stack.length) { stack.pop().el.remove(); if (!stack.length) document.body.style.overflow = ""; else if (stack.at(-1).live) stack.at(-1).redraw(); return true; }
  if (query !== null) { query = null; draw(); return true; }
  if (section) { section = ""; draw(); return true; }
  if (tab !== "day") { go("day"); return true; }
  return false;
}
window.goBack = back;
function closeAll() { while (stack.length) back(); }

function toast(text, label, act) {
  document.querySelector(".toast")?.remove();
  const t = h(".toast", { role: "status" }, h("span", null, text), label && h("button", { onclick: () => { t.remove(); act(); } }, label));
  document.body.append(t); setTimeout(() => t.remove(), 6000);
}
/** Two taps to delete: the first one only asks. */
function sure(label, ask, act) {
  const b = h("button.big.ghost.danger", { onclick: () => { if (b.dataset.on) act(); else { b.dataset.on = 1; b.textContent = ask; setTimeout(() => { delete b.dataset.on; b.textContent = label; }, 4000); } } }, label);
  return b;
}

const field = (name, obj, key, x = {}) => {
  const long = x.long; delete x.long;
  const el = h(long ? "textarea" : "input", { value: obj[key] || "", ...x, oninput: () => { obj[key] = el.value; x.after?.(); } });
  return h("div", null, h("label", null, name), el);
};
const chips = (list, on, pick) => h(".chips", null, list.map(([v, n]) => h("button.chip" + (on(v) ? ".on" : ""), { onclick: (e) => { pick(v); const r = e.currentTarget.parentNode, x = r.scrollLeft, f = chips(list, on, pick); r.replaceWith(f); f.scrollLeft = x; } }, n)));
const reads = (p) => [p.section && TITLES[p.section] + (p.branch ? ` ${p.branch}` : ""), p.date && L.near(p.date), p.time && L.clock(p.time)].filter(Boolean).join(" · ");

/** First a line, then everything else only if he wants it. */
function quick(text = "") {
  let p = {}, chosen = tab === "sec" && section ? section : "";
  const box = h("textarea.line", { value: text, rows: 2, placeholder: "جلسة كود 15 الأحد 10 ص", oninput: read });
  const seen = h(".read"), pick = h("div");
  const item = () => { const s = chosen || p.section || "شخصي"; return blank({ ...p, title: p.title || box.value.trim(), section: s, branch: s === "مكتب" ? p.branch || branch : "" }); };
  function read() {
    p = L.parse(box.value);
    const i = item(), r = reads({ ...i, section: chosen || p.section });
    seen.hidden = !box.value.trim();
    seen.textContent = r ? `فهمتها: ${r}` + (i.date ? "" : " · من غير ميعاد") : "من غير ميعاد. اختار القسم";
    pick.replaceChildren(chips(SECTIONS.map((s) => [s, TITLES[s]]), (s) => s === (chosen || p.section), (s) => { chosen = s; read(); }));
  }
  sheet("سجّل حاجة", () => [
    h("label", null, "اكتبها زي ما بتقولها"), box, seen, h("label", null, "القسم"), pick,
    h("button.big", { onclick: () => { if (!box.value.trim()) return box.focus(); const i = item(); closeAll(); save(i); toast(i.date ? `اتسجلت ${L.near(i.date)}` + (i.remind.length ? " وهترن قبلها" : "") : "اتسجلت", "افتحها", () => detail(i.id)); } }, "سجّل"),
    h("button.big.ghost", { onclick: () => { const i = item(); i.title = p.title || box.value.trim(); back(); edit(i); } }, "زوّد تفاصيل"),
  ]);
  read(); box.focus();
}
window.openQuick = (t) => { closeAll(); quick(t); };

function edit(item) {
  const i = JSON.parse(JSON.stringify(item)), priv = { ...secret(i) };
  let papers = i.papers.map((p) => p.t).join("\n");
  const P = { papers };
  sheet(i.id ? "تعديل" : "تفاصيل", (me) => [
    field("العنوان", i, "title"),
    i.section !== "ملاحظات" && h("p.hint", null, "كلود بيشوف العنوان، فاكتب كود بدل اسم الموكل."),
    h("label", null, "القسم"), chips(SECTIONS.map((s) => [s, TITLES[s]]), (s) => s === i.section, (s) => { i.section = s; me.redraw(); }),
    i.section === "مكتب" && [h("label", null, "الفرع"), chips([["العاشر", "العاشر من رمضان"], ["بلبيس", "بلبيس"]], (b) => b === i.branch, (b) => (i.branch = i.branch === b ? "" : b))],
    i.section !== "ملاحظات" && [
      h(".two", null, field("اليوم", i, "date", { type: "date" }), field("الساعة", i, "time", { type: "time" })),
      h("label", null, "يرن إمتى"),
      chips(REMIND, (m) => i.remind.includes(m), (m) => (i.remind = i.remind.includes(m) ? i.remind.filter((x) => x !== m) : [...i.remind, m].sort((a, b) => b - a))),
      h("p.hint", null, "لو الساعة فاضية هيرن 8 بالليل اللي قبلها."),
      field(i.section === "محكمة" ? "المحكمة والدايرة" : "المكان", i, "place"),
      (i.section === "محكمة" || i.section === "مرور") && field("رقم القضية أو الكود", i, "code"),
      i.section === "محكمة" && [field("الطلب اللي هتقوله للقاضي", i, "ask", { long: true }), field("لو اترفض", i, "alt", { long: true })],
      field("الورق المطلوب، كل ورقة في سطر", P, "papers", { long: true }),
    ],
    field("ملاحظات", i, "notes", { long: true }),
    i.section !== "ملاحظات" && [
      h("p.lock", null, svg("lock"), "اللي تحت ده على موبايلك بس، كلود مش بيشوفه"),
      field("اسم الموكل", priv, "client"), field("تليفونه", priv, "phone", { type: "tel" }), field("حاجة خاصة", priv, "note", { long: true }),
    ],
    h("button.big", { onclick: () => {
      if (!i.title.trim()) return toast("اكتب العنوان الأول");
      const old = Object.fromEntries(i.papers.map((p) => [p.t, p.ok]));
      i.papers = P.papers.split("\n").map((t) => t.trim()).filter(Boolean).map((t) => ({ t, ok: !!old[t] }));
      if (i.section === "ملاحظات") { i.date = ""; i.time = ""; }
      if (i.section !== "مكتب") i.branch = "";
      if (!i.date) i.time = "";
      back(); save(i, priv); toast("اتحفظ");
    } }, "احفظ"),
  ]);
}

function detail(id) {
  sheet("التفاصيل", () => {
    const i = S.items.find((x) => x.id === id);
    if (!i) return h(".empty", null, "الميعاد ده اتمسح");
    const p = secret(i), phone = L.norm(p.phone || "").replace(/[^\d+]/g, "");
    const wa = phone.replace(/^\+/, "").replace(/^00/, "").replace(/^01/, "201");
    const fact = (n, v) => v && h("div", null, h("small", null, n), v);
    const rings = S.armed.filter((a) => a.id.startsWith(i.id + "-")).sort((a, b) => a.next - b.next);
    const note = i.section === "ملاحظات";
    return [
      h("h3", { style: "font-size:21px;font-weight:700;margin:6px 2px 10px;overflow-wrap:anywhere" }, i.title),
      h(".facts", null,
        fact("الميعاد", i.date && [L.near(i.date), i.time && L.clock(i.time)].filter(Boolean).join("، ")),
        fact("القسم", TITLES[i.section] + (i.branch ? `، فرع ${i.branch}` : "")),
        fact("المكان", i.place), fact("الرقم", i.code), fact("الطلب", i.ask), fact("لو اترفض", i.alt), fact("ملاحظات", i.notes),
        !i.done && i.date >= L.iso(new Date()) && fact("المنبه", rings.length ? `هيرن ${count(rings.length, "مرة", "مرتين", "مرات")} قبلها` : i.remind.length ? "مفيش رنة جاية للميعاد ده" : "من غير رنة"),
        fact("الموكل", p.client), fact("خاص", p.note)),
      i.papers.length > 0 && [h("h2", null, "الورق"), h(".facts", { style: "padding-block:2px" }, i.papers.map((x, n) => h("button.tick" + (x.ok ? ".ok" : ""), { onclick: () => save({ ...i, papers: i.papers.map((y, k) => (k === n ? { ...y, ok: !y.ok } : y)) }) }, h("i", null, svg("done")), h("span", null, x.t))))],
      !note && !i.done && h("button.big", { onclick: () => result(i) }, i.section === "محكمة" ? "سجّل القرار والميعاد الجديد" : "سجّل حصل إيه"),
      phone && h(".two", null, h("button.big.ghost", { onclick: () => G.dial(phone) }, "كلّم الموكل"),
        h("button.big.ghost", { onclick: () => G.whatsapp(wa, clientText(i)) }, "واتساب")),
      h("button.big.ghost", { onclick: () => edit(i) }, "عدّل"),
      i.done ? h("button.big.ghost", { onclick: () => { save({ ...i, done: false, done_at: "" }); toast("رجعت للمفتوح"); } }, "رجّعها مفتوحة")
        : h("button.big.ghost", { onclick: () => { back(); save({ ...i, done: true, done_at: L.iso(new Date()) }); toast("اتنقلت للي خلص", "تراجع", () => save({ ...i })); } }, note ? "مش محتاجها" : "خلصت"),
      i.log.length > 0 && [h("h2", null, "اللي حصل قبل كده"), h(".facts", null, i.log.slice().reverse().map((l) => fact(l.date ? L.long(l.date) : "", l.text)))],
      !note && h("button.big.ghost", { onclick: () => caseReport(i) }, "تقرير PDF"),
      sure("امسحها", "دوس تاني للمسح النهائي", () => { const keep = { ...i }, kp = { ...p }; back(); G.removeItem(i.id); refresh(); toast("اتمسحت", "تراجع", () => save({ ...keep, id: "" }, kp)); }),
    ];
  }, true);
}
window.openItem = (id) => { closeAll(); pull(); draw(); if (S.items.some((i) => i.id === id)) detail(id); };
const clientText = (i) => i.date && i.date >= L.iso(new Date()) ? `مساء الخير، ميعادنا ${L.long(i.date)}${i.time ? ` الساعة ${L.clock(i.time)}` : ""}${i.place ? ` في ${i.place}` : ""}.` : "";

/** Decision, next date and next papers in one step; the next date arms itself. */
function result(i) {
  const r = { text: "", date: "", time: i.time || (i.section === "محكمة" ? "09:00" : ""), ask: "", papers: "" };
  const today = L.iso(new Date()), law = i.section === "محكمة";
  const quickText = law ? ["تأجيل للاطلاع", "تأجيل لتقديم مستندات", "تأجيل للإعلان", "حجز للحكم", "صدر الحكم"] : ["خلصت", "ناقص ورق", "اتأجلت"];
  sheet(law ? "القرار" : "حصل إيه", (me) => {
    const f = field(law ? "القاضي قال إيه" : "حصل إيه", r, "text", { long: true });
    return [
      h("p.hint", null, i.title), f,
      h(".chips", { style: "margin-top:10px" }, quickText.map((t) => h("button.chip", { onclick: () => { r.text = t; f.lastChild.value = t; } }, t))),
      h("label", null, "الميعاد الجديد"),
      h(".chips", null, [["بعد أسبوع", 7], ["بعد أسبوعين", 14], ["بعد شهر", 30]].map(([n, d]) => h("button.chip", { onclick: () => { r.date = L.day(today, d); me.redraw(); } }, n))),
      h(".two", null, field("اليوم", r, "date", { type: "date" }), field("الساعة", r, "time", { type: "time" })),
      law && field("الطلب الجاي", r, "ask", { long: true }),
      field("الورق المطلوب الجاي، كل ورقة في سطر", r, "papers", { long: true }),
      h("button.big", { onclick: () => done(false) }, "احفظ"),
      h("button.big.ghost", { onclick: () => done(true) }, "احفظ وخلصت خالص"),
    ];
  });
  function done(end) {
    if (!r.text.trim()) return toast("اكتب حصل إيه الأول");
    if (!end && r.date && r.date < today) return toast("الميعاد الجديد فات");
    const date = end ? "" : r.date;
    back();
    save({ ...i, log: [...i.log, { date: i.date || today, text: r.text.trim() }], date, time: date ? r.time : "", ask: r.ask || (date ? "" : i.ask), alt: date ? "" : i.alt,
      papers: r.papers.trim() ? r.papers.split("\n").map((t) => t.trim()).filter(Boolean).map((t) => ({ t, ok: false })) : i.papers, done: end, done_at: end ? today : "" });
    toast(end ? "اتقفلت واتحفظت" : date ? `اتسجلت، والجاي ${L.near(date)}` : "اتسجلت من غير ميعاد جديد");
  }
}

/** Choose what goes in, make the file, then open or send it. */
function reportSheet(hint, options, build) {
  const on = Object.fromEntries(options.filter((o) => o.on).map((o) => [o.key, true]));
  let file = "", state = "";
  const me = sheet("تقرير PDF", () => [
    h("p.hint", null, hint),
    options.length > 0 && !state && [h("label", null, "ضيف للتقرير"), chips(options.map((o) => [o.key, o.name]), (k) => on[k], (k) => (on[k] = !on[k]))],
    !state && h("button.big", { onclick: () => { const [data, name] = build(on); state = "busy"; me.redraw(); G.report(JSON.stringify(data), name); } }, "اعمل التقرير"),
    state === "busy" && h("p.read", null, "بيتعمل"),
    state === "ready" && [h("p.read", null, "التقرير جاهز، ومحفوظ كمان في Downloads"), h("button.big", { onclick: () => G.shareFile(file) }, "ابعته"), h("button.big.ghost", { onclick: () => G.openFile(file) }, "افتحه")],
    state === "bad" && [h("p.read", null, "التقرير ماتعملش"), h("button.big", { onclick: () => { state = ""; me.redraw(); } }, "جرّب تاني")],
  ]);
  window.onReport = (u) => { file = u; state = u ? "ready" : "bad"; if (stack.includes(me)) me.redraw(); };
}
const stamp = () => L.iso(new Date());
function caseReport(i) {
  const p = secret(i);
  reportSheet("بيطلع باللوجو واسمك، وفيه الميعاد واللي حصل والورق. التليفون والخانة الخاصة مش بيدخلوه.",
    [p.client && { key: "client", name: "اسم الموكل" }, (i.ask || i.alt || i.notes) && { key: "more", name: "الطلب والملاحظات" }].filter(Boolean),
    (on) => [{ kind: "case", item: i, client: on.client ? p.client : "", more: !!on.more }, `تقرير ${i.title} ${stamp()}`]);
}
function listReport(s) {
  const all = S.items.filter((i) => !i.done && i.section !== "ملاحظات" && (s ? i.section === s && (!branch || i.branch === branch) : !i.date || i.date >= stamp())).sort(L.order);
  const title = s ? TITLES[s] + (branch ? `، فرع ${branch}` : "") : "جدول المواعيد";
  reportSheet(`${title}: ${count(all.length, "ميعاد", "ميعادين", "مواعيد")}، باللوجو واسمك.`,
    all.some((i) => secret(i).client) ? [{ key: "client", name: "أسماء الموكلين" }] : [],
    (on) => [{ kind: "list", title, items: all, clients: on.client ? Object.fromEntries(all.map((i) => [i.id, secret(i).client])) : null }, `${title} ${stamp()}`]);
}

function alarmSheet(old) {
  const DAY = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"], N = ["السبت", "الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة"];
  const a = old ? JSON.parse(JSON.stringify(old)) : { id: "", time: "07:00", date: "", days: [], label: "", enabled: true, volume: 80, ramp_seconds: 30, snooze_minutes: 9, vibrate: true };
  sheet(old ? "تعديل المنبه" : "منبه جديد", () => [
    field("الساعة", a, "time", { type: "time" }), field("اسمه", a, "label"),
    h("label", null, "بيتكرر"), chips(DAY.map((d, n) => [d, N[n]]), (d) => a.days.includes(d), (d) => (a.days = a.days.includes(d) ? a.days.filter((x) => x !== d) : [...a.days, d])),
    h("p.hint", null, "من غير أيام يرن مرة واحدة."),
    h("button.big", { onclick: () => { if (!a.time) return; if (!a.id) a.id = G.newId(); a.date = ""; a.enabled = true; G.saveAlarm(JSON.stringify(a)); back(); refresh(); toast("المنبه اتظبط"); } }, "احفظ"),
    old && sure("امسح المنبه", "دوس تاني للمسح", () => { G.removeAlarm(a.id); back(); refresh(); }),
  ]);
}

$("find").onclick = () => { query = ""; $("q")?.remove(); draw(); };
$("add").onclick = () => quick();
refresh();
setInterval(() => { if (!stack.length && !document.hidden && query === null) { const was = JSON.stringify(S); pull(); if (JSON.stringify(S) !== was || new Date().getSeconds() < 5) draw(); } }, 5000);

/** Browser stand-in, for looking at the screens without a phone. */
function stand() {
  const d = window.DEMO || { items: [], priv: {}, alarms: [], checks: [] };
  const put = (list, x) => { const n = list.findIndex((y) => y.id === x.id); n < 0 ? list.push(x) : (list[n] = x); };
  return {
    log: [], newId: () => Math.random().toString(36).slice(2, 10),
    state: () => {
      const armed = d.alarms.filter((a) => a.enabled).map((a) => ({ id: a.id, next: Date.now() + 36e5 * 9 }));
      for (const i of d.items) if (i.date && !i.done) for (const m of i.remind) { const t = new Date(`${i.date}T${i.time || "20:00"}`).getTime() - m * 6e4; if (t > Date.now()) armed.push({ id: `${i.id}-${m}`, next: t }); }
      return JSON.stringify({ ...d, armed, connected: true });
    },
    saveItem: (j) => put(d.items, JSON.parse(j)), savePriv: (id, j) => (d.priv[id] = JSON.parse(j)), removeItem: (id) => { d.items = d.items.filter((i) => i.id !== id); delete d.priv[id]; },
    saveAlarm: (j) => put(d.alarms, JSON.parse(j)), removeAlarm: (id) => (d.alarms = d.alarms.filter((a) => a.id !== id)),
    fix() {}, vendorDone() {}, testRing() {}, backup() {}, restore() {},
    report(j, n) { this.log.push(["report", j, n]); setTimeout(() => window.onReport("demo")); }, shareFile(u) { this.log.push(["file", u]); }, openFile() {},
    share(t) { this.log.push(["share", t]); }, dial(n) { this.log.push(["dial", n]); }, whatsapp(n, t) { this.log.push(["wa", n, t]); },
  };
}
