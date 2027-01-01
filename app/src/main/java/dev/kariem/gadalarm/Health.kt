package dev.kariem.gadalarm

import android.app.AlarmManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import org.json.JSONObject

/** What this particular phone still needs before alarms and the link can be trusted. */
object Health {
    data class Check(val key: String, val title: String, val why: String, val ok: Boolean, val fix: List<Intent>)

    private val strict = listOf("honor", "huawei", "xiaomi", "redmi", "poco", "oppo", "realme", "vivo", "oneplus", "samsung", "infinix", "tecno")
    private val maker get() = Build.MANUFACTURER.lowercase()

    fun deviceName(c: Context): String =
        Settings.Global.getString(c.contentResolver, "device_name") ?: "${Build.MANUFACTURER} ${Build.MODEL}"

    private fun page(action: String, c: Context) = Intent(action, Uri.parse("package:${c.packageName}"))
    private fun screen(pkg: String, cls: String) = Intent().setComponent(ComponentName(pkg, cls))

    private fun launchScreens(c: Context): List<Intent> = when (maker) {
        "honor", "huawei" -> listOf("com.hihonor.systemmanager" to "com.hihonor.systemmanager", "com.huawei.systemmanager" to "com.huawei.systemmanager")
            .flatMap { (pkg, base) -> listOf(
                screen(pkg, "$base.startupmgr.ui.StartupNormalAppListActivity"),
                screen(pkg, "$base.appcontrol.activity.StartupAppControlActivity")) }
        "xiaomi", "redmi", "poco" -> listOf(screen("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"))
        "oppo", "realme" -> listOf(screen("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"))
        "vivo" -> listOf(screen("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"))
        else -> emptyList()
    } + page(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, c)

    fun checks(c: Context): List<Check> {
        val nm = c.getSystemService(NotificationManager::class.java)
        val list = mutableListOf(
            Check("notifications", "الإشعارات", "من غيرها المنبه ما يظهرش", nm.areNotificationsEnabled(),
                listOf(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.packageName))),
            Check("exact", "المنبهات الدقيقة", "عشان يرن في الدقيقة نفسها",
                Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager::class.java).canScheduleExactAlarms(),
                if (Build.VERSION.SDK_INT >= 31) listOf(page(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, c)) else emptyList()),
            Check("fullscreen", "شاشة كاملة وقت الرنة", "عشان يطلع فوق القفل",
                Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent(),
                if (Build.VERSION.SDK_INT >= 34) listOf(page(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, c)) else emptyList()),
            Check("battery", "من غير توفير بطارية", "عشان الاتصال بـ Claude ما يقطعش",
                c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName),
                listOf(page(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, c)))
        )
        if (maker in strict) list += Check(
            "vendor", "التشغيل في الخلفية (${Build.MANUFACTURER})",
            if (maker == "honor" || maker == "huawei") "App launch ← أجندة جاد ← يدوي، وفعّل التلاتة"
            else "اسمح بالتشغيل التلقائي وفي الخلفية",
            Store.flag(c, "vendor"), launchScreens(c)
        )
        return list
    }

    fun json(c: Context): JSONObject = JSONObject().also { o -> checks(c).forEach { o.put(it.key, it.ok) } }
}
