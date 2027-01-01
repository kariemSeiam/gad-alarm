// End-to-end test of the relay with fake phones, in the TEST room only. Usage: node e2e.mjs [base-url]
import { readFileSync } from "node:fs";
const sec = Object.fromEntries(readFileSync(new URL("../.secrets", import.meta.url), "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const BASE = process.argv[2] || "https://gad-alarm.kariem.dev";
let n = 0, fails = 0, total = 0;
const check = (name, ok, extra) => { total++; if (!ok) fails++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : JSON.stringify(extra)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (name, args = {}) => {
  const r = await fetch(BASE + "/mcp", { method: "POST", headers: { Authorization: "Bearer " + sec.TEST_MCP_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) });
  const j = await r.json();
  return j.result.isError ? { error: j.result.content[0].text } : JSON.parse(j.result.content[0].text);
};
const cairo = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return { d: `${p.year}-${p.month}-${p.day}`, t: `${p.hour}:${p.minute}` }; };

/** version 2 keeps items and arms reminders itself; version 1 arms only what it is told. */
async function phone(version) {
  const ws = new WebSocket(BASE.replace("http", "ws") + "/device/ws", { headers: { Authorization: "Bearer " + sec.TEST_DEVICE_TOKEN } });
  const p = { ws, rev: 0, irev: 0, items: {}, armed: [], ringing: false, acks: [], got: [] };
  p.report = (t = "report") => ws.send(JSON.stringify({ t, rev: p.rev, ...(version > 1 ? { items_rev: p.irev } : {}), armed: p.armed, ringing: p.ringing, health: { exact: true }, device: { model: "FAKE" + version, tz: "Africa/Cairo" } }));
  p.op = (o) => ws.send(JSON.stringify({ t: "op", n: 900 + p.acks.length, ...o }));
  ws.onmessage = (e) => {
    if (e.data === "pong") return;
    const m = JSON.parse(e.data);
    if (m.t === "items") { p.got.push(...m.items); for (const i of m.items) i.deleted ? delete p.items[i.id] : (p.items[i.id] = i); }
    if (m.t === "ack") p.acks.push(m);
    if (m.t === "state") {
      p.rev = m.rev; p.irev = m.items_rev ?? 0; p.alarms = m.alarms;
      p.armed = m.alarms.filter((a) => a.enabled).map((a) => ({ id: a.id, next: Date.now() + 3600000 }));
      if (version > 1) for (const i of Object.values(p.items)) if (i.date && !i.done) for (const r of i.time ? i.remind : i.remind.length ? [1440] : []) p.armed.push({ id: `${i.id}-${r}`, next: Date.now() + 3600000 });
      p.report();
    }
    if (m.t === "cmd") { p.ringing = m.cmd === "ring"; p.report(); }
  };
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  p.report("hello");
  await sleep(1200);
  return p;
}

// a clean room, whatever the last run left
for (const i of (await call("list_items", { include_done: true })).items) await call("delete_item", { id: i.id });
for (const a of (await call("list_alarms")).alarms) await call("delete_alarm", { id: a.id });

check("no token is refused", (await fetch(BASE + "/mcp", { method: "POST", body: "{}" })).status === 401);
check("the phone's token does not open MCP", (await fetch(BASE + "/mcp", { method: "POST", headers: { Authorization: "Bearer " + sec.TEST_DEVICE_TOKEN }, body: "{}" })).status === 401);
const off = await call("set_alarm", { time: "07:00", label: "offline" });
check("offline phone is not confirmed", off.confirmed === false, off);
await call("delete_alarm", { id: off.id });
const far = cairo(Date.now() + 9 * 86400000).d, far2 = cairo(Date.now() + 30 * 86400000).d, tomorrow = cairo(Date.now() + 86400000).d;
const early = await call("save_item", { section: "محكمة", title: "اتسجلت والموبايل مقفول", date: far, time: "09:00" });
check("offline item is saved, not confirmed", early.confirmed === false && !!early.id, early);

// the app he has today
let p = await phone(1);
check("1.x gets item reminders as plain alarms", p.alarms?.filter((a) => a.id.startsWith(early.id)).length === 2, p.alarms);
const o = await call("add_appointment", { title: "جلسة تجربة", date: far, time: "09:00", category: "محكمة" });
check("1.x appointment armed with two reminders", o.confirmed === true && o.appointment.reminders.length === 2 && o.appointment.reminders.every((r) => r.on_phone), o);
check("1.x appointment delete confirmed", (await call("delete_appointment", { id: o.id })).confirmed === true);
p.ws.close(); await sleep(500);

// the new app
p = await phone(2);
check("2.x first hello brings every item", Object.keys(p.items).join() === early.id, p.items);
check("2.x gets no doubled reminders", !p.alarms.some((a) => a.id.startsWith(early.id)), p.alarms);
const a = await call("set_alarm", { time: "06:30", days: ["sat", "sun"], label: "work" });
check("alarm confirmed", a.confirmed === true && !!a.rings_at_phone_time, a);
const b = await call("set_alarm", { in_minutes: 20 });
check("in_minutes makes a dated one-off", b.confirmed === true && b.alarm.date && !b.alarm.days.length, b);
check("bad time is an error", !!(await call("set_alarm", { time: "25:00" })).error);
check("ring_now confirmed", (await call("ring_now", { seconds: 5 })).confirmed === true);
check("stop confirmed", (await call("stop_ringing")).confirmed === true);

p.got = [];
const c = await call("save_item", { section: "محكمة", title: "قضية كود 15", code: "15", date: far, time: "09:00", place: "جنح بلبيس", ask: "البراءة", papers: ["أصل التوكيل", "حافظة"] });
check("case saved and its reminders armed", c.confirmed === true && c.item.reminders.length === 2, c);
check("only the change travels", p.got.length === 1 && p.got[0].id === c.id, p.got);
p.op({ op: "item", item: { ...p.items[c.id], papers: [{ t: "أصل التوكيل", ok: true }, { t: "حافظة", ok: false }] } });
await sleep(900);
check("a tick made on the phone reaches Claude", (await call("list_items", { query: "كود ١٥" })).items[0]?.papers[0].ok === true);
const pp = await call("save_item", { id: c.id, papers: ["أصل التوكيل", "مذكرة"] });
check("new paper list keeps old ticks", pp.item.papers[0].ok === true && pp.item.papers[1].ok === false, pp);
const r = await call("record_result", { id: c.id, result: "تأجيل للاطلاع", next_date: far2 });
check("result moves the case and keeps history", r.confirmed === true && r.item.date === far2 && r.item.time === "09:00" && r.item.log.length === 1 && r.item.log[0].date === far, r);
const nt = await call("save_item", { section: "مرور", title: "تجديد رخصة", date: tomorrow });
check("no hour: one reminder, 8 pm the evening before", nt.item.reminders.length <= 1 && nt.item.reminders.every((x) => x.time === "20:00"), nt);
const of = await call("save_item", { section: "مكتب", title: "ميعاد", branch: "العاشر", date: far, time: "18:00", remind_before_minutes: [] });
check("silent item confirmed with no reminder", of.confirmed === true && of.item.reminders.length === 0 && of.item.branch === "العاشر", of);
check("note needs no date", (await call("save_item", { section: "ملاحظات", title: "ملحوظة" })).confirmed === true);
check("section filter", (await call("list_items", { section: "مرور" })).total === 1);
check("past date refused", !!(await call("save_item", { section: "محكمة", title: "x", date: "2020-01-01", time: "09:00" })).error);
check("unknown section refused", !!(await call("save_item", { section: "x", title: "x" })).error);
check("unknown id refused", !!(await call("record_result", { id: "nope", result: "x" })).error);
const before = p.acks.length;
p.op({ op: "item", item: { id: "bad", section: "محكمة", title: "" } });
await sleep(700);
check("a bad edit is acknowledged, not resent for ever", p.acks.length === before + 1 && !!p.acks.at(-1).error, p.acks.at(-1));
p.op({ op: "item", item: { id: "old1", section: "محكمة", title: "فاتت", date: "2026-12-20", time: "09:00" } });
await sleep(900);
check("a passed session waits for its result", (await call("list_items", { query: "فاتت" })).items[0]?.waiting_for_result === true);
check("done leaves the open list", (await call("save_item", { id: nt.id, done: true })).confirmed === true && (await call("list_items", { section: "مرور" })).total === 0);
p.ws.close(); await sleep(400);
await call("delete_item", { id: c.id });
const q = await phone(2);
check("a new install gets everything, no tombstones", !q.items[c.id] && !!q.items[early.id] && !q.got.some((i) => i.deleted), q.got);
const g = await call("get_phone");
check("get_phone shows the device", g.online && g.device.model === "FAKE2", g);
for (const i of (await call("list_items", { include_done: true })).items) await call("delete_item", { id: i.id });
for (const x of (await call("list_alarms")).alarms) await call("delete_alarm", { id: x.id });
check("room left empty", (await call("list_items", { include_done: true })).total === 0 && (await call("list_alarms")).alarms.length === 0);
q.ws.close();
console.log(fails ? `${fails} of ${total} FAILED` : `ALL ${total} PASS`);
process.exit(fails ? 1 : 0);
