package dev.kariem.gadalarm

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

data class Alarm(
    val id: String, val time: String, val date: String = "", val days: List<String> = emptyList(),
    val label: String = "", val enabled: Boolean = true, val volume: Int = 80, val ramp: Int = 30,
    val snooze: Int = 9, val vibrate: Boolean = true
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("time", time).put("date", date)
        .put("days", JSONArray(days)).put("label", label).put("enabled", enabled).put("volume", volume)
        .put("ramp_seconds", ramp).put("snooze_minutes", snooze).put("vibrate", vibrate)

    /** The next ring strictly after [after], in the phone's own timezone. Null if it can never ring again. */
    fun next(after: Long): Long? {
        if (!enabled) return null
        val (h, m) = time.split(":").map { it.toInt() }
        val c = Calendar.getInstance().apply {
            timeInMillis = after; set(Calendar.HOUR_OF_DAY, h); set(Calendar.MINUTE, m)
            set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }
        if (date.isNotEmpty() && days.isEmpty()) {
            val (y, mo, d) = date.split("-").map { it.toInt() }
            c.set(y, mo - 1, d)
            return c.timeInMillis.takeIf { it > after }
        }
        for (i in 0..7) {
            if (c.timeInMillis > after && (days.isEmpty() || DAYS[c.get(Calendar.DAY_OF_WEEK) - 1] in days)) return c.timeInMillis
            c.add(Calendar.DAY_OF_MONTH, 1)
        }
        return null
    }

    companion object {
        val DAYS = listOf("sun", "mon", "tue", "wed", "thu", "fri", "sat")
        fun from(o: JSONObject) = Alarm(
            o.getString("id"), o.getString("time"), o.optString("date"),
            o.optJSONArray("days")?.let { a -> List(a.length()) { a.getString(it) } } ?: emptyList(),
            o.optString("label"), o.optBoolean("enabled", true), o.optInt("volume", 80),
            o.optInt("ramp_seconds", 30), o.optInt("snooze_minutes", 9), o.optBoolean("vibrate", true)
        )
        fun dateOf(ms: Long): String = Calendar.getInstance().apply { timeInMillis = ms }.let {
            String.format(Locale.US, "%04d-%02d-%02d", it.get(Calendar.YEAR), it.get(Calendar.MONTH) + 1, it.get(Calendar.DAY_OF_MONTH))
        }
    }
}

/** Device-protected storage: readable after a reboot, before the first unlock. */
object Store {
    private fun prefs(c: Context): SharedPreferences =
        c.createDeviceProtectedStorageContext().getSharedPreferences("s", Context.MODE_PRIVATE)

    fun array(c: Context, key: String): List<JSONObject> {
        val a = JSONArray(prefs(c).getString(key, "[]"))
        return List(a.length()) { a.getJSONObject(it) }
    }
    private fun put(c: Context, key: String, list: List<JSONObject>) {
        prefs(c).edit().putString(key, JSONArray(list).toString()).commit()
    }

    fun alarms(c: Context) = array(c, "alarms").map { Alarm.from(it) }
    fun alarm(c: Context, id: String) = (alarms(c) + Items.reminders(c)).find { it.id == id }
    fun rev(c: Context) = prefs(c).getInt("rev", 0)
    fun flag(c: Context, key: String) = prefs(c).getBoolean(key, false)
    fun setFlag(c: Context, key: String, v: Boolean) { prefs(c).edit().putBoolean(key, v).commit() }

    private fun save(c: Context, list: List<Alarm>) = put(c, "alarms", list.map { it.json() })

    /** The server's wanted state, with our not-yet-acknowledged edits laid on top. */
    @Synchronized fun applyServer(c: Context, rev: Int, list: JSONArray) {
        var alarms = List(list.length()) { Alarm.from(list.getJSONObject(it)) }
        for (op in array(c, "ops")) if ("item" !in op.getString("op")) alarms = applyOp(alarms, op)
        save(c, alarms)
        prefs(c).edit().putInt("rev", rev).commit()
    }
    private fun applyOp(list: List<Alarm>, op: JSONObject): List<Alarm> =
        if (op.getString("op") == "delete") list.filter { it.id != op.getString("id") }
        else Alarm.from(op.getJSONObject("alarm")).let { a -> list.filter { it.id != a.id } + a }

