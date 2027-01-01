package dev.kariem.gadalarm

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** The screens are assets/index.html; this hands them the data and does what only the phone can. */
class MainActivity : Activity() {
    companion object {
        @Volatile private var live: MainActivity? = null
        fun changed() { live?.let { a -> a.runOnUiThread { a.js("onNative()") } } }
        /** path: "home", "new" or "item/ID" */
        fun open(c: Context, path: String): PendingIntent = PendingIntent.getActivity(
            c, 0, Intent(c, MainActivity::class.java).setData(Uri.parse("gad://$path")),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        private const val SAVE = 2
        private const val LOAD = 3
    }

    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private var ready = false
    private var first: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        WebView.enableSlowWholeDocumentDraw() // the report is drawn into a PDF, past the edge of the screen
        window.statusBarColor = Ui.BG
        window.navigationBarColor = Ui.BG
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web = WebView(this).apply {
            setBackgroundColor(Ui.BG)
            settings.javaScriptEnabled = true
            settings.blockNetworkLoads = true
            settings.textZoom = (100 * resources.configuration.fontScale).toInt().coerceIn(90, 130)
            addJavascriptInterface(Bridge(), "G")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
                override fun onPageFinished(v: WebView, url: String) { ready = true; first?.let { js(it) }; first = null }
            }
            loadUrl("file:///android_asset/index.html")
        }
        root = FrameLayout(this).apply { addView(web) }
        setContentView(root)
        if (b == null) follow(intent)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); follow(i) }

    private fun follow(i: Intent) {
        val text = i.getStringExtra(Intent.EXTRA_TEXT)
        when {
            i.action == Intent.ACTION_SEND && text != null -> js("openQuick(${JSONObject.quote(text.take(600))})")
            i.data?.host == "new" -> js("openQuick('')")
            i.data?.host == "item" -> js("openItem(${JSONObject.quote(i.data?.lastPathSegment ?: "")})")
        }
    }

    private fun js(code: String) { if (ready) web.evaluateJavascript(code, null) else if (code != "onNative()") first = code }

    override fun onResume() {
        super.onResume()
        live = this
        LinkService.start(this)
        Scheduler.sync(this)
    }
    override fun onPause() { live = null; super.onPause() }
    override fun onDestroy() { web.destroy(); super.onDestroy() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (!ready) return super.onBackPressed()
        web.evaluateJavascript("goBack()") { if (it != "true") moveTaskToBack(true) }
    }

    private fun stored() { Scheduler.sync(this); LinkService.flush() }
    private fun go(vararg list: Intent) = runOnUiThread {
        if (list.none { runCatching { startActivity(it) }.isSuccess }) say("مفيش تطبيق يفتحها")
    }
    private fun say(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()

    /** Called from the page, on a background thread. */
    inner class Bridge {
        private val c get() = this@MainActivity

        @JavascriptInterface fun newId() = UUID.randomUUID().toString().take(8)
        @JavascriptInterface fun state(): String = JSONObject()
            .put("items", JSONArray(Store.items(c))).put("priv", Store.priv(c))
            .put("alarms", JSONArray(Store.alarms(c).map { it.json() })).put("armed", JSONArray(Store.armed(c)))
            .put("checks", JSONArray(Health.checks(c).map { JSONObject().put("key", it.key).put("title", it.title).put("why", it.why).put("ok", it.ok) }))
            .put("connected", LinkService.connected).toString()

        @JavascriptInterface fun saveItem(j: String) { Store.editItem(c, JSONObject(j)); stored() }
        @JavascriptInterface fun savePriv(id: String, j: String) = Store.setPriv(c, id, JSONObject(j))
        @JavascriptInterface fun removeItem(id: String) { Store.deleteItem(c, id); stored() }
        @JavascriptInterface fun saveAlarm(j: String) {
            var a = Alarm.from(JSONObject(j))
            // a one-off needs its day, or it would ring again after an update
            if (a.enabled && a.days.isEmpty() && a.date.isEmpty()) a = a.copy(date = Alarm.dateOf(a.next(System.currentTimeMillis())!!))
            Store.edit(c, a); stored()
        }
        @JavascriptInterface fun removeAlarm(id: String) { Store.delete(c, id); stored() }

        @JavascriptInterface fun fix(key: String) { Health.checks(c).find { it.key == key }?.let { go(*it.fix.toTypedArray()) } }
        @JavascriptInterface fun vendorDone() { Store.setFlag(c, "vendor", true); LinkService.report() }
        @JavascriptInterface fun testRing() = Scheduler.ringNow(c, 10, 60)
        @JavascriptInterface fun dial(n: String) = go(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", n, null)))
        @JavascriptInterface fun whatsapp(n: String, text: String) {
            val u = Uri.parse("https://wa.me/$n" + if (text.isEmpty()) "" else "?text=" + Uri.encode(text))
            go(Intent(Intent.ACTION_VIEW, u).setPackage("com.whatsapp"), Intent(Intent.ACTION_VIEW, u).setPackage("com.whatsapp.w4b"), Intent(Intent.ACTION_VIEW, u))
        }
        @JavascriptInterface fun share(text: String) =
            go(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))
        @JavascriptInterface fun report(j: String, name: String) = runOnUiThread {
            Report(c, root, JSONObject(j).toString(), name) { u -> js("onReport(${JSONObject.quote(u?.toString() ?: "")})") }.start()
        }
        @JavascriptInterface fun openFile(u: String) =
            go(Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(u), "application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        @JavascriptInterface fun shareFile(u: String) {
            val i = Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM, Uri.parse(u)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            i.clipData = android.content.ClipData.newRawUri(null, Uri.parse(u))
            go(Intent.createChooser(i, null))
        }
        @JavascriptInterface fun backup() = runOnUiThread {
            pick(Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json").putExtra(Intent.EXTRA_TITLE, "gad-agenda-${java.time.LocalDate.now()}.json"), SAVE)
        }
        @JavascriptInterface fun restore() = runOnUiThread { pick(Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"), LOAD) }
    }

    @Suppress("DEPRECATION")
    private fun pick(i: Intent, code: Int) {
        runCatching { startActivityForResult(i.addCategory(Intent.CATEGORY_OPENABLE), code) }.onFailure { say("الموبايل مفتحش الملفات") }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        val u = data?.data ?: return
        if (result != RESULT_OK) return
        runCatching {
            if (code == SAVE) {
                val all = JSONObject().put("gad", 1).put("items", JSONArray(Store.items(this))).put("priv", Store.priv(this))
                    .put("alarms", JSONArray(Store.alarms(this).map { it.json() }))
                contentResolver.openOutputStream(u, "wt")!!.use { it.write(all.toString(1).toByteArray()) }
                say("النسخة اتحفظت")
            } else if (code == LOAD) {
                val o = JSONObject(contentResolver.openInputStream(u)!!.use { it.readBytes().decodeToString() })
                require(o.getInt("gad") == 1)
                val items = o.getJSONArray("items")
                val alarms = o.getJSONArray("alarms")
                // read it all before touching anything, so a broken file changes nothing
                val list = List(items.length()) { items.getJSONObject(it) }.onEach { it.getString("id"); Items.reminders(it) }
                val rings = List(alarms.length()) { Alarm.from(alarms.getJSONObject(it)) }
                list.forEach { Store.editItem(this, it) }
                rings.forEach { Store.edit(this, it) }
                o.optJSONObject("priv")?.let { p -> p.keys().forEach { Store.setPriv(this, it, p.getJSONObject(it)) } }
                stored()
                say("رجع ${list.size} ميعاد")
            }
        }.onFailure { Log.w("gad", "backup file", it); say("الملف ده مش نسخة من الأجندة") }
    }
}
