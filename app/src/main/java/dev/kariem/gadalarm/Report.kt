package dev.kariem.gadalarm

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/** assets/report.html drawn page by page into an A4 PDF in Downloads. It sits behind the screen while it draws. */
@SuppressLint("SetJavaScriptEnabled")
class Report(private val a: Activity, private val root: FrameLayout, private val data: String, private val name: String, private val done: (Uri?) -> Unit) {
    private companion object { const val W = 794; const val H = 1123 } // A4 in CSS pixels
    private val d = a.resources.displayMetrics.density
    private val ui = Handler(Looper.getMainLooper())
    private val pdf = PdfDocument()
    private var over = false
    private val web = WebView(a)

    fun start() {
        web.settings.javaScriptEnabled = true
        web.settings.blockNetworkLoads = true
        web.settings.textZoom = 100
        web.addJavascriptInterface(this, "P")
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(v: WebView, url: String) = v.evaluateJavascript("start($data)", null)
        }
        root.addView(web, 0, FrameLayout.LayoutParams((W * d).toInt(), (H * d).toInt()))
        web.loadUrl("file:///android_asset/report.html")
        ui.postDelayed({ finish(null) }, 30_000)
    }

    @JavascriptInterface fun ready(pages: Int) { ui.post { draw(0, pages) } }
    @JavascriptInterface fun failed(why: String) { Log.e("gad", "report: $why"); ui.post { finish(null) } }

    private fun draw(n: Int, pages: Int) {
        if (over) return
        web.evaluateJavascript("show($n)") {
            web.postVisualStateCallback(n.toLong(), object : WebView.VisualStateCallback() {
                override fun onComplete(id: Long) { ui.postDelayed({ page(n, pages) }, 80) }
            })
        }
    }

    private fun page(n: Int, pages: Int) {
        if (over) return
        try {
            val p = pdf.startPage(PdfDocument.PageInfo.Builder(595, 842, n + 1).create())
            val s = 595f / web.width
            p.canvas.scale(s, s)
            web.draw(p.canvas)
            pdf.finishPage(p)
            if (n + 1 < pages) draw(n + 1, pages) else finish(save())
        } catch (e: Exception) {
            Log.e("gad", "report", e)
            finish(null)
        }
    }

    /** A report deleted by a file manager can leave its name taken in MediaStore: then the time makes a new one. */
    private fun save(): Uri = try { write(name) } catch (e: Exception) {
        Log.w("gad", "report name", e)
        write(name + " " + LocalTime.now().format(DateTimeFormatter.ofPattern("HH-mm-ss")))
    }

    private fun write(name: String): Uri {
        val r = a.contentResolver
        val v = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name.replace(Regex("[\\\\/:*?\"<>|\\n]"), "-").take(80) + ".pdf")
            put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)!!
        try {
            r.openOutputStream(u)!!.use { pdf.writeTo(it) }
            r.update(u, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            runCatching { r.delete(u, null, null) }
            throw e
        }
        return u
    }

    private fun finish(u: Uri?) {
        if (over) return
        over = true
        ui.removeCallbacksAndMessages(null)
        pdf.close()
        root.removeView(web)
        web.destroy()
        done(u)
    }
}
