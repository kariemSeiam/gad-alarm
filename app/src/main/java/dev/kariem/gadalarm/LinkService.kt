package dev.kariem.gadalarm

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/** The phone dials out and holds the line; alarms never depend on it once armed. */
class LinkService : Service() {
    companion object {
        @Volatile var connected = false
        @Volatile private var live: LinkService? = null

        fun start(c: Context) {
            runCatching { c.startForegroundService(Intent(c, LinkService::class.java)) }
                .onFailure { Log.w("gad", "link start refused", it) }
        }
        fun report() { live?.let { s -> s.main.post { s.send("report") } } }
        fun flush() { live?.let { s -> s.main.post { s.sendOps(); s.send("report") } } }
    }

    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().pingInterval(45, TimeUnit.SECONDS).build()
    private var socket: WebSocket? = null
    private var wait = 2000L
    private val retry = Runnable { connect() }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) { main.post { wait = 2000; reconnect() } }
    }

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() {
        live = this
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("link", "الاتصال", NotificationManager.IMPORTANCE_MIN))
        val n = Notification.Builder(this, "link").setSmallIcon(R.drawable.ic_stat).setContentTitle("أجندة جاد شغالة")
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(2, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(2, n)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
    }

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        if (socket == null) connect() else send("report")
        watchdog()
        return START_STICKY
    }

    /** If the system kills us, an alarm brings the line back within a quarter hour. */
    private fun watchdog() {
        val pi = PendingIntent.getBroadcast(
            this, 0, Intent(this, AlarmReceiver::class.java).setData(Uri.parse("gad://alarm/link")),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        runCatching {
            getSystemService(AlarmManager::class.java).setExactAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 15 * 60_000, pi
            )
        }
    }

    private fun reconnect() {
        socket?.cancel()
        socket = null
        connected = false
        connect()
    }

    private fun connect() {
        main.removeCallbacks(retry)
        if (socket != null) return
        val req = Request.Builder().url(BuildConfig.SERVER).header("Authorization", "Bearer ${BuildConfig.TOKEN}").build()
        socket = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, r: Response) { main.post {
                if (ws !== socket) return@post
                connected = true; wait = 2000
                // hello first: it tells the server which version and revision it is talking to
                send("hello"); sendOps()
                MainActivity.changed()
            } }
            override fun onMessage(ws: WebSocket, text: String) { main.post { if (ws === socket) receive(text) } }
            override fun onClosing(ws: WebSocket, code: Int, reason: String) {
                ws.close(1000, null)
                // 4000: another phone took over; do not fight it
                main.post { lost(ws, if (code == 4000) 15 * 60_000 else wait) }
            }
            override fun onFailure(ws: WebSocket, t: Throwable, r: Response?) { main.post { lost(ws, wait) } }
        })
    }

    private fun lost(ws: WebSocket, after: Long) {
        if (ws !== socket) return
        socket = null
        connected = false
        main.postDelayed(retry, after)
        wait = (wait * 2).coerceAtMost(60_000)
    }

    private fun receive(text: String) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        try {
            when (m.getString("t")) {
                "items" -> Store.mergeItems(this, m.getJSONArray("items"))
                "state" -> {
                    Store.applyServer(this, m.getInt("rev"), m.getJSONArray("alarms"))
                    if (m.has("items_rev")) Store.setItemsRev(this, m.getInt("items_rev"))
                    Scheduler.sync(this)
                    send("report")
                }
                "ack" -> Store.ack(this, m.getInt("op"))
                "cmd" -> if (m.getString("cmd") == "ring") Scheduler.ringNow(this, m.optInt("seconds", 20), m.optInt("volume", 80))
                else if (RingService.ringing != null) startService(Intent(this, RingService::class.java).setAction(RingService.STOP))
                else send("report")
            }
        } catch (e: Exception) {
            Log.e("gad", "bad message", e)
        }
    }

    private fun sendOps() { Store.array(this, "ops").forEach { socket?.send(it.toString()) } }

    private fun send(type: String) {
        val ws = socket ?: return
        if (!connected) return
        val events = Store.takeEvents(this)
        val m = JSONObject().put("t", type).put("rev", Store.rev(this)).put("items_rev", Store.itemsRev(this))
            .put("armed", JSONArray(Store.armed(this))).put("events", JSONArray(events))
            .put("ringing", RingService.ringing != null).put("health", Health.json(this))
            .put("device", JSONObject().put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL)
                .put("name", Health.deviceName(this)).put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT)
                .put("app", BuildConfig.VERSION_NAME).put("tz", TimeZone.getDefault().id))
        if (!ws.send(m.toString())) events.forEach { Store.event(this, it.getString("kind"), it.getString("id")) }
    }

    override fun onDestroy() {
        live = null
        connected = false
        main.removeCallbacksAndMessages(null)
        runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
        socket?.cancel()
        socket = null
    }
}
