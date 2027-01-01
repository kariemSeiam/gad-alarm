// Walks the app's screens the way he would, in a phone-sized browser. Usage: node ui.test.mjs [shots-dir]
import { createRequire } from "node:module";
import { readdirSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || "/opt/guild-tools/gates/node_modules/playwright-core");
const pw = homedir() + "/.cache/ms-playwright/";
const shell = pw + readdirSync(pw).find((d) => d.startsWith("chromium_headless_shell")) + "/chrome-headless-shell-linux64/chrome-headless-shell";
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
let bad = 0, n = 0;
const ok = (name, v, x = "") => { n++; if (!v) bad++; console.log(v ? "PASS" : "FAIL", name, v ? "" : x); };

const b = await chromium.launch({ executablePath: shell });
const ctx = await b.newContext({ viewport: { width: 393, height: 851 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: "Africa/Cairo", locale: "ar-EG" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(String(e)));
p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await p.clock.install({ time: new Date("2027-01-02T10:00:00+02:00") }); // a Saturday
await p.addInitScript(() => {
  const i = (x) => ({ section: "محكمة", title: "", code: "", date: "", time: "", place: "", branch: "", ask: "", alt: "", notes: "", papers: [], log: [], remind: [1440, 120], done: false, done_at: "", ...x });
  window.DEMO = {
    priv: { c1: { client: "موكل تجريبي", phone: "01000000000" } },
    alarms: [{ id: "w", time: "07:00", date: "", days: ["sat", "sun", "mon"], label: "صحيان", enabled: true }],
    checks: [],
    items: [
      i({ id: "c1", title: "جنحة كود 15", code: "15", date: "2027-01-03", time: "10:00", place: "جنح بلبيس، الدايرة التالتة", ask: "البراءة لانتفاء الركن المادي", alt: "أجل للاطلاع", papers: [{ t: "أصل التوكيل", ok: true }, { t: "حافظة المستندات", ok: false }], log: [{ date: "2026-12-06", text: "تأجيل للإعلان" }] }),
      i({ id: "c2", title: "معارضة كود 22", date: "2026-12-31", time: "09:00", place: "محكمة العاشر" }),
      i({ id: "m1", section: "مرور", title: "تجديد رخصة كود 7", date: "2027-01-02", time: "12:00", place: "مرور بلبيس" }),
      i({ id: "o1", section: "مكتب", branch: "العاشر", title: "مقابلة عقد إيجار", date: "2027-01-05", time: "18:00" }),
      i({ id: "n1", section: "ملاحظات", title: "رسوم الشهادة من الجدول" }),
    ],
  };
});
await p.goto(new URL("../app/src/main/assets/index.html", import.meta.url).href);
await p.evaluate(() => document.fonts.ready);
const shot = (name) => out && p.screenshot({ path: `${out}/${name}.png` });
const text = () => p.locator("#main").innerText();
const btn = (t) => p.getByRole("button", { name: t, exact: true }).last();
const fits = async (name) => ok(`${name}: nothing wider than the screen`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".sheet")].every((s) => s.scrollWidth <= innerWidth)));

let t = await text();
ok("first screen groups", ["مستنية تكتب حصل إيه", "النهارده", "بكرة", "خلال أسبوع"].every((x) => t.includes(x)), t);
ok("missing paper is on the card", t.includes("ناقص ورقة"), t);
await shot("1-day"); await fits("day");

await btn("سجّل حاجة").click();
await p.locator("textarea").fill("جلسة كود 31 الأربع 9 ص");
ok("reads the line back", (await p.locator(".read").innerText()).includes("الأربع 6 يناير · 9:00 ص"), await p.locator(".read").innerText());
await shot("2-quick"); await fits("quick");
await btn("سجّل").click();
ok("saved and listed", (await text()).includes("جلسة كود 31"));
ok("toast promises the ring", (await p.locator(".toast").innerText()).includes("هترن"));

await p.locator(".card", { hasText: "جنحة كود 15" }).click();
t = await p.locator(".sheet").innerText();
ok("case page has it all", ["البراءة", "أجل للاطلاع", "أصل التوكيل", "موكل تجريبي", "تأجيل للإعلان", "هيرن"].every((x) => t.includes(x)), t);
await shot("3-case"); await fits("case");
await p.locator(".tick", { hasText: "حافظة" }).click();
ok("tick sticks", await p.locator(".tick.ok").count() === 2);
await btn("واتساب").click();
ok("whatsapp number is international", (await p.evaluate(() => G.log.at(-1)))[1] === "201000000000");

await btn("سجّل القرار والميعاد الجديد").click();
await btn("تأجيل للاطلاع").click();
await btn("بعد أسبوعين").click();
ok("picking a date keeps the decision", await p.locator(".sheet").last().locator("textarea").first().inputValue() === "تأجيل للاطلاع");
await shot("4-result"); await fits("result");
await btn("احفظ").click();
const c1 = await p.evaluate(() => S.items.find((i) => i.id === "c1"));
ok("case moved with history", c1.date === "2027-01-16" && c1.time === "10:00" && c1.log.length === 2 && c1.log[1].date === "2027-01-03", JSON.stringify(c1));
ok("page shows the new date", (await p.locator(".sheet").innerText()).includes("السبت 16 يناير"));

