package com.aibopet.app

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

class PetDailyNotificationReceiver : BroadcastReceiver() {

    companion object {
        const val CHANNEL_ID = "aibo_pet_daily_channel"
        const val ACTION_FIRE_DAILY = "com.aibopet.app.ACTION_FIRE_DAILY_NOTIF"
        const val PREF_DAILY_ENABLED = "dailyNotifEnabled"
        const val PREF_DAILY_ITEMS_JSON = "dailyNotifItemsJson"

        const val EXTRA_ID = "notif_id"
        const val EXTRA_TITLE = "notif_title"
        const val EXTRA_BODY = "notif_body"
        const val EXTRA_HOUR = "notif_hour"
        const val EXTRA_MINUTE = "notif_minute"
        const val EXTRA_EXPECTED_AT_MS = "expected_at_ms"
        const val EXTRA_IS_TEST = "is_test"

        // If Android Doze / OEM battery saver delays a scheduled daily reminder by more than 75 minutes,
        // silently skip posting the stale message (e.g. never fire "中午吃飯了嗎" at 5 PM) and re-align tomorrow.
        const val MAX_STALE_DELAY_MS = 75L * 60L * 1000L

        private val DEFAULT_DAILY_IDS = intArrayOf(8101, 8102, 8103)

        fun isStaleDelivery(expectedAtMs: Long, nowMs: Long, isTest: Boolean = false): Boolean {
            if (isTest || expectedAtMs <= 0L) return false
            return (nowMs - expectedAtMs) > MAX_STALE_DELAY_MS
        }

        fun computeNextTriggerMillis(
            hour: Int,
            minute: Int,
            forceTomorrow: Boolean = false,
            nowMillis: Long = System.currentTimeMillis(),
        ): Long {
            val now = Calendar.getInstance().apply { timeInMillis = nowMillis }
            val target = Calendar.getInstance().apply {
                timeInMillis = nowMillis
                set(Calendar.HOUR_OF_DAY, hour.coerceIn(0, 23))
                set(Calendar.MINUTE, minute.coerceIn(0, 59))
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            if (forceTomorrow || target.timeInMillis <= now.timeInMillis + 15_000L) {
                target.add(Calendar.DAY_OF_YEAR, 1)
            }
            return target.timeInMillis
        }

        fun scheduleAllFromJson(context: Context, itemsJson: String) {
            val arr = try {
                JSONArray(itemsJson)
            } catch (_: Exception) {
                return
            }
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                scheduleSingleSlot(context, obj, forceTomorrow = false)
            }
        }

        fun scheduleSingleSlot(context: Context, obj: JSONObject, forceTomorrow: Boolean) {
            val id = obj.optInt("id", 0)
            if (id == 0) return
            val hour = obj.optInt("hour", 12).coerceIn(0, 23)
            val minute = obj.optInt("minute", 0).coerceIn(0, 59)
            val title = obj.optString("title", "Aibo")
            val body = obj.optString("body", "")
            if (body.isBlank()) return

            val triggerAtMs = computeNextTriggerMillis(hour, minute, forceTomorrow = forceTomorrow)
            scheduleAlarm(
                context = context,
                id = id,
                title = title,
                body = body,
                hour = hour,
                minute = minute,
                triggerAtMs = triggerAtMs,
                isTest = false
            )
        }

        fun scheduleTest(context: Context, id: Int, title: String, body: String, delayMs: Long = 5000L) {
            val triggerAtMs = System.currentTimeMillis() + delayMs.coerceAtLeast(1000L)
            scheduleAlarm(
                context = context,
                id = id,
                title = title,
                body = body,
                hour = -1,
                minute = -1,
                triggerAtMs = triggerAtMs,
                isTest = true
            )
        }

        private fun scheduleAlarm(
            context: Context,
            id: Int,
            title: String,
            body: String,
            hour: Int,
            minute: Int,
            triggerAtMs: Long,
            isTest: Boolean
        ) {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(context, PetDailyNotificationReceiver::class.java).apply {
                action = ACTION_FIRE_DAILY
                putExtra(EXTRA_ID, id)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_BODY, body)
                putExtra(EXTRA_HOUR, hour)
                putExtra(EXTRA_MINUTE, minute)
                putExtra(EXTRA_EXPECTED_AT_MS, triggerAtMs)
                putExtra(EXTRA_IS_TEST, isTest)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pi = PendingIntent.getBroadcast(context, id, intent, flags)

            val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
            try {
                if (canExact) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
                } else {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
                }
            } catch (_: SecurityException) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            }
        }

        fun cancelAll(context: Context) {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
            val ids = mutableSetOf<Int>()
            for (id in DEFAULT_DAILY_IDS) ids.add(id)
            val raw = prefs.getString(PREF_DAILY_ITEMS_JSON, null)
            if (!raw.isNullOrBlank()) {
                try {
                    val arr = JSONArray(raw)
                    for (i in 0 until arr.length()) {
                        val id = arr.optJSONObject(i)?.optInt("id", 0) ?: 0
                        if (id != 0) ids.add(id)
                    }
                } catch (_: Exception) {
                    // ignore
                }
            }
            for (id in ids) {
                cancelById(context, id)
            }
        }

        fun cancelById(context: Context, id: Int) {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val flags = PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            val intent = Intent(context, PetDailyNotificationReceiver::class.java).apply {
                action = ACTION_FIRE_DAILY
            }
            val pi = PendingIntent.getBroadcast(context, id, intent, flags)
            if (pi != null) {
                alarmManager.cancel(pi)
                pi.cancel()
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)

        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            if (prefs.getBoolean(PREF_DAILY_ENABLED, false)) {
                val json = prefs.getString(PREF_DAILY_ITEMS_JSON, null)
                if (!json.isNullOrBlank()) {
                    scheduleAllFromJson(context, json)
                }
            }
            return
        }

        if (action != ACTION_FIRE_DAILY) return

        val id = intent.getIntExtra(EXTRA_ID, 0)
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "Aibo"
        val body = intent.getStringExtra(EXTRA_BODY) ?: ""
        val hour = intent.getIntExtra(EXTRA_HOUR, -1)
        val minute = intent.getIntExtra(EXTRA_MINUTE, -1)
        val expectedAtMs = intent.getLongExtra(EXTRA_EXPECTED_AT_MS, 0L)
        val isTest = intent.getBooleanExtra(EXTRA_IS_TEST, false)

        if (id == 0 || body.isBlank()) return

        // Always re-schedule tomorrow's occurrence first if daily notifications remain enabled
        if (!isTest && hour in 0..23 && minute in 0..59 && prefs.getBoolean(PREF_DAILY_ENABLED, false)) {
            val nextObj = JSONObject().apply {
                put("id", id)
                put("hour", hour)
                put("minute", minute)
                put("title", title)
                put("body", body)
            }
            scheduleSingleSlot(context, nextObj, forceTomorrow = true)
        }

        // Staleness guard: drop severely delayed alarms so lunch/night messages never arrive hours off-schedule
        val nowMs = System.currentTimeMillis()
        if (isStaleDelivery(expectedAtMs = expectedAtMs, nowMs = nowMs, isTest = isTest)) {
            return
        }

        if (!isTest && !prefs.getBoolean(PREF_DAILY_ENABLED, false)) {
            return
        }

        postDailyNotification(context, id, title, body)
    }

    private fun postDailyNotification(context: Context, id: Int, title: String, body: String) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Aibo 每日溫柔提醒",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Aibo 在午休、晚間與睡前的定時問候"
            }
            nm.createNotificationChannel(ch)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            context,
            id,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        NotificationManagerCompat.from(context).notify(id, notif)
    }
}
