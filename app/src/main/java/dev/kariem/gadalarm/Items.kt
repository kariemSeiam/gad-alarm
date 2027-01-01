package dev.kariem.gadalarm

import android.content.Context
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.ChronoUnit

/** Agenda items and what the phone does about them: reminders, ring text, the next ones for the widget. */
object Items {
    private val DAYS = listOf("الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت", "الأحد")
    private val MONTHS = listOf("يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر")

    private fun day(i: JSONObject): LocalDate? = runCatching { LocalDate.parse(i.optString("date")) }.getOrNull()
    private fun hour(i: JSONObject): LocalTime? = runCatching { LocalTime.parse(i.optString("time")) }.getOrNull()

    /** Same rule as reminders() in worker.js: wall-clock minutes before; no hour means 8 pm the evening before. */
    fun reminders(i: JSONObject): List<Alarm> {
        val d = day(i) ?: return emptyList()
        if (i.optBoolean("done")) return emptyList()
        val asked = i.optJSONArray("remind")?.let { a -> List(a.length()) { a.getLong(it) } } ?: listOf(1440L, 120L)
        val t = hour(i)
        val mins = if (t != null) asked else if (asked.isEmpty()) asked else listOf(1440L)
        return mins.map { n ->
            val at = LocalDateTime.of(d, t ?: LocalTime.of(20, 0)).minusMinutes(n)
            Alarm("${i.getString("id")}-$n", at.toLocalTime().toString().take(5), at.toLocalDate().toString(),
                label = "${i.optString("section")}: ${i.optString("title")}", ramp = 20)
        }
    }

    fun reminders(c: Context) = Store.items(c).flatMap { reminders(it) }

    /** What to show while ringing. Sessions reminded in the same minute ring once, so all of them are named. */
    fun ringText(c: Context, id: String): Pair<String, String>? {
        val all = Store.items(c).map { it to reminders(it) }
        val mine = all.firstNotNullOfOrNull { (_, r) -> r.find { it.id == id } } ?: return null
        val list = all.filter { (_, r) -> r.any { it.date == mine.date && it.time == mine.time } }.map { it.first }
        if (list.size == 1) return list[0].optString("title") to describe(list[0])
        return (if (list.size == 2) "ميعادين في نفس الوقت" else "${list.size} مواعيد في نفس الوقت") to list.joinToString("\n\n") { it.optString("title") + "\n" + describe(it) }
    }

    private fun describe(i: JSONObject): String {
        val papers = i.optJSONArray("papers")
        val missing = papers?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty().filter { !it.optBoolean("ok") }.map { it.optString("t") }
        return listOfNotNull(
            listOf(whenText(i), i.optString("place")).filter { it.isNotEmpty() }.joinToString(" · "),
            missing.takeIf { it.isNotEmpty() }?.joinToString("، ", "ناقص: ")
        ).joinToString("\n")
    }

    fun clock(t: LocalTime): String = "${(t.hour + 11) % 12 + 1}:${t.minute.toString().padStart(2, '0')} ${if (t.hour < 12) "ص" else "م"}"
    fun dayText(d: LocalDate): String = when (ChronoUnit.DAYS.between(LocalDate.now(), d)) {
        0L -> "النهارده"
        1L -> "بكرة"
        else -> "${DAYS[d.dayOfWeek.value - 1]} ${d.dayOfMonth} ${MONTHS[d.monthValue - 1]}"
    }
    fun whenText(i: JSONObject): String = listOfNotNull(day(i)?.let { dayText(it) }, hour(i)?.let { clock(it) }).joinToString(" ")

    /** An hour after it began an item stops being "next" and starts waiting for its result. */
    private fun began(i: JSONObject, now: LocalDateTime): Boolean {
        val d = day(i) ?: return false
        return d < now.toLocalDate() || (d == now.toLocalDate() && hour(i)?.let { LocalDateTime.of(d, it).plusHours(1) <= now } == true)
    }
    private fun open(c: Context) = Store.items(c).filter { !it.optBoolean("done") && day(it) != null }
        .sortedBy { it.optString("date") + it.optString("time") }
    fun next(c: Context) = LocalDateTime.now().let { now -> open(c).filter { !began(it, now) } }
    fun waiting(c: Context, now: LocalDateTime = LocalDateTime.now()) = open(c).filter { began(it, now) }
}
