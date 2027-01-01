// gad-alarm: a relay between an MCP client (Claude) and one phone.
// The phone dials out over a WebSocket; the alarm list lives here as the wanted state;
// a change counts as "armed" only when the phone reports that revision back.
import { DurableObject } from "cloudflare:workers";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ACK_MS = 9000;
const HOME_TZ = "Africa/Cairo";
const CATEGORIES = ["محكمة", "مرور", "مكتب", "شخصي"];
const SECTIONS = [...CATEGORIES, "ملاحظات"];
const BRANCHES = ["العاشر", "بلبيس"];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const hub = (room) => env.HUB.get(env.HUB.idFromName(room));
    // the token picks the room: the owner's phone, or a test room that can never touch it
    const room = async (token, kind) =>
      (await same(token, env[kind])) ? "live" : (await same(token, env["TEST_" + kind])) ? "test" : null;
    const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");

    if (url.pathname === "/") return new Response("gad-alarm ok\n");
    if (url.pathname === "/device/ws") {
      const r = await room(bearer, "DEVICE_TOKEN");
      return r ? hub(r).fetch(req) : new Response("no", { status: 401 });
    }
    const m = url.pathname.match(/^\/mcp(?:\/([A-Za-z0-9_-]+))?$/);
    if (m) {
      const r = await room(m[1] || bearer, "MCP_TOKEN");
      if (!r) return new Response("no", { status: 401 });
      if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      return hub(r).fetch(new Request("https://hub/mcp", { method: "POST", body: await req.text() }));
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
  async items() { return Object.fromEntries([...(await this.ctx.storage.list({ prefix: "i:" }))].map(([k, v]) => [k.slice(2), v])); }
  putItem(s, item) { return this.ctx.storage.put("i:" + item.id, { ...item, rev: s.rev }); }

  async push(s) {
    const alarms = Object.values(s.alarms);
    const since = s.report?.items_rev;
    const items = Object.values(await this.items());
    if (since === undefined) {
      // app 1.x knows only alarms: give it each item's reminders as plain alarms
      for (const i of items) alarms.push(...reminders(i, s));
      return this.send({ t: "state", rev: s.rev, alarms });
    }
    const fresh = items.filter((i) => i.rev > since && (since || !i.deleted));
    for (let n = 0; n < fresh.length; n += 100) if (!this.send({ t: "items", items: fresh.slice(n, n + 100) })) return false;
    return this.send({ t: "state", rev: s.rev, alarms, items_rev: s.rev });
  }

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
      s.rev++;
      try {
        if (m.op === "put" && m.alarm?.id) s.alarms[m.alarm.id] = clean(m.alarm);
        else if (m.op === "delete" && m.id) delete s.alarms[m.id];
        else if (m.op === "item" && m.item?.id) {
          const item = cleanItem(m.item), had = (await this.items())[item.id]?.log || [];
          const missing = had.filter((l) => !item.log.some((x) => x.date === l.date && x.text === l.text));
          item.log = [...item.log, ...missing].sort((a, b) => a.date.localeCompare(b.date));
          await this.putItem(s, item);
        }
        else if (m.op === "unitem" && m.id) await this.putItem(s, { id: String(m.id), deleted: true });
        else return;
      } catch (e) {
        // a bad edit must not be resent for ever
        ws.send(JSON.stringify({ t: "ack", op: m.n, error: String(e.message || e) }));
        return;
      }
      await this.save(s);
      ws.send(JSON.stringify({ t: "ack", op: m.n }));
      await this.push(s);
      return;
    }
    if (m.t !== "hello" && m.t !== "report") return;

    s.phone = { ...(s.phone || {}), ...(m.device || {}), seen: now };
    if ((m.rev ?? 0) > s.rev) s.rev = m.rev + 1;
    s.report = { rev: m.rev ?? 0, items_rev: m.items_rev, armed: m.armed || [], health: m.health || {}, ringing: !!m.ringing, at: now };
    for (const e of m.events || []) {
      s.events.push(e);
      // a one-off alarm that rang is finished: it must not be re-armed for tomorrow
      const a = s.alarms[e.id];
      if (e.kind === "rang" && a && !a.days.length) { a.enabled = false; s.rev++; }
    }
    s.events = s.events.slice(-50);
    await this.save(s);
    if (s.report.rev < s.rev || (s.report.items_rev ?? s.rev) < s.rev) await this.push(s);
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
        serverInfo: { name: "gad-alarm", version: "2.0.0" },
        instructions:
          "The agenda and alarms of an Egyptian lawyer, living on his Android phone. Times are the phone's local time. " +
          "Everything he must remember or attend is one item in one section: محكمة (cases and sessions), مرور (traffic department), مكتب (two branches: العاشر, بلبيس), شخصي, ملاحظات. " +
          "An item with a date rings the phone by itself, a day and two hours before. Look with list_items before creating, so a case stays one item for its whole life. " +
          "After a session use record_result: it keeps the decision in the history and moves the item to the next date. " +
          "Use set_alarm only for a plain alarm such as waking up. " +
          "Never store a client's name, phone or national id here: he types those on the phone, where they stay. Use the case code or number. " +
          "If a date or hour is unclear ask him, do not guess. Only confirmed=true means it is on the phone; otherwise say it has not reached it yet.",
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
    const items = await this.items();
    const find = (id) => {
      if (!items[id] || items[id].deleted) throw new Error(`no item with id ${id}; call list_items`);
      return items[id];
    };
    const today = local(Date.now(), s.phone?.tz || HOME_TZ).date;

    if (name === "list_items" || name === "list_appointments") {
      const old = name === "list_appointments";
      const q = norm(a.query || "");
      const list = Object.values(items)
        .filter((x) => !x.deleted && (a.include_done || !x.done) && (!old || (x.date && x.date >= (a.from || today))))
        .filter((x) => !(a.section || a.category) || x.section === (a.section || a.category))
        .filter((x) => (!a.from || (x.date && x.date >= a.from)) && (!a.to || (x.date && x.date <= a.to)))
        .filter((x) => !q || norm(JSON.stringify(x)).includes(q))
        .sort((x, y) => ((x.date || "9") + x.time).localeCompare((y.date || "9") + y.time));
      const seen = list.slice(0, 200).map((x) => itemView(x, s, today));
      return old
        ? { phone_online: !!this.socket(), appointments: seen.map((x) => ({ ...x, category: x.section })) }
        : { today, phone_online: !!this.socket(), total: list.length, items: seen };
    }
    if (name === "save_item" || name === "add_appointment") {
      const old = a.id ? find(a.id) : null;
      const patch = { ...a };
      if (name === "add_appointment") {
        patch.section = CATEGORIES.includes(a.category) ? a.category : "شخصي";
        if (!a.date || !a.time) throw new Error("date (YYYY-MM-DD) and time (HH:MM) are required");
      }
      if (a.remind_before_minutes) patch.remind = a.remind_before_minutes;
      if (a.papers) patch.papers = a.papers.map((p) => (typeof p === "string" ? { t: p, ok: !!old?.papers?.find((o) => o.t === p)?.ok } : p));
      if (!old && !patch.section) throw new Error("section is required: " + SECTIONS.join(", "));
      const item = cleanItem({ ...(old || {}), ...patch, id: old?.id || crypto.randomUUID().slice(0, 8) });
      if (a.date && !item.done && `${item.date} ${item.time || "23:59"}` <= stampNow(s)) throw new Error(`that time already passed; now is ${stampNow(s)} on the phone`);
      return this.commitItem(s, item);
    }
    if (name === "record_result") {
      const old = find(a.id);
      const text = String(a.result || "").trim();
      if (!text) throw new Error("result is required: what was decided or what happened");
      const next = a.next_date || "";
      if (next && `${next} ${a.next_time || old.time || "23:59"}` <= stampNow(s)) throw new Error("next_date already passed");
      return this.commitItem(s, cleanItem({
        ...old,
        log: [...old.log, { date: old.date || today, text }],
        date: next, time: next ? a.next_time || old.time : "",
        ask: a.next_request ?? (next ? "" : old.ask), alt: next ? "" : old.alt,
        papers: a.next_papers ? a.next_papers.map((t) => ({ t, ok: false })) : old.papers,
        done: !!a.finished,
      }));
    }
    if (name === "delete_item" || name === "delete_appointment") {
      const old = find(a.id);
      const out = await this.commitItem(s, { id: old.id, deleted: true });
      return { ...out, title: old.title };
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

  /** Saved here, pushed, and confirmed only when the phone reports this revision with its reminders armed. */
  async commitItem(s, item) {
    s.rev++;
    await this.putItem(s, item);
    await this.save(s);
    const rev = s.rev;
    const want = item.deleted ? [] : reminders(item, s).filter((r) => r.enabled).map((r) => r.id);
    const sent = await this.push(s);
    const after = sent ? await this.wait((x) => (x.report?.rev ?? 0) >= rev) : s;
    const applied = sent && (after.report?.rev ?? 0) >= rev;
    const armed = new Set((after.report?.armed || []).map((x) => x.id));
    const confirmed = applied && want.every((id) => armed.has(id));
    return {
      confirmed,
      id: item.id,
      ...(item.deleted ? { deleted: true } : { item: itemView(item, after, ""), appointment: itemView(item, after, "") }),
      ...(confirmed ? {} : {
        reason: applied
          ? "the phone saved it but did not arm every reminder (permission missing on the phone)"
          : "phone did not answer: saved here, it will arrive when the phone reconnects. It is NOT on the phone yet",
      }),
    };
  }

  async commit(s, ids, deleted = false) {
    const list = [].concat(ids);
    const alarmId = list[0];
    s.rev++;
    await this.save(s);
    const rev = s.rev;
    const sent = await this.push(s);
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

const norm = (t) => String(t).toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));

