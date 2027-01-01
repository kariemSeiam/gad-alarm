// Pure rules, no screen: reading a spoken line, and grouping the agenda. Tested by server/logic.test.mjs
(function (root) {
  const DAY_RE = [/^(ال)?احد$/, /^(ال)?(اتنين|اثنين)$/, /^(ال)?(تلات|ثلاثاء|تلاتاء|ثلاث)$/, /^(ال)?(اربع|اربعاء)$/, /^(ال)?خميس$/, /^(ال)?جمعه$/, /^(ال)?سبت$/];
  const MONTHS = { يناير: 1, فبراير: 2, مارس: 3, ابريل: 4, مايو: 5, يونيو: 6, يونيه: 6, يوليو: 7, يوليه: 7, اغسطس: 8, سبتمبر: 9, اكتوبر: 10, نوفمبر: 11, ديسمبر: 12 };
  const pad = (n) => String(n).padStart(2, "0");
  const digits = (t) => String(t).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
  const norm = (t) => digits(t).toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = (s, n = 0) => { const [y, m, d] = s.split("-").map(Number); return iso(new Date(y, m - 1, d + n)); };
  const diff = (a, b) => { const u = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((u(b) - u(a)) / 864e5); };

  const AM = /^(ص|صباحا|الصبح|صبح|الفجر|am)$/, PM = /^(م|مساء|مساءا|العصر|المغرب|العشا|العشاء|بليل|بالليل|الليل|pm)$/, NOON = /^(الضهر|الظهر|ضهرا|ظهرا)$/;

  /** One line as he would say it -> the fields it holds. Words it did not use stay as the title. */
  function parse(line, now = new Date()) {
    const raw = String(line).replace(/[،,]/g, " ").trim().split(/\s+/).filter(Boolean);
    const w = raw.map(norm), used = raw.map(() => false), out = { title: "", section: "", date: "", time: "", branch: "", code: "" };
    const today = iso(now), hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const take = (i, n = 1) => { for (let k = i; k < i + n; k++) used[k] = true; };
    const glue = (i) => { if (i > 0 && /^(يوم|في|ف|الساعه|ساعه|بتاريخ|علي|ع)$/.test(w[i - 1])) { used[i - 1] = true; glue(i - 1); } };
    const valid = (y, m, d) => { const x = new Date(y, m - 1, d); return x.getMonth() === m - 1 && x.getDate() === d; };
    const dated = (d, m, y) => {
      let yy = y ? +y : now.getFullYear();
      if (yy < 100) yy += 2000;
      if (!valid(yy, m, d)) return false;
      out.date = `${yy}-${pad(m)}-${pad(d)}`;
      if (!y && out.date < today) out.date = `${yy + 1}-${pad(m)}-${pad(d)}`;
      return true;
    };

    for (let i = 0; i < w.length && !out.date; i++) {
      let m;
      if (/^(النهارده|انهارده|النهارضه|اليوم)$/.test(w[i])) { out.date = today; take(i); glue(i); }
      else if (w[i] === "بعد" && /^(بكره|بكرا)$/.test(w[i + 1] || "")) { out.date = day(today, 2); take(i, 2); glue(i); }
      else if (/^(بكره|بكرا|غدا)$/.test(w[i])) { out.date = day(today, 1); take(i); glue(i); }
      else if (w[i] === "بعد" && /^\d{1,3}$/.test(w[i + 1] || "") && /^(يوم|ايام)$/.test(w[i + 2] || "")) { out.date = day(today, +w[i + 1]); take(i, 3); glue(i); }
      else if (w[i] === "بعد" && /^(اسبوع|اسبوعين|شهر)$/.test(w[i + 1] || "")) { out.date = day(today, { اسبوع: 7, اسبوعين: 14, شهر: 30 }[w[i + 1]]); take(i, 2); glue(i); }
      else if ((m = w[i].match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)) && valid(+m[1], +m[2], +m[3])) { out.date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`; take(i); glue(i); }
      else if ((m = w[i].match(/^(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2,4}))?$/)) && dated(+m[1], +m[2], m[3])) { take(i); glue(i); }
      else if (/^\d{1,2}$/.test(w[i]) && MONTHS[w[i + 1]]) {
        const y = /^20\d\d$/.test(w[i + 2] || "") ? w[i + 2] : undefined;
        if (dated(+w[i], MONTHS[w[i + 1]], y)) { take(i, y ? 3 : 2); glue(i); }
      }
    }
    let weekday = false;
    for (let i = 0; i < w.length; i++) {
      const k = used[i] ? -1 : DAY_RE.findIndex((r) => r.test(w[i]));
      if (k < 0) continue;
      const next = /^(الجاي|الجايه|القادم)$/.test(w[i + 1] || "");
      if (!out.date) { const n = (k - now.getDay() + 7) % 7; out.date = day(today, n || (next ? 7 : 0)); weekday = true; }
      take(i, next ? 2 : 1); glue(i);
      break;
    }

    for (let i = 0; i < w.length && !out.time; i++) {
      if (used[i]) continue;
      const m = w[i].match(/^(\d{1,2})(?::(\d{2}))?(ص|م|am|pm)?$/);
      if (!m || +m[1] > 23 || +(m[2] || 0) > 59) continue;
      const said = /^(الساعه|ساعه)$/.test(w[i - 1] || "");
      let h = +m[1], mi = +(m[2] || 0), n = 1, part = m[3] || "";
      const frac = { ونص: 30, وربع: 15, وتلت: 20 }[w[i + n]];
      if (frac && !m[2]) { mi = frac; n++; }
      else if (w[i + n] === "الا" && /^(ربع|تلت)$/.test(w[i + n + 1] || "")) { mi = w[i + n + 1] === "ربع" ? 45 : 40; h--; n += 2; }
      const after = w[i + n] || "";
      if (!part && (AM.test(after) || PM.test(after) || NOON.test(after))) { part = after; n++; }
      // a bare number is an hour only when he says so; "كود 15" must stay a code
      if (!said && !part && !m[2] && n === 1) continue;
      if (h > 12) part = "-";
      if (PM.test(part)) { if (h < 12) h += 12; }
      else if (NOON.test(part)) { if (h < 11) h += 12; }
      else if (AM.test(part)) { if (h === 12) h = 0; }
      else if (h >= 1 && h <= 6) h += 12;
      if (h < 0) h = 23;
      out.time = `${pad(h)}:${pad(mi)}`; take(i, n); glue(i);
    }
    if (out.time && !out.date) out.date = hm < out.time ? today : day(today, 1);
    // today's weekday with an hour that is gone means next week
    if (weekday && out.date === today && out.time && out.time <= hm) out.date = day(today, 7);

    const all = " " + w.join(" ") + " ", has = (re) => re.test(all);
    if (has(/ (ملحوظه|ملاحظه|معلومه) /)) out.section = "ملاحظات";
    else if (has(/ (ال)?(مرور|رخصه|رخصتين|ترخيص|تراخيص|مخالفه|مخالفات|لوحات|فحص) /)) out.section = "مرور";
    else if (has(/ (ال)?(جلسه|محكمه|قضيه|جنحه|جنح|جنايه|جنايات|استئناف|نقض|نيابه|دعوي|معارضه|حكم|مرافعه|اسره|خبير) /)) out.section = "محكمة";
    else if (has(/ (ال)?(مكتب|موكل|عقد|توكيل|اتعاب|استشاره) /) || has(/ (العاشر|فرع) /)) out.section = "مكتب";
    else if (out.date) out.section = "شخصي";
    if (out.section === "مكتب") out.branch = has(/ العاشر /) ? "العاشر" : has(/ بلبيس /) ? "بلبيس" : "";
    const c = all.match(/ (?:كود|رقم) (\d[\d/]*)(?: لسنه (\d{2,4}))? /);
    if (c) out.code = c[2] ? `${c[1]} لسنة ${c[2]}` : c[1];
    out.title = raw.filter((_, i) => !used[i]).join(" ");
    return out;
  }

  const plus = (t, m) => { const [h, x] = t.split(":").map(Number), v = Math.min(h * 60 + x + m, 1439); return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`; };
  const order = (a, b) => ((a.date || "9") + (a.time || "")).localeCompare((b.date || "9") + (b.time || ""));

  /** Buckets of the first screen. */
  function groups(items, now = new Date()) {
    const today = iso(now), hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const g = { waiting: [], today: [], tomorrow: [], week: [], later: [], undated: [] };
    for (const i of items.filter((x) => !x.done).sort(order)) {
      if (!i.date) { if (i.section !== "ملاحظات") g.undated.push(i); continue; }
      const n = diff(today, i.date);
      // an hour after it began, what matters is what happened there
      if (n < 0 || (n === 0 && i.time && plus(i.time, 60) <= hm)) g.waiting.push(i);
      else if (n === 0) g.today.push(i);
      else if (n === 1) g.tomorrow.push(i);
      else if (n <= 7) g.week.push(i);
      else g.later.push(i);
    }
    return g;
  }

  const clock = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "ص" : "م"}`; };
  const NAMES = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
  const MON = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  const long = (s) => { const [y, m, d] = s.split("-").map(Number); return `${NAMES[new Date(y, m - 1, d).getDay()]} ${d} ${MON[m - 1]}` + (y !== new Date().getFullYear() ? ` ${y}` : ""); };
  const near = (s, now = new Date()) => { const n = diff(iso(now), s); return n === 0 ? "النهارده" : n === 1 ? "بكرة" : n === -1 ? "امبارح" : long(s); };

  root.L = { parse, groups, order, norm, iso, day, diff, clock, long, near, NAMES };
})(globalThis);
