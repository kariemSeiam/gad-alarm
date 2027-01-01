package dev.kariem.gadalarm

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews

/** The next four on the home screen, each opening its own page, and a button to add one. */
class Widget : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) = ids.forEach { m.updateAppWidget(it, draw(c)) }

    companion object {
        private val ROWS = listOf(
            Triple(R.id.r1, R.id.t1, R.id.w1), Triple(R.id.r2, R.id.t2, R.id.w2),
            Triple(R.id.r3, R.id.t3, R.id.w3), Triple(R.id.r4, R.id.t4, R.id.w4)
        )

        fun update(c: Context) {
            runCatching { AppWidgetManager.getInstance(c)?.updateAppWidget(ComponentName(c, Widget::class.java), draw(c)) }
        }

        internal fun draw(c: Context) = RemoteViews(c.packageName, R.layout.widget).apply {
            val next = Items.next(c)
            val waiting = Items.waiting(c).size
            setTextViewText(R.id.head, if (waiting > 0) "$waiting مستنية تكتب حصل إيه" else "اللي جاي")
            setOnClickPendingIntent(R.id.top, MainActivity.open(c, "home"))
            setOnClickPendingIntent(R.id.add, MainActivity.open(c, "new"))
            setViewVisibility(R.id.none, if (next.isEmpty()) View.VISIBLE else View.GONE)
            ROWS.forEachIndexed { n, (row, title, at) ->
                val i = next.getOrNull(n)
                setViewVisibility(row, if (i == null) View.GONE else View.VISIBLE)
                if (i == null) return@forEachIndexed
                setTextViewText(title, i.optString("title"))
                setTextViewText(at, listOf(Items.whenText(i), i.optString("place")).filter { it.isNotEmpty() }.joinToString(" · "))
                setOnClickPendingIntent(row, MainActivity.open(c, "item/" + i.getString("id")))
            }
        }
    }
}