await btn("تقرير PDF").click();
await p.locator(".sheet").last().getByText("اسم الموكل").click();
await btn("اعمل التقرير").click();
await btn("ابعته").click();
const rep = await p.evaluate(() => JSON.parse(G.log.find((l) => l[0] === "report")[1]));
ok("report carries the client only when asked, never the phone", rep.client === "موكل تجريبي" && !JSON.stringify(rep).includes("0100000"), JSON.stringify(rep));
ok("report file is handed to share", await p.evaluate(() => G.log.at(-1).join() === "file,demo"));
await shot("8-report"); await fits("report");
await p.evaluate(() => goBack());

await btn("عدّل").click();
await shot("5-edit"); await fits("edit");
await p.locator(".sheet").last().getByText("المرور").first().scrollIntoViewIfNeeded();
const priv = p.locator(".sheet").last().locator("input[type=tel]");
await priv.fill("01111111111");
await btn("احفظ").click();
ok("private phone is not in the item", await p.evaluate(() => !JSON.stringify(S.items).includes("01111111111") && S.priv.c1.phone === "01111111111"));
await btn("امسحها").click();
ok("one tap does not delete", await p.evaluate(() => S.items.some((i) => i.id === "c1")));
await btn("دوس تاني للمسح النهائي").click();
ok("second tap deletes", await p.evaluate(() => !S.items.some((i) => i.code === "15")));
await btn("تراجع").click();
ok("undo brings back the case and its client", await p.evaluate(() => { const i = S.items.find((x) => x.code === "15"); return i && i.log.length === 2 && S.priv[i.id].client === "موكل تجريبي"; }));

await btn("الأقسام").click(); await shot("6-sections"); await fits("sections");
await p.locator(".sec", { hasText: "المكتب" }).click();
await btn("فرع بلبيس").click();
ok("branch filter", (await text()).includes("فاضي"));
await btn("فرع العاشر").click();
ok("branch filter shows its own", (await text()).includes("مقابلة عقد إيجار"));
await btn("المنبهات").click(); await shot("7-alarms"); await fits("alarms");
await p.locator(".sw").click();
ok("alarm switch", await p.evaluate(() => S.alarms[0].enabled === false));
await btn("بحث").click();
await p.locator("#q").pressSequentially("موكل تجريبي");
ok("search finds by client name, focus kept", (await text()).includes("جنحة كود 15") && await p.evaluate(() => document.activeElement.id === "q"));
ok("back leaves search, then home, then exits", await p.evaluate(() => [goBack(), goBack(), goBack()].join()) === "true,true,false");
await p.evaluate(() => { G.saveItem(JSON.stringify({ id: "x", section: "محكمة", title: "<img src=x onerror=alert(1)>", date: "2027-01-02", time: "13:00", papers: [], log: [], remind: [], place: "", branch: "" })); refresh(); });
ok("text is never markup", await p.locator("#main img").count() === 0 && (await text()).includes("<img"));
const small = await p.evaluate(() => [...document.querySelectorAll("button")].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 44).map((x) => x.innerText));
ok("every button is at least 44px tall", !small.length, small.join("|"));
const r = await ctx.newPage();
r.on("pageerror", (e) => errors.push(String(e)));
await r.goto(p.url().replace("index.html", "report.html"));
const item = { ...rep.item, title: "جنحة <b>كود</b> 15", ask: "البراءة", notes: "كلام طويل في سطر واحد ".repeat(400), papers: Array.from({ length: 30 }, (_, n) => ({ t: `ورقة ${n + 1}`, ok: n % 2 === 0 })), log: Array.from({ length: 25 }, (_, n) => ({ date: `2026-${String(n % 12 + 1).padStart(2, "0")}-10`, text: "تأجيل للاطلاع" })) };
const lay = (d) => r.evaluate(async (d) => { const n = await render(d); return { n, spill: [...document.querySelectorAll(".content")].filter((c) => c.scrollHeight > c.clientHeight + 1 || c.scrollWidth > c.clientWidth + 1).length, orphan: [...document.querySelectorAll(".content")].filter((c) => c.lastElementChild?.tagName === "H2").length, text: document.body.innerText, bold: document.querySelectorAll("h1 b").length }; }, d);
const big = await lay({ kind: "case", item, client: "موكل تجريبي", more: true });
ok("long report breaks into pages with nothing cut", big.n > 2 && !big.spill && !big.orphan && big.text.includes("ورقة 30") && big.text.split("طويل").length === 401, JSON.stringify({ ...big, text: big.text.split("طويل").length }));
ok("report text is never markup", big.bold === 0);
if (out) for (let k = 0; k < 2; k++) await r.locator(".page").nth(k).screenshot({ path: `${out}/r${k + 1}.png` });
const plain = await lay({ kind: "case", item: rep.item, client: "", more: false });
ok("short report is one page without client or plans", plain.n === 1 && !plain.text.includes("موكل تجريبي") && !plain.text.includes("الطلب"), plain.text);
if (out) await r.locator(".page").first().screenshot({ path: `${out}/r-case.png` });
const ls = await lay({ kind: "list", title: "جدول المواعيد", items: await p.evaluate(() => S.items.filter((i) => !i.done && i.section !== "ملاحظات").sort(L.order)), clients: null });
ok("list report fits", ls.n === 1 && !ls.spill && ls.text.includes("جدول المواعيد"), JSON.stringify(ls));
if (out) await r.locator(".page").first().screenshot({ path: `${out}/r-list.png` });
ok("no script errors", !errors.length, errors.join("\n"));
await b.close();
console.log(bad ? `${bad} of ${n} FAILED` : `ALL ${n} PASS`);
process.exit(bad ? 1 : 0);
