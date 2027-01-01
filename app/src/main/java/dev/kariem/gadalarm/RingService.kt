package dev.kariem.gadalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.media.ToneGenerator
import android.util.Log

class RingService : Service() {
    companion object {
        @Volatile var ringing: Alarm? = null
        const val STOP = "stop"
        const val SNOOZE = "snooze"
        private const val LIMIT = 10 * 60_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var tone: ToneGenerator? = null
    private var wake: PowerManager.WakeLock? = null
    private var oldVolume = -1
    private var autoSnoozed = 0

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        when (i?.action) {
            STOP -> { finish("dismissed"); return START_NOT_STICKY }
            SNOOZE -> { snooze(); return START_NOT_STICKY }
        }
        val id = i?.getStringExtra("id") ?: run { stopSelf(); return START_NOT_STICKY }
        val seconds = i.getIntExtra("seconds", 0)
        val alarm = Store.alarm(this, id)
            ?: Alarm(id, "00:00", label = if (id == "test") "تجربة" else "", volume = i.getIntExtra("volume", 80), ramp = 0)
        quiet()
        ringing = alarm
        foreground(alarm)
        noise(alarm)
        main.removeCallbacksAndMessages(null)
        ramp(alarm)
        val limit = if (id == "test") seconds.coerceIn(3, 120) * 1000L else LIMIT
        main.postDelayed({
            // nobody answered: rest and try again, three times
            if (id != "test" && autoSnoozed < 3) { autoSnoozed++; snooze() } else finish(if (id == "test") "test" else "unanswered")
        }, limit)
        LinkService.report()
        return START_REDELIVER_INTENT
    }

    private fun action(name: String) = PendingIntent.getService(
        this, 0, Intent(this, RingService::class.java).setAction(name), PendingIntent.FLAG_IMMUTABLE
    )

    private fun foreground(a: Alarm) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("ring", "المنبه وهو بيرن", NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(null, null); enableVibration(false)
        })
        val screen = PendingIntent.getActivity(
            this, 1, Intent(this, RingActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE
        )
        val icon = Icon.createWithResource(this, R.drawable.ic_stat)
        val item = Items.ringText(this, a.id)
        val n = Notification.Builder(this, "ring").setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(item?.first ?: a.label.ifEmpty { "المنبه" }).setContentText(item?.second ?: "اصحى")
            .setCategory(Notification.CATEGORY_ALARM).setOngoing(true)
            .setFullScreenIntent(screen, true).setContentIntent(screen)
            .addAction(Notification.Action.Builder(icon, if (item == null) "صحيت" else "تمام", action(STOP)).build())
            .addAction(Notification.Action.Builder(icon, "غفوة", action(SNOOZE)).build())
            .build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
        else startForeground(1, n)
    }

    private fun noise(a: Alarm) {
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gad:ring")
            .apply { acquire(LIMIT + 5000) }
        val audio = getSystemService(AudioManager::class.java)
        oldVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
        runCatching { audio.setStreamVolume(AudioManager.STREAM_ALARM, (max * a.volume / 100).coerceAtLeast(1), 0) }
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        // the user's alarm sound, then the ringtone; before the first unlock either can be unreadable
        player = listOf(RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE).firstNotNullOfOrNull { type ->
            runCatching {
                MediaPlayer().apply {
                    setAudioAttributes(attrs)
                    setDataSource(this@RingService, RingtoneManager.getDefaultUri(type))
                    isLooping = true
                    prepare()
                    start()
                }
            }.onFailure { Log.w("gad", "sound failed", it) }.getOrNull()
        }
        if (player == null) beep()
        if (a.vibrate) {
            val v = getSystemService(Vibrator::class.java)
            val effect = VibrationEffect.createWaveform(longArrayOf(0, 700, 500), 0)
            if (Build.VERSION.SDK_INT >= 33) v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
            else @Suppress("DEPRECATION") v.vibrate(effect, attrs)
        }
    }

    private fun beep() {
        tone = tone ?: ToneGenerator(AudioManager.STREAM_ALARM, 100)
        tone?.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 900)
        main.postDelayed({ if (ringing != null) beep() }, 1200)
    }

    private fun ramp(a: Alarm) {
        val p = player ?: return
        if (a.ramp <= 0) return
        val began = System.currentTimeMillis()
        fun step() {
            val part = ((System.currentTimeMillis() - began) / (a.ramp * 1000f)).coerceIn(0f, 1f)
            val v = 0.08f + 0.92f * part
            runCatching { p.setVolume(v, v) }
            if (part < 1f && player === p) main.postDelayed({ step() }, 500)
        }
        step()
    }

    private fun snooze() {
        val a = ringing
        if (a != null && a.id != "test") {
            Store.snooze(this, a.id, System.currentTimeMillis() + a.snooze * 60_000L)
            Scheduler.sync(this)
        }
        finish("snoozed")
    }

    private fun quiet() {
        player?.runCatching { stop(); release() }
        player = null
        tone?.release()
        tone = null
        getSystemService(Vibrator::class.java).cancel()
        if (oldVolume >= 0) runCatching { getSystemService(AudioManager::class.java).setStreamVolume(AudioManager.STREAM_ALARM, oldVolume, 0) }
        oldVolume = -1
        wake?.takeIf { it.isHeld }?.release()
        wake = null
    }

    private fun finish(kind: String) {
        val a = ringing
        if (a != null && a.id != "test") Store.event(this, kind, a.id)
        main.removeCallbacksAndMessages(null)
        quiet()
        ringing = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        LinkService.report()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        quiet()
        ringing = null
    }
}
