// gad-alarm: a relay between an MCP client (Claude) and one phone.
// The phone dials out over a WebSocket; the alarm list lives here as the wanted state;
// a change counts as "armed" only when the phone reports that revision back.
import { DurableObject } from "cloudflare:workers";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ACK_MS = 9000;
const HOME_TZ = "Africa/Cairo";
const CATEGORIES = ["محكمة", "مرور", "مكتب", "شخصي"];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const hub = () => env.HUB.get(env.HUB.idFromName("live"));
    const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");

    if (url.pathname === "/") return new Response("gad-alarm ok\n");
    if (url.pathname === "/device/ws") {
      if (!(await same(bearer, env.DEVICE_TOKEN))) return new Response("no", { status: 401 });
      return hub().fetch(req);
    }
    const m = url.pathname.match(/^\/mcp(?:\/([A-Za-z0-9_-]+))?$/);
    if (m) {
      if (!(await same(m[1] || bearer, env.MCP_TOKEN))) return new Response("no", { status: 401 });
      if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      return hub().fetch(new Request("https://hub/mcp", { method: "POST", body: await req.text() }));
    }
    return new Response("not found", { status: 404 });
  },
};

async function same(a, b) {
  if (!a || !b) return false;
  const h = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiters = [];
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async load() {
    return { rev: 0, alarms: {}, appointments: {}, phone: null, report: null, events: [], ...(await this.ctx.storage.get("s")) };
  }
  save(s) { return this.ctx.storage.put("s", s); }

  socket() { return this.ctx.getWebSockets().find((w) => w.readyState === 1); }
  send(msg) {
    const w = this.socket();
    if (!w) return false;
    w.send(JSON.stringify(msg));
    return true;
  }
  push(s) { return this.send({ t: "state", rev: s.rev, alarms: Object.values(s.alarms) }); }

  async fetch(req) {
    if (new URL(req.url).pathname === "/mcp") return this.mcp(await req.text());
    if (req.headers.get("Upgrade") !== "websocket") return new Response("upgrade required", { status: 426 });
    for (const old of this.ctx.getWebSockets()) old.close(4000, "replaced");
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const s = await this.load();
    const now = Date.now();

    if (m.t === "op") {
      // an edit made on the phone itself
      if (m.op === "put" && m.alarm?.id) s.alarms[m.alarm.id] = clean(m.alarm);
      else if (m.op === "delete" && m.id) delete s.alarms[m.id];
      else return;
      s.rev++;
      await this.save(s);
      ws.send(JSON.stringify({ t: "ack", op: m.n }));
      this.push(s);
      return;
    }
    if (m.t !== "hello" && m.t !== "report") return;

    s.phone = { ...(s.phone || {}), ...(m.device || {}), seen: now };
    s.report = { rev: m.rev ?? 0, armed: m.armed || [], health: m.health || {}, ringing: !!m.ringing, at: now };
    for (const e of m.events || []) {
      s.events.push(e);
      // a one-off alarm that rang is finished: it must not be re-armed for tomorrow
      const a = s.alarms[e.id];
      if (e.kind === "rang" && a && !a.days.length) { a.enabled = false; s.rev++; }
    }
    s.events = s.events.slice(-50);
    await this.save(s);
    if (s.report.rev < s.rev) this.push(s);
    this.waiters = this.waiters.filter((w) => (w.done(s) ? (w.resolve(s), false) : true));
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye"); } catch {}
  }

  wait(done) {
    return new Promise((resolve) => {
      const w = { done, resolve };
      this.waiters.push(w);
      setTimeout(async () => {
        this.waiters = this.waiters.filter((x) => x !== w);
        resolve(await this.load());
      }, ACK_MS);
    });
  }

  async mcp(body) {
    let msg;
    try { msg = JSON.parse(body); } catch { return rpcErr(null, -32700, "parse error"); }
    const { id, method, params } = msg;
    if (id === undefined) return new Response(null, { status: 202 });
    if (method === "initialize")
      return rpc(id, {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "gad-alarm", version: "1.0.0" },
        instructions:
          "Alarms and appointments on the user's Android phone. Times are the phone's local time (HH:MM). " +
          "Anything with a date the user must attend (court session, traffic department, office, personal) goes in add_appointment so the phone rings before it. " +
          "An alarm is only guaranteed when the result says confirmed=true; otherwise tell the user it is not on the phone yet.",
      });
    if (method === "ping") return rpc(id, {});
    if (method === "tools/list") return rpc(id, { tools: TOOLS });
    if (method === "tools/call") {
      try {
        const out = await this.call(params?.name, params?.arguments || {});
        return rpc(id, { content: [{ type: "text", text: JSON.stringify(out, null, 1) }] });
      } catch (e) {
        return rpc(id, { content: [{ type: "text", text: String(e.message || e) }], isError: true });
      }
    }
    return rpcErr(id, -32601, "method not found");
  }

  async call(name, a) {
    const s = await this.load();
    if (name === "get_phone") return this.phoneView(s);
    if (name === "list_alarms")
      return { phone_online: !!this.socket(), alarms: Object.values(s.alarms).map((x) => view(x, s)) };

    if (name === "set_alarm") {
      const old = a.id ? s.alarms[a.id] : null;
      if (a.id && !old) throw new Error(`no alarm with id ${a.id}; call list_alarms`);
      let patch = { ...a };
      if (a.in_minutes !== undefined) {
        if (!(a.in_minutes >= 1 && a.in_minutes <= 1440)) throw new Error("in_minutes must be 1..1440");
        const tz = s.phone?.tz;
        if (!tz) throw new Error("the phone never connected, so its timezone is unknown");
        // round up to the next whole minute so the alarm is never early
        const t = local(Math.ceil((Date.now() + a.in_minutes * 60000) / 60000) * 60000, tz);
        patch = { ...patch, time: t.time, date: t.date, days: [] };
      }
      if (patch.days?.length) patch.date = "";
      else if (patch.date) patch.days = [];
      if (patch.time === undefined && !old) throw new Error("time (HH:MM) or in_minutes is required");
      const alarm = clean({ ...(old || {}), ...patch, id: old?.id || crypto.randomUUID().slice(0, 8), enabled: a.enabled ?? true });
      const tz = s.phone?.tz;
      if (!alarm.days.length && tz) {
        const stamp = (t) => `${t.date} ${t.time}`;
        const now = stamp(local(Date.now(), tz));
        if (a.date && `${a.date} ${alarm.time}` <= now) throw new Error("that date and time already passed on the phone");
        if (!alarm.date || `${alarm.date} ${alarm.time}` <= now) {
          const today = local(Date.now(), tz).date;
          alarm.date = `${today} ${alarm.time}` > now ? today : local(Date.now() + 86400000, tz).date;
        }
      }
      s.alarms[alarm.id] = alarm;
      return this.commit(s, alarm.id);
    }
    if (name === "delete_alarm") {
      if (!s.alarms[a.id]) throw new Error(`no alarm with id ${a.id}`);
      delete s.alarms[a.id];
      return this.commit(s, a.id, true);
    }
    if (name === "add_appointment") return this.addAppointment(s, a);
    if (name === "list_appointments") {
      const today = local(Date.now(), s.phone?.tz || HOME_TZ).date;
      const list = Object.values(s.appointments)
        .filter((x) => x.date >= (a.from || today) && (!a.to || x.date <= a.to) && (!a.category || x.category === a.category))
        .sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time))
        .map((x) => ({ ...x, reminders: x.reminders.map((r) => ({ ...r, on_phone: !!s.report?.armed?.some((z) => z.id === r.alarm_id) })) }));
      return { phone_online: !!this.socket(), appointments: list };
    }
    if (name === "delete_appointment") {
      const ap = s.appointments[a.id];
      if (!ap) throw new Error(`no appointment with id ${a.id}; call list_appointments`);
      for (const r of ap.reminders) delete s.alarms[r.alarm_id];
      delete s.appointments[a.id];
      const out = await this.commit(s, ap.reminders.map((r) => r.alarm_id), true);
      return { ...out, id: a.id, title: ap.title };
    }
    if (name === "ring_now" || name === "stop_ringing") {
      const want = name === "ring_now";
      if (!this.send({ t: "cmd", cmd: want ? "ring" : "stop", seconds: Math.min(a.seconds || 20, 120), volume: a.volume }))
        return { confirmed: false, reason: "phone is offline; nothing was queued" };
      const after = await this.wait((x) => x.report?.ringing === want);
      return { confirmed: after.report?.ringing === want };
    }
    throw new Error("unknown tool " + name);
  }

  async addAppointment(s, a) {
    const title = String(a.title || "").trim().slice(0, 120);
    if (!title) throw new Error("title is required");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date || "")) throw new Error("date must be YYYY-MM-DD");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time || "")) throw new Error("time must be HH:MM, 24-hour");
    const category = CATEGORIES.includes(a.category) ? a.category : "شخصي";
    const now = local(Date.now(), s.phone?.tz || HOME_TZ);
    const stamp = `${now.date} ${now.time}`;
    if (`${a.date} ${a.time}` <= stamp) throw new Error(`that time already passed; now is ${stamp} on the phone`);
    // wall-clock arithmetic: "a day before" means the same clock time the day before
    const [y, mo, d] = a.date.split("-").map(Number);
    const [h, mi] = a.time.split(":").map(Number);
    const at = (min) => new Date(Date.UTC(y, mo - 1, d, h, mi) - min * 60000).toISOString();
    const wanted = [...new Set((a.remind_before_minutes ?? [1440, 120]).map((n) => Math.max(0, Math.round(+n) || 0)))].slice(0, 5);
    let before = wanted.filter((n) => `${at(n).slice(0, 10)} ${at(n).slice(11, 16)}` > stamp);
    if (!before.length) before = [0];
    const id = crypto.randomUUID().slice(0, 8);
    const reminders = before.map((n, i) => {
      const alarm = clean({ id: `${id}-${i}`, date: at(n).slice(0, 10), time: at(n).slice(11, 16), label: `${category}: ${title}`, ramp_seconds: 20 });
      s.alarms[alarm.id] = alarm;
      return { alarm_id: alarm.id, minutes_before: n, date: alarm.date, time: alarm.time };
    });
    s.appointments[id] = { id, title, category, date: a.date, time: a.time, place: String(a.place || "").slice(0, 120), notes: String(a.notes || "").slice(0, 500), reminders };
    const out = await this.commit(s, reminders.map((r) => r.alarm_id));
    return { ...out, id, appointment: s.appointments[id] };
  }

  async commit(s, ids, deleted = false) {
    const list = [].concat(ids);
    const alarmId = list[0];
    s.rev++;
    await this.save(s);
    const rev = s.rev;
    const sent = this.push(s);
    const after = sent ? await this.wait((x) => (x.report?.rev ?? 0) >= rev) : s;
    const applied = sent && (after.report?.rev ?? 0) >= rev;
    const armed = after.report?.armed?.find((x) => x.id === alarmId);
    const has = (id) => after.report?.armed?.some((x) => x.id === id);
    const confirmed = applied && list.every((id) => (deleted ? !has(id) : has(id) || after.alarms[id]?.enabled === false));
    return {
      confirmed,
      id: alarmId,
      ...(deleted ? { deleted: true } : { alarm: after.alarms[alarmId] }),
      ...(armed ? { rings_at_phone_time: local(armed.next, after.phone.tz) } : {}),
      ...(confirmed ? {} : {
        reason: applied
          ? "the phone applied the change but did not arm this alarm (time already passed, or permission missing)"
          : "phone did not answer: saved here and it will be applied when the phone reconnects. It is NOT on the phone yet",
        last_seen_minutes_ago: s.phone ? Math.round((Date.now() - s.phone.seen) / 60000) : null,
      }),
    };
  }

  phoneView(s) {
    if (!s.phone) return { paired: false, online: false };
    const h = s.report?.health || {};
    const problems = [];
    if (h.exact === false) problems.push("exact alarms not allowed");
    if (h.notifications === false) problems.push("notifications blocked");
    if (h.fullscreen === false) problems.push("full-screen alarm not allowed");
    if (h.battery === false) problems.push("battery optimisation still on: the connection may drop");
    if (h.vendor === false) problems.push("maker's app-launch setting not confirmed by the user");
    return {
      paired: true,
      online: !!this.socket(),
      device: s.phone,
      phone_time_now: local(Date.now(), s.phone.tz),
      last_report_minutes_ago: s.report ? Math.round((Date.now() - s.report.at) / 60000) : null,
      health: h,
      problems,
      recent_events: s.events.slice(-10),
    };
  }
}

