package dev.kariem.gadalarm

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

object Ui {
    val BG = Color.parseColor("#0E0E0E")
    val CARD = Color.parseColor("#1A1A1A")
    val ACCENT = Color.parseColor("#D8AC52")
    val TEXT = Color.parseColor("#F3EFE6")
    val DIM = Color.parseColor("#A39D90")

    fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    fun Context.text(s: String, size: Float, color: Int = TEXT, bold: Boolean = false) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); textDirection = View.TEXT_DIRECTION_RTL
        textAlignment = View.TEXT_ALIGNMENT_VIEW_START
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    fun Context.round(color: Int, radius: Int = 18) = GradientDrawable().apply { setColor(color); cornerRadius = dp(radius).toFloat() }

    fun Context.button(label: String, filled: Boolean = true, onClick: () -> Unit) =
        text(label, 16f, if (filled) BG else ACCENT, true).apply {
            gravity = Gravity.CENTER
            textAlignment = View.TEXT_ALIGNMENT_CENTER
            background = round(if (filled) ACCENT else CARD, 14)
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8); bottomMargin = dp(4) }
            setOnClickListener { onClick() }
        }
}
