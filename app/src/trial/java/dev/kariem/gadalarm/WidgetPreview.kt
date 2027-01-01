package dev.kariem.gadalarm

import android.app.Activity
import android.os.Bundle
import android.widget.FrameLayout
import dev.kariem.gadalarm.Ui.dp

/** Trial build only: inflates the real widget so it can be seen without a launcher. */
class WidgetPreview : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        val box = FrameLayout(this).apply { setBackgroundColor(0xFF4A6070.toInt()); setPadding(dp(24), dp(90), dp(24), 0) }
        box.addView(Widget.draw(this).apply(applicationContext, box), FrameLayout.LayoutParams(-1, dp(290)))
        setContentView(box)
    }
}
