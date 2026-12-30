// End-to-end test of the deployed relay with a fake phone. Usage: node e2e.mjs
import { readFileSync } from "node:fs";
const sec = Object.fromEntries(readFileSync(new URL("../.secrets", import.meta.url), "utf8").trim().split("\n").map((l) => l.split("=")));
const BASE = "https://gad-alarm.kariem.dev";
let n = 0, fails = 0;
const check = (name, ok, extra) => { if (!ok) fails++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : JSON.stringify(extra)); };

const call = async (name, args = {}) => {
  const r = await fetch(BASE + "/mcp", { method: "POST", headers: { Authorization: "Bearer " + sec.MCP_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) });
  const j = await r.json();
  return j.result.isError ? { error: j.result.content[0].text } : JSON.parse(j.result.content[0].text);
};

check("no token is refused", (await fetch(BASE + "/mcp", { method: "POST", body: "{}" })).status === 401);
check("wrong device token is refused", (await fetch(BASE + "/device/ws", { headers: { Authorization: "Bearer nope" } })).status === 401);
const offline = await call("set_alarm", { time: "07:00", label: "offline" });
check("offline phone is not confirmed", offline.confirmed === false, offline);
await call("delete_alarm", { id: offline.id });

const ws = new WebSocket(BASE.replace("https", "wss") + "/device/ws", { headers: { Authorization: "Bearer " + sec.DEVICE_TOKEN } });
let rev = 0, armed = [], ringing = false;
const report = (t = "report") => ws.send(JSON.stringify({ t, rev, armed, ringing, health: { exact: true }, device: { model: "FAKE", tz: "Africa/Cairo" } }));
ws.onmessage = (e) => {
  if (e.data === "pong") return;
  const m = JSON.parse(e.data);
  if (m.t === "state") { rev = m.rev; armed = m.alarms.filter((a) => a.enabled).map((a) => ({ id: a.id, next: Date.now() + 3600000 })); report(); }
  if (m.t === "cmd") { ringing = m.cmd === "ring"; report(); }
};
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
report("hello");
await new Promise((r) => setTimeout(r, 1500));

const a = await call("set_alarm", { time: "06:30", days: ["sat", "sun"], label: "work" });
check("online phone confirms", a.confirmed === true && !!a.rings_at_phone_time, a);
const b = await call("set_alarm", { in_minutes: 20 });
check("in_minutes makes a dated one-off", b.confirmed === true && b.alarm.date && !b.alarm.days.length, b);
const list = await call("list_alarms");
check("list shows both armed", list.alarms.length === 2 && list.alarms.every((x) => x.on_phone), list);
const bad = await call("set_alarm", { time: "25:00" });
check("bad time is an error", !!bad.error, bad);
check("ring_now confirmed", (await call("ring_now", { seconds: 5 })).confirmed === true);
check("stop confirmed", (await call("stop_ringing")).confirmed === true);
check("delete confirmed", (await call("delete_alarm", { id: a.id })).confirmed === true);
await call("delete_alarm", { id: b.id });
const far = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
const ap = await call("add_appointment", { title: "جلسة تجربة", date: far, time: "09:00", category: "محكمة" });
check("appointment armed with two reminders", ap.confirmed === true && ap.appointment.reminders.length === 2, ap);
const aps = await call("list_appointments");
check("appointment listed on phone", aps.appointments[0]?.reminders.every((r) => r.on_phone), aps);
check("past appointment refused", !!(await call("add_appointment", { title: "x", date: "2020-01-01", time: "09:00" })).error);
check("appointment delete confirmed", (await call("delete_appointment", { id: ap.id })).confirmed === true);
check("reminders gone with it", (await call("list_alarms")).alarms.length === 0);
const phone = await call("get_phone");
check("get_phone shows the device", phone.online && phone.device.model === "FAKE", phone);
ws.close();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
