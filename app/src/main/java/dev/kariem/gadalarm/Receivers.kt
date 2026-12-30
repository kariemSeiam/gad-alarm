package dev.kariem.gadalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val id = i.data?.lastPathSegment ?: return
        if (id == "link") { LinkService.start(c); return }
        c.startForegroundService(
            Intent(c, RingService::class.java).putExtra("id", id)
                .putExtra("seconds", i.getIntExtra("seconds", 0)).putExtra("volume", i.getIntExtra("volume", 80))
        )
        if (id != "test") {
            Store.snooze(c, id, null)
            Store.spent(c, id)
            Store.event(c, "rang", id)
            Scheduler.sync(c)
        }
    }
}

/** Reboot, update, clock or timezone change: arm everything again and say what was missed. */
class SystemReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val booted = i.action == Intent.ACTION_BOOT_COMPLETED || i.action == Intent.ACTION_LOCKED_BOOT_COMPLETED
        if (booted) {
            val now = System.currentTimeMillis()
            for (x in Store.armed(c)) {
                val id = x.getString("id")
                val late = now - x.getLong("next")
                if (late <= 0) continue
                Store.spent(c, id)
                Store.snooze(c, id, null)
                if (late < 30 * 60_000) {
                    c.startForegroundService(Intent(c, RingService::class.java).putExtra("id", id))
                    Store.event(c, "rang", id)
                } else {
                    Store.event(c, "missed", id)
                    val nm = c.getSystemService(NotificationManager::class.java)
                    nm.createNotificationChannel(NotificationChannel("missed", "منبهات فاتت", NotificationManager.IMPORTANCE_HIGH))
                    nm.notify(id.hashCode(), Notification.Builder(c, "missed").setSmallIcon(R.drawable.ic_stat)
                        .setContentTitle("فاتك منبه").setContentText("الموبايل كان مقفول وقتها").build())
                }
            }
        }
        Scheduler.sync(c)
        LinkService.start(c)
    }
}
