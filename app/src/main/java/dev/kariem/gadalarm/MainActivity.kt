package dev.kariem.gadalarm

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.TimePickerDialog
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.format.DateFormat
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import dev.kariem.gadalarm.Ui.button
import dev.kariem.gadalarm.Ui.card
import dev.kariem.gadalarm.Ui.dp
import dev.kariem.gadalarm.Ui.text
import java.util.Date
import java.util.Locale
import java.util.UUID

class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var body: LinearLayout
    private var drawn = ""
    private val dayNames = arrayOf("الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت")

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.statusBarColor = Ui.BG
        window.navigationBarColor = Ui.BG
        body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(24), dp(18), dp(32))
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        setContentView(ScrollView(this).apply { setBackgroundColor(Ui.BG); addView(body) })
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    override fun onResume() {
        super.onResume()
        Scheduler.sync(this)
        LinkService.start(this)
        drawn = ""
        fun tick() { draw(); main.postDelayed({ tick() }, 1500) }
        tick()
    }

    override fun onPause() { super.onPause(); main.removeCallbacksAndMessages(null) }

    private fun changed() {
        Scheduler.sync(this)
        LinkService.flush()
        drawn = ""
        draw()
    }

    private fun clock(ms: Long) = DateFormat.getTimeFormat(this).format(Date(ms))
    private fun whenText(ms: Long) = java.text.SimpleDateFormat("EEEE d MMMM", Locale("ar", "EG")).format(Date(ms)) + " · " + clock(ms)

    private fun draw() {
        val alarms = Store.alarms(this).sortedBy { it.time }
        val armed = Store.armed(this).associate { it.getString("id") to it.getLong("next") }
        val checks = Health.checks(this)
        val now = "${LinkService.connected}|${alarms}|${armed}|${checks.map { it.ok }}"
        if (now == drawn) return
        drawn = now
        body.removeAllViews()

        body.addView(card(
            text(Health.deviceName(this), 22f, Ui.TEXT, true),
            text("${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}", 13f, Ui.DIM),
            text(if (LinkService.connected) "● متوصل، Claude يقدر يظبط المنبهات" else "○ مش متوصل دلوقتي. المنبهات المتظبطة هترن برضه",
                14f, if (LinkService.connected) Ui.GOOD else Ui.BAD).apply { setPadding(0, dp(8), 0, 0) }
        ))

        val next = armed.values.minOrNull()
        body.addView(card(
            text("المنبه الجاي", 13f, Ui.DIM),
            text(next?.let { clock(it) } ?: "مفيش", 48f, Ui.ACCENT, true),
            text(next?.let { whenText(it) } ?: "ضيف منبه من هنا، أو قول لـ Claude", 14f, Ui.DIM)
        ))

        val todo = checks.filter { !it.ok }
        if (todo.isNotEmpty()) {
            val box = card(text("ناقص ${todo.size} عشان تعتمد عليه", 18f, Ui.BAD, true))
            for (k in todo) {
                box.addView(text(k.title, 16f, Ui.TEXT, true).apply { setPadding(0, dp(12), 0, 0) })
                box.addView(text(k.why, 13f, Ui.DIM))
                box.addView(button("افتح الإعداد", false) { open(k) })
                if (k.key == "vendor") box.addView(button("ظبطتها ✓", false) { Store.setFlag(this, "vendor", true); changed(); LinkService.report() })
            }
            body.addView(box)
        }

        for (a in alarms) body.addView(row(a, armed[a.id]))
        body.addView(button("+ منبه جديد") { edit(null) })
        body.addView(button("جرّب الرنة (10 ثواني)", false) { Scheduler.ringNow(this, 10, 60) })
    }

    private fun open(k: Health.Check) {
        for (i in k.fix) if (runCatching { startActivity(i) }.isSuccess) return
    }

    private fun row(a: Alarm, next: Long?): View {
        val days = if (a.days.isNotEmpty()) a.days.joinToString("، ") { dayNames[Alarm.DAYS.indexOf(it)] }
        else if (a.date.isNotEmpty()) "مرة واحدة · ${a.date}" else "مرة واحدة"
        val info = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
            addView(text(a.time, 32f, if (a.enabled) Ui.TEXT else Ui.DIM, true))
            addView(text(listOf(a.label, days).filter { it.isNotEmpty() }.joinToString(" · "), 13f, Ui.DIM))
            if (a.enabled && next == null) addView(text("مش متظبط على الموبايل", 13f, Ui.BAD))
        }
        val on = Switch(this).apply {
            isChecked = a.enabled
            setOnCheckedChangeListener { _, v ->
                var x = a.copy(enabled = v)
                // switching an old one-off back on means its next occurrence
                if (v && x.days.isEmpty()) x = x.copy(date = "").let { it.copy(date = Alarm.dateOf(it.next(System.currentTimeMillis())!!)) }
                Store.edit(this@MainActivity, x)
                changed()
            }
        }
        val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; addView(info); addView(on) }
        return card(line).apply {
            setOnClickListener { edit(a) }
            setOnLongClickListener {
                AlertDialog.Builder(this@MainActivity).setMessage("أمسح منبه ${a.time}؟")
                    .setPositiveButton("امسح") { _, _ -> Store.delete(this@MainActivity, a.id); changed() }
                    .setNegativeButton("لأ", null).show()
                true
            }
        }
    }

    private fun edit(old: Alarm?) {
        val (h, m) = (old?.time ?: "07:00").split(":").map { it.toInt() }
        TimePickerDialog(this, { _, hh, mm ->
            val picked = BooleanArray(7) { old?.days?.contains(Alarm.DAYS[it]) == true }
            val label = EditText(this).apply { hint = "اسم المنبه (اختياري)"; inputType = InputType.TYPE_CLASS_TEXT; setText(old?.label ?: "") }
            AlertDialog.Builder(this).setTitle("يتكرر أيام إيه؟ (سيبها فاضية لمرة واحدة)")
                .setMultiChoiceItems(dayNames, picked) { _, i, v -> picked[i] = v }
                .setView(label)
                .setPositiveButton("احفظ") { _, _ ->
                    var a = (old ?: Alarm(UUID.randomUUID().toString().take(8), "07:00")).copy(
                        time = String.format(Locale.US, "%02d:%02d", hh, mm), date = "", enabled = true,
                        days = Alarm.DAYS.filterIndexed { i, _ -> picked[i] }, label = label.text.toString()
                    )
                    if (a.days.isEmpty()) a = a.copy(date = Alarm.dateOf(a.next(System.currentTimeMillis())!!))
                    Store.edit(this, a)
                    changed()
                }
                .setNegativeButton("إلغاء", null).show()
        }, h, m, DateFormat.is24HourFormat(this)).show()
    }
}