function clean(a) {
  const time = String(a.time || "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("time must be HH:MM, 24-hour");
  if (a.date && !/^\d{4}-\d{2}-\d{2}$/.test(a.date)) throw new Error("date must be YYYY-MM-DD");
  const days = [...new Set((a.days || []).map((d) => String(d).toLowerCase().slice(0, 3)))];
  if (days.some((d) => !DAYS.includes(d))) throw new Error("days must be from " + DAYS.join(","));
  const int = (v, d, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(+v) ? Math.round(+v) : d));
  return {
    id: String(a.id),
    time,
    date: a.date || "",
    days,
    label: String(a.label || "").slice(0, 80),
    enabled: a.enabled !== false,
    volume: int(a.volume, 80, 10, 100),
    ramp_seconds: int(a.ramp_seconds, 30, 0, 120),
    snooze_minutes: int(a.snooze_minutes, 9, 1, 60),
    vibrate: a.vibrate !== false,
  };
}

function view(a, s) {
  const armed = s.report?.armed?.find((x) => x.id === a.id);
  return { ...a, on_phone: !!armed, ...(armed ? { rings_at_phone_time: local(armed.next, s.phone.tz) } : {}) };
}

function local(ms, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: p.weekday.toLowerCase() };
}

const rpc = (id, result) => Response.json({ jsonrpc: "2.0", id, result });
const rpcErr = (id, code, message) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });

