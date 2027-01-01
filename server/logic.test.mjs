// The phone's own rules, without a phone. Usage: TZ=Africa/Cairo node logic.test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
vm.runInThisContext(readFileSync(new URL("../app/src/main/assets/logic.js", import.meta.url), "utf8"));
const L = globalThis.L;
const now = new Date(2027, 0, 1, 21, 30); // a Friday
let bad = 0, n = 0;
const eq = (line, want) => {
  n++;
  const got = L.parse(line, now);
  for (const k in want) if (got[k] !== want[k]) { bad++; console.log("FAIL", line, k, "want", want[k], "got", got[k]); }
};
eq("جلسة كود 15 الأحد 10 ص", { title: "جلسة كود 15", section: "محكمة", date: "2027-01-03", time: "10:00", code: "15" });
eq("جلسة كود ١٥ يوم الأحد الساعة ٩", { title: "جلسة كود ١٥", date: "2027-01-03", time: "09:00", code: "15" });
eq("تجديد رخصة يوم الأحد 10 الصبح", { section: "مرور", date: "2027-01-03", time: "10:00", title: "تجديد رخصة" });
eq("عقد إيجار مكتب العاشر بكرة 6 م", { section: "مكتب", branch: "العاشر", date: "2027-01-02", time: "18:00" });
eq("قضية رقم 1234 لسنة 2026 جنح بلبيس 20/1", { section: "محكمة", code: "1234 لسنة 2026", date: "2027-01-20", time: "", title: "قضية رقم 1234 لسنة 2026 جنح بلبيس", branch: "" });
eq("دكتور الاسنان بعد بكرة الساعة 5 ونص", { section: "شخصي", date: "2027-01-03", time: "17:30", title: "دكتور الاسنان" });
eq("معارضة 15 يناير", { section: "محكمة", date: "2027-01-15", title: "معارضة" });
eq("جلسة استئناف 3 مارس 2027 الساعة 9:30", { date: "2027-03-03", time: "09:30", title: "جلسة استئناف" });
eq("اجتماع الجمعة 8 بالليل", { date: "2027-01-08", time: "20:00" });
eq("اجتماع الجمعة 11 بالليل", { date: "2027-01-01", time: "23:00" });
eq("فطار الجمعة الجاية", { date: "2027-01-08", title: "فطار" });
eq("مقابلة موكل السبت 12 الضهر فرع بلبيس", { section: "مكتب", branch: "بلبيس", date: "2027-01-02", time: "12:00" });
eq("ميعاد 1 الضهر بكرة", { time: "13:00", date: "2027-01-02" });
eq("جلسة 30/2", { date: "" });
eq("جلسة 5/12", { date: "2027-12-05" });
eq("جلسة 31/12/2026", { date: "2026-12-31" });
eq("الساعة 11 بالليل دوا", { date: "2027-01-01", time: "23:00", title: "دوا" });
eq("الساعة 8 الصبح دوا", { date: "2027-01-02", time: "08:00" });
eq("الساعة 14:30 خبير", { time: "14:30", section: "محكمة" });
eq("ملحوظة رقم الخبير عند الكاتب", { section: "ملاحظات", date: "", time: "" });
eq("3 موكلين عايزين رد", { date: "", time: "" });
eq("قضية 10 متهمين الخميس", { time: "", date: "2027-01-07", title: "قضية 10 متهمين" });
eq("جلسة بعد اسبوعين الساعة 10 الا ربع", { date: "2027-01-15", time: "09:45" });
eq("تأجيل بعد 45 يوم", { date: "2027-02-15" });
eq("<b>x</b> بكرة", { title: "<b>x</b>" });
eq("", { title: "", section: "", date: "" });
const it = (id, date, time = "", x = {}) => ({ id, date, time, section: "محكمة", ...x });
const g = L.groups([it("a", "2026-12-31"), it("b", "2027-01-01", "20:00"), it("c", "2027-01-01", "21:00"), it("d", "2027-01-01"), it("e", "2027-01-02", "09:00"), it("f", "2027-01-08"), it("g", "2027-01-09"), it("h", ""), it("i", "", "", { section: "ملاحظات" }), it("j", "2027-01-02", "08:00"), it("k", "2026-12-01", "", { done: true })], now);
const s = Object.entries(g).map(([k, v]) => k + ":" + v.map((x) => x.id).join("")).join(" ");
n++; if (s !== "waiting:ab today:dc tomorrow:je week:f later:g undated:h") { bad++; console.log("FAIL groups", s); }
n++; if (L.clock("00:05") !== "12:05 ص" || L.clock("12:00") !== "12:00 م") { bad++; console.log("FAIL clock"); }
console.log(bad ? `${bad} FAILED` : `ALL ${n} PASS`);
process.exit(bad ? 1 : 0);