    fun items(c: Context) = array(c, "items")
    fun item(c: Context, id: String) = items(c).find { it.getString("id") == id }
    fun itemsRev(c: Context) = prefs(c).getInt("items_rev", 0)
    fun setItemsRev(c: Context, rev: Int) { prefs(c).edit().putInt("items_rev", rev).commit() }

    /** Changed items from the server. One with an edit still waiting here keeps the edit. */
    @Synchronized fun mergeItems(c: Context, list: JSONArray) {
        val mine = array(c, "ops").map { itemId(it) }.toSet()
        val fresh = List(list.length()) { list.getJSONObject(it) }.filter { it.getString("id") !in mine }
        putItems(c, fresh)
    }
    private fun putItems(c: Context, fresh: List<JSONObject>) {
        val ids = fresh.map { it.getString("id") }.toSet()
        put(c, "items", items(c).filter { it.getString("id") !in ids } + fresh.filter { !it.optBoolean("deleted") })
        // a snoozed reminder of a changed item is about the old version
        snoozes(c).keys().asSequence().toList().filter { it.substringBeforeLast("-") in ids }.forEach { snooze(c, it, null) }
    }
    private fun itemId(op: JSONObject) = when (op.getString("op")) {
        "item" -> op.getJSONObject("item").getString("id")
        "unitem" -> op.getString("id")
        else -> ""
    }
    @Synchronized fun editItem(c: Context, i: JSONObject) { putItems(c, listOf(i)); queueItem(c, JSONObject().put("op", "item").put("item", i)) }
    @Synchronized fun deleteItem(c: Context, id: String) {
        putItems(c, listOf(JSONObject().put("id", id).put("deleted", true)))
        queueItem(c, JSONObject().put("op", "unitem").put("id", id))
        setPriv(c, id, null)
    }
    /** Only the last version of an item needs to reach the server. */
    private fun queueItem(c: Context, op: JSONObject) {
        put(c, "ops", array(c, "ops").filter { itemId(it) != itemId(op) } + number(c, op))
    }

    /** Client names and phones: encrypted until the phone is unlocked, and never part of anything sent. */
    private fun secret(c: Context) = c.applicationContext.getSharedPreferences("private", Context.MODE_PRIVATE)
    fun priv(c: Context) = JSONObject().also { o -> secret(c).all.forEach { (k, v) -> o.put(k, JSONObject(v as String)) } }
    fun setPriv(c: Context, id: String, o: JSONObject?) {
        secret(c).edit().apply { if (o == null) remove(id) else putString(id, o.toString()) }.commit()
    }

    private fun number(c: Context, op: JSONObject): JSONObject {
        val n = prefs(c).getInt("opn", 0) + 1
        prefs(c).edit().putInt("opn", n).commit()
        return op.put("t", "op").put("n", n)
    }
    @Synchronized private fun addOp(c: Context, op: JSONObject) {
        number(c, op)
        save(c, applyOp(alarms(c), op))
        put(c, "ops", array(c, "ops") + op)
    }
    fun edit(c: Context, a: Alarm) = addOp(c, JSONObject().put("op", "put").put("alarm", a.json()))
    fun delete(c: Context, id: String) = addOp(c, JSONObject().put("op", "delete").put("id", id))
    @Synchronized fun ack(c: Context, n: Int) = put(c, "ops", array(c, "ops").filter { it.getInt("n") != n })
    /** A one-off that has rung: switch it off here now; the server does the same when told. */
    @Synchronized fun spent(c: Context, id: String) =
        save(c, alarms(c).map { if (it.id == id && it.days.isEmpty()) it.copy(enabled = false) else it })

    @Synchronized fun event(c: Context, kind: String, id: String) =
        put(c, "events", (array(c, "events") + JSONObject().put("kind", kind).put("id", id).put("at", System.currentTimeMillis())).takeLast(30))
    @Synchronized fun takeEvents(c: Context) = array(c, "events").also { put(c, "events", emptyList()) }

    fun armed(c: Context) = array(c, "armed")
    fun setArmed(c: Context, list: List<JSONObject>) = put(c, "armed", list)

    fun snoozes(c: Context): JSONObject = JSONObject(prefs(c).getString("snoozes", "{}")!!)
    @Synchronized fun snooze(c: Context, id: String, at: Long?) {
        val o = snoozes(c)
        if (at == null) o.remove(id) else o.put(id, at)
        prefs(c).edit().putString("snoozes", o.toString()).commit()
    }
}