const obj = (properties, required = []) => ({ type: "object", properties, required });
const TOOLS = [
  { name: "get_phone", description: "The paired phone: model, online or not, its local time, permission problems, recent alarm events.", inputSchema: obj({}) },
  { name: "list_alarms", description: "All alarms, each with whether it is actually armed on the phone and when it rings next.", inputSchema: obj({}) },
  {
    name: "set_alarm",
    description: "Create an alarm, or change one by passing its id. Give time (with optional date or days), or in_minutes for 'wake me in N minutes'. confirmed=true means the phone armed it.",
    inputSchema: obj({
      id: { type: "string", description: "existing alarm to change" },
      time: { type: "string", description: "HH:MM 24-hour, phone local time" },
      in_minutes: { type: "integer", description: "relative one-off alarm, 1..1440" },
      date: { type: "string", description: "YYYY-MM-DD for a one-off on a given day" },
      days: { type: "array", items: { type: "string", enum: DAYS }, description: "weekly repeat" },
      label: { type: "string" },
      enabled: { type: "boolean" },
      volume: { type: "integer", description: "10..100, default 80" },
      ramp_seconds: { type: "integer", description: "fade in, 0..120, default 30" },
      snooze_minutes: { type: "integer", description: "1..60, default 9" },
      vibrate: { type: "boolean" },
    }),
  },
  {
    name: "add_appointment",
    description: "Save a dated appointment (court session, traffic errand, office, personal) and ring the phone before it. By default it rings the same time the day before and 2 hours before. confirmed=true means the phone armed every reminder.",
    inputSchema: obj({
      title: { type: "string" },
      date: { type: "string", description: "YYYY-MM-DD" },
      time: { type: "string", description: "HH:MM 24-hour" },
      category: { type: "string", enum: CATEGORIES },
      place: { type: "string" },
      notes: { type: "string", description: "case number, papers to bring, etc." },
      remind_before_minutes: { type: "array", items: { type: "integer" }, description: "default [1440, 120]; 0 = at the time itself" },
    }, ["title", "date", "time"]),
  },
  { name: "list_appointments", description: "Upcoming appointments, soonest first, with whether each reminder is on the phone.", inputSchema: obj({ from: { type: "string" }, to: { type: "string" }, category: { type: "string", enum: CATEGORIES } }) },
  { name: "delete_appointment", description: "Delete an appointment and its reminders.", inputSchema: obj({ id: { type: "string" } }, ["id"]) },
  { name: "delete_alarm", description: "Delete an alarm by id.", inputSchema: obj({ id: { type: "string" } }, ["id"]) },
  { name: "ring_now", description: "Ring the phone now for a few seconds (test, or find the phone). Makes noise.", inputSchema: obj({ seconds: { type: "integer" }, volume: { type: "integer" } }) },
  { name: "stop_ringing", description: "Stop whatever is ringing on the phone.", inputSchema: obj({}) },
];
