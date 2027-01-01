package dev.kariem.gadalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.json.JSONObject
import java.time.LocalDateTime
import java.time.ZoneId

object Scheduler {
    private fun fire(c: Context, id: String) = PendingIntent.getBroadcast(
        c, 0, Intent(c, AlarmReceiver::class.java).setData(Uri.parse("gad://alarm/$id"))
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun show(c: Context) = PendingIntent.getActivity(
        c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
    )

    /** Make AlarmManager match what is stored. setAlarmClock fires through Doze and shows the clock icon. */
    @Synchronized fun sync(c: Context) {
        val am = c.getSystemService(AlarmManager::class.java)
        Store.armed(c).forEach { am.cancel(fire(c, it.getString("id"))) }
        val now = System.currentTimeMillis()
        val alarms = Store.alarms(c) + Items.reminders(c)
        val snoozes = Store.snoozes(c)
        val armed = mutableListOf<JSONObject>()
        for (a in alarms) {
            val snooze = snoozes.optLong(a.id, 0).takeIf { it > now }
            val at = listOfNotNull(a.next(now), snooze).minOrNull() ?: continue
            try {
                am.setAlarmClock(AlarmManager.AlarmClockInfo(at, show(c)), fire(c, a.id))
                armed += JSONObject().put("id", a.id).put("next", at)
            } catch (e: SecurityException) {
                // no exact-alarm permission: not listed as armed, so nobody is told it is set
            }
        }
        val ids = alarms.map { it.id }.toSet()
        snoozes.keys().asSequence().toList().filter { it !in ids }.forEach { Store.snooze(c, it, null) }
        Store.setArmed(c, armed)
        askLater(c, am)
        Widget.update(c)
        MainActivity.changed()
    }

    /** 4 pm, if a session began and nobody wrote what was decided: a quiet notification, not a ring. */
    private fun askLater(c: Context, am: AlarmManager) {
        var at = LocalDateTime.now().withHour(16).withMinute(0).withSecond(0).withNano(0)
        if (at <= LocalDateTime.now()) at = at.plusDays(1)
        val pi = fire(c, "ask")
        if (Items.waiting(c, at).isEmpty()) am.cancel(pi)
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), pi)
    }

    /** A test ring goes through the same road as a real alarm. */
    fun ringNow(c: Context, seconds: Int, volume: Int) {
        val i = Intent(c, AlarmReceiver::class.java).setData(Uri.parse("gad://alarm/test"))
            .putExtra("seconds", seconds).putExtra("volume", volume).addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
        val pi = PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        c.getSystemService(AlarmManager::class.java)
            .setAlarmClock(AlarmManager.AlarmClockInfo(System.currentTimeMillis() + 300, show(c)), pi)
    }
}