function stampNow(s) {
  const n = local(Date.now(), s.phone?.tz || HOME_TZ);
  return `${n.date} ${n.time}`;
}

function cleanItem(i) {
  const txt = (v, n) => String(v ?? "").trim().slice(0, n);
  const title = txt(i.title, 140);
  if (!title) throw new Error("title is required");
  if (!SECTIONS.includes(i.section)) throw new Error("section must be one of " + SECTIONS.join(", "));
  const date = txt(i.date, 10), time = txt(i.time, 5);
  if (date && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) throw new Error("date must be YYYY-MM-DD");
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("time must be HH:MM, 24-hour");
  const branch = BRANCHES.includes(i.branch) ? i.branch : "";
  const remind = [...new Set((i.remind ?? [1440, 120]).map((n) => Math.round(+n)).filter((n) => n >= 0 && n <= 43200))].slice(0, 5);
  return {
    id: String(i.id).slice(0, 40), section: i.section, title, code: txt(i.code, 60), date, time: date ? time : "",
    place: txt(i.place, 140), branch: i.section === "مكتب" ? branch : "",
    ask: txt(i.ask, 600), alt: txt(i.alt, 600), notes: txt(i.notes, 4000),
    papers: (i.papers || []).slice(0, 40).map((p) => ({ t: txt(p.t, 140), ok: !!p.ok })).filter((p) => p.t),
    log: (i.log || []).slice(-200).map((l) => ({ date: txt(l.date, 10), text: txt(l.text, 1500) })).filter((l) => l.text),
    remind, done: !!i.done, done_at: i.done ? txt(i.done_at, 10) || local(Date.now(), HOME_TZ).date : "",
  };
}

