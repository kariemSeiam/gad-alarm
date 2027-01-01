package dev.kariem.gadalarm

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.format.DateFormat
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import dev.kariem.gadalarm.Ui.button
import dev.kariem.gadalarm.Ui.dp
import dev.kariem.gadalarm.Ui.text
import java.util.Date

class RingActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val a = RingService.ringing ?: run { finish(); return }
        val item = Items.ringText(this, a.id)
        val clock = text("", 84f, Ui.TEXT, true).apply { textAlignment = View.TEXT_ALIGNMENT_CENTER }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Ui.BG)
            setPadding(dp(32), dp(48), dp(32), dp(48))
        }
        root.addView(clock)
        root.addView(text(item?.first ?: a.label.ifEmpty { "اصحى" }, if (item == null) 24f else 28f, if (item == null) Ui.DIM else Ui.ACCENT, item != null).apply {
            textAlignment = View.TEXT_ALIGNMENT_CENTER
            setPadding(0, 0, 0, dp(if (item == null) 64 else 12))
        })
        if (item != null) root.addView(text(item.second, 18f, Ui.TEXT).apply {
            textAlignment = View.TEXT_ALIGNMENT_CENTER; maxLines = 12
            setPadding(0, 0, 0, dp(48))
        })
        root.addView(button(if (item == null) "صحيت ☀️" else "تمام") { send(RingService.STOP) }.apply { textSize = 24f; setPadding(0, dp(28), 0, dp(28)) })
        if (a.id != "test") root.addView(button("غفوة ${a.snooze} دقايق", false) { send(RingService.SNOOZE) })
        setContentView(root)
        fun tick() {
            if (RingService.ringing == null) { finish(); return }
            clock.text = DateFormat.getTimeFormat(this).format(Date())
            main.postDelayed({ tick() }, 500)
        }
        tick()
    }

    private fun send(action: String) {
        startService(Intent(this, RingService::class.java).setAction(action))
        finish()
    }

    // back must not silence an alarm by accident
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {}

    override fun onDestroy() { main.removeCallbacksAndMessages(null); super.onDestroy() }
}