/** The same rule as Items.kt on the phone: wall-clock minutes before; no hour means 8 pm the evening before. */
function reminders(i, s) {
  if (i.deleted || i.done || !i.date) return [];
  const now = stampNow(s);
  const [y, mo, d] = i.date.split("-").map(Number);
  const [h, mi] = (i.time || "20:00").split(":").map(Number);
  const at = (min) => new Date(Date.UTC(y, mo - 1, d, h, mi) - min * 60000).toISOString();
  const mins = i.time ? i.remind : i.remind.length ? [1440] : [];
  return mins.map((n) => ({ n, date: at(n).slice(0, 10), time: at(n).slice(11, 16) }))
    .filter((r) => `${r.date} ${r.time}` > now)
    .map((r) => clean({ id: `${i.id}-${r.n}`, date: r.date, time: r.time, label: `${i.section}: ${i.title}`, ramp_seconds: 20 }));
}

function itemView(i, s, today) {
  const { rev, deleted, ...x } = i;
  const armed = new Set((s.report?.armed || []).map((z) => z.id));
  return {
    ...x,
    ...(today && x.date && x.date < today && !x.done ? { waiting_for_result: true } : {}),
    reminders: reminders(i, s).map((r) => ({ alarm_id: r.id, date: r.date, time: r.time, on_phone: armed.has(r.id) })),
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
    name: "list_items",
    description: "The agenda: cases, traffic work, office, personal, notes. Undated and overdue items included; waiting_for_result marks a date that passed with no decision recorded.",
    inputSchema: obj({ section: { type: "string", enum: SECTIONS }, query: { type: "string", description: "word, case number or code" }, from: { type: "string", description: "YYYY-MM-DD" }, to: { type: "string" }, include_done: { type: "boolean" } }),
  },
  {
    name: "save_item",
    description: "Create an agenda item, or change one by passing its id (only the fields given change). With a date the phone rings before it. done=true finishes it.",
    inputSchema: obj({
      id: { type: "string", description: "existing item to change" },
      section: { type: "string", enum: SECTIONS },
      title: { type: "string", description: "short; no client names" },
      code: { type: "string", description: "case number or his own code" },
      date: { type: "string", description: "YYYY-MM-DD" },
      time: { type: "string", description: "HH:MM 24-hour; leave out if unknown" },
      place: { type: "string", description: "court and circuit, traffic unit, address" },
      branch: { type: "string", enum: BRANCHES, description: "office only" },
      ask: { type: "string", description: "what to request from the judge" },
      alt: { type: "string", description: "fallback request" },
      papers: { type: "array", items: { type: "string" }, description: "papers to bring; replaces the list, ticks are kept" },
      notes: { type: "string" },
      remind_before_minutes: { type: "array", items: { type: "integer" }, description: "default [1440, 120]; 0 = at the time itself; [] = silent" },
      done: { type: "boolean" },
    }),
  },
  {
    name: "record_result",
    description: "After a session or errand: keep what was decided in the item's history and move it to the next date, or finish it.",
    inputSchema: obj({
      id: { type: "string" }, result: { type: "string" }, next_date: { type: "string", description: "YYYY-MM-DD" }, next_time: { type: "string" },
      next_request: { type: "string" }, next_papers: { type: "array", items: { type: "string" } }, finished: { type: "boolean" },
    }, ["id", "result"]),
  },
  { name: "delete_item", description: "Delete an agenda item and its history for good. Prefer save_item done=true.", inputSchema: obj({ id: { type: "string" } }, ["id"]) },
  {
    name: "add_appointment",
    description: "Short form of save_item for a dated appointment.",
    inputSchema: obj({
      title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, time: { type: "string", description: "HH:MM 24-hour" },
      category: { type: "string", enum: CATEGORIES }, place: { type: "string" }, notes: { type: "string" },
      remind_before_minutes: { type: "array", items: { type: "integer" } },
    }, ["title", "date", "time"]),
  },
  { name: "list_appointments", description: "Upcoming dated items, soonest first.", inputSchema: obj({ from: { type: "string" }, to: { type: "string" }, category: { type: "string", enum: CATEGORIES } }) },
  { name: "delete_appointment", description: "Same as delete_item.", inputSchema: obj({ id: { type: "string" } }, ["id"]) },
  { name: "delete_alarm", description: "Delete an alarm by id.", inputSchema: obj({ id: { type: "string" } }, ["id"]) },
  { name: "ring_now", description: "Ring the phone now for a few seconds (test, or find the phone). Makes noise.", inputSchema: obj({ seconds: { type: "integer" }, volume: { type: "integer" } }) },
  { name: "stop_ringing", description: "Stop whatever is ringing on the phone.", inputSchema: obj({}) },
];
