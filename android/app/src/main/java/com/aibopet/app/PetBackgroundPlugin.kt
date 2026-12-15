package com.aibopet.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.time.Duration
import java.time.LocalDateTime
import java.util.concurrent.TimeUnit

@CapacitorPlugin(
    name = "PetBackground",
    permissions = [
        Permission(
            strings = [
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ],
            alias = "location"
        )
    ]
)
class PetBackgroundPlugin : Plugin() {

    private val workMorning = "aibo_pet_bg_ai_morning"
    private val workNight = "aibo_pet_bg_ai_night"

    private var ttsHelper: PetTtsHelper? = null

    private fun getOrCreateTts(): PetTtsHelper {
        val existing = ttsHelper
        if (existing != null) return existing
        val created = PetTtsHelper(context) { speaking ->
            notifyListeners("ttsState", JSObject().put("speaking", speaking))
        }
        ttsHelper = created
        return created
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val res = JSObject()
        res.put("canDrawOverlay", Settings.canDrawOverlays(context))
        res.put("overlayRunning", PetOverlayService.isRunning)
        res.put("bgAiEnabled", prefs.getBoolean("bgAiEnabled", false))
        res.put("lastAiPushText", prefs.getString("lastAiPushText", "") ?: "")
        res.put("overlayMode", prefs.getString(PetOverlayService.PREF_OVERLAY_MODE, "live2d") ?: "live2d")
        res.put("overlaySize", prefs.getString(PetOverlayService.PREF_OVERLAY_SIZE, "medium") ?: "medium")
        res.put("overlayAlpha", prefs.getInt(PetOverlayService.PREF_OVERLAY_ALPHA, 100))
        call.resolve(res)
    }

    @PluginMethod
    fun updateOverlayPrefs(call: PluginCall) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val editor = prefs.edit()
        call.getString("overlayMode")?.let { mode ->
            if (mode == "live2d" || mode == "orb") {
                editor.putString(PetOverlayService.PREF_OVERLAY_MODE, mode)
            }
        }
        call.getString("overlaySize")?.let { size ->
            if (size == "small" || size == "medium" || size == "large") {
                editor.putString(PetOverlayService.PREF_OVERLAY_SIZE, size)
            }
        }
        call.getInt("overlayAlpha")?.let { alpha ->
            editor.putInt(PetOverlayService.PREF_OVERLAY_ALPHA, alpha.coerceIn(55, 100))
        }
        editor.apply()

        notifyOverlayPrefsChanged(reposition = true)

        val res = JSObject()
        res.put("overlayMode", prefs.getString(PetOverlayService.PREF_OVERLAY_MODE, "live2d") ?: "live2d")
        res.put("overlaySize", prefs.getString(PetOverlayService.PREF_OVERLAY_SIZE, "medium") ?: "medium")
        res.put("overlayAlpha", prefs.getInt(PetOverlayService.PREF_OVERLAY_ALPHA, 100))
        call.resolve(res)
    }

    @PluginMethod
    fun syncConfig(call: PluginCall) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val normalizedStage = PetStageRules.normalizeStage(call.getString("bondStage", "shy"))
        prefs.edit()
            .putString("petName", call.getString("petName", "Aibo") ?: "Aibo")
            .putString("ownerName", call.getString("ownerName", "你") ?: "你")
            .putString("bondStage", normalizedStage.wireId)
            .putInt("bondLevel", call.getInt("bondLevel", normalizedStage.level) ?: normalizedStage.level)
            .putString("provider", call.getString("provider", "gemini") ?: "gemini")
            .putString(
                "model",
                (call.getString("model", "gemini-3.5-flash-lite") ?: "gemini-3.5-flash-lite")
                    .let { if (it == "gemini-2.5-flash-lite") "gemini-3.5-flash-lite" else it }
            )
            .putString("baseUrl", call.getString("baseUrl", "https://generativelanguage.googleapis.com") ?: "https://generativelanguage.googleapis.com")
            .putString("weatherHint", call.getString("weatherHint", "") ?: "")
            .putString("sleepHint", call.getString("sleepHint", "") ?: "")
            .putString("resonanceTopic", call.getString("resonanceTopic", "") ?: "")
            .apply()

        PetSecretStore.saveApiKey(context, call.getString("apiKey", "") ?: "")
        notifyOverlayPrefsChanged(reposition = false)
        call.resolve(JSObject().put("synced", true))
    }

    private fun notifyOverlayPrefsChanged(reposition: Boolean) {
        if (!PetOverlayService.isRunning) return
        try {
            val intent = Intent(context, PetOverlayService::class.java).apply {
                action = PetOverlayService.ACTION_UPDATE_PREFS
                putExtra(PetOverlayService.EXTRA_REPOSITION, reposition)
            }
            context.startService(intent)
        } catch (_: Exception) {
            // ignore
        }
    }

    @PluginMethod
    fun consumePendingOverlayActions(call: PluginCall) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val snackCount = prefs.getInt(PetOverlayService.PREF_PENDING_SNACKS, 0)
        val petCount = prefs.getInt(PetOverlayService.PREF_PENDING_PETS, 0)
        if (snackCount > 0 || petCount > 0) {
            prefs.edit()
                .putInt(PetOverlayService.PREF_PENDING_SNACKS, 0)
                .putInt(PetOverlayService.PREF_PENDING_PETS, 0)
                .apply()
        }
        call.resolve(
            JSObject()
                .put("snackCount", snackCount)
                .put("petCount", petCount)
        )
    }

    @PluginMethod
    fun requestOverlayPermission(call: PluginCall) {
        if (Settings.canDrawOverlays(context)) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("granted", false).put("openedSettings", true))
        } catch (e: Exception) {
            call.reject("無法開啟懸浮視窗設定：${e.message}")
        }
    }

    @PluginMethod
    fun startOverlay(call: PluginCall) {
        if (!Settings.canDrawOverlays(context)) {
            call.reject("尚未開啟「顯示在其他應用程式上層」權限，請先授權。")
            return
        }
        try {
            val intent = Intent(context, PetOverlayService::class.java).apply {
                action = PetOverlayService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            call.resolve(JSObject().put("running", true))
        } catch (e: Exception) {
            call.reject("啟動桌面小寵物失敗：${e.message}")
        }
    }

    @PluginMethod
    fun stopOverlay(call: PluginCall) {
        try {
            val intent = Intent(context, PetOverlayService::class.java).apply {
                action = PetOverlayService.ACTION_STOP
            }
            context.startService(intent)
            call.resolve(JSObject().put("running", false))
        } catch (e: Exception) {
            call.reject("關閉桌面小寵物失敗：${e.message}")
        }
    }

    @PluginMethod
    fun scheduleBackgroundAi(call: PluginCall) {
        val enabled = call.getBoolean("enabled", true) ?: true
        val morningHour = call.getInt("morningHour", 8)?.coerceIn(5, 11) ?: 8
        val nightHour = call.getInt("nightHour", 22)?.coerceIn(20, 23) ?: 22

        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean("bgAiEnabled", enabled).apply()

        val wm = WorkManager.getInstance(context)
        if (!enabled) {
            wm.cancelUniqueWork(workMorning)
            wm.cancelUniqueWork(workNight)
            call.resolve(JSObject().put("enabled", false))
            return
        }

        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val morningReq = PeriodicWorkRequestBuilder<PetBackgroundWorker>(24, TimeUnit.HOURS)
            .setInitialDelay(millisUntilHour(morningHour, 30), TimeUnit.MILLISECONDS)
            .setConstraints(constraints)
            .setInputData(Data.Builder().putString("slot", "morning").build())
            .build()

        val nightReq = PeriodicWorkRequestBuilder<PetBackgroundWorker>(24, TimeUnit.HOURS)
            .setInitialDelay(millisUntilHour(nightHour, 30), TimeUnit.MILLISECONDS)
            .setConstraints(constraints)
            .setInputData(Data.Builder().putString("slot", "night").build())
            .build()

        wm.enqueueUniquePeriodicWork(workMorning, ExistingPeriodicWorkPolicy.UPDATE, morningReq)
        wm.enqueueUniquePeriodicWork(workNight, ExistingPeriodicWorkPolicy.UPDATE, nightReq)

        call.resolve(JSObject().put("enabled", true))
    }

    @PluginMethod
    fun triggerTestBackgroundAi(call: PluginCall) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val req = OneTimeWorkRequestBuilder<PetBackgroundWorker>()
            .setInitialDelay(3, TimeUnit.SECONDS)
            .setConstraints(constraints)
            .setInputData(
                Data.Builder()
                    .putString("slot", "day")
                    .putBoolean("isTest", true)
                    .build()
            )
            .build()
        WorkManager.getInstance(context).enqueue(req)
        call.resolve(JSObject().put("queued", true))
    }

    @PluginMethod
    fun scheduleDailyNotifications(call: PluginCall) {
        val items = call.getArray("items")
        if (items == null) {
            call.reject("缺少通知排程資料")
            return
        }
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        PetDailyNotificationReceiver.cancelAll(context)
        val rawJson = items.toString()
        prefs.edit()
            .putBoolean(PetDailyNotificationReceiver.PREF_DAILY_ENABLED, true)
            .putString(PetDailyNotificationReceiver.PREF_DAILY_ITEMS_JSON, rawJson)
            .apply()
        PetDailyNotificationReceiver.scheduleAllFromJson(context, rawJson)
        call.resolve(JSObject().put("scheduled", true))
    }

    @PluginMethod
    fun cancelDailyNotifications(call: PluginCall) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putBoolean(PetDailyNotificationReceiver.PREF_DAILY_ENABLED, false)
            .apply()
        PetDailyNotificationReceiver.cancelAll(context)
        call.resolve(JSObject().put("cancelled", true))
    }

    @PluginMethod
    fun scheduleTestNotification(call: PluginCall) {
        val title = call.getString("title") ?: "Aibo"
        val body = call.getString("body") ?: "測試通知"
        val delayMs = (call.getInt("delayMs", 5000) ?: 5000).toLong()
        PetDailyNotificationReceiver.scheduleTest(context, 8199, title, body, delayMs)
        call.resolve(JSObject().put("scheduled", true))
    }

    @PluginMethod
    fun scheduleOneShotNotification(call: PluginCall) {
        val id = call.getInt("id", 8201) ?: 8201
        val title = call.getString("title") ?: "Aibo"
        val body = call.getString("body") ?: ""
        val delayMs = (call.getInt("delayMs", 60000) ?: 60000).toLong()
        if (body.isBlank()) {
            call.resolve(JSObject().put("scheduled", false))
            return
        }
        PetDailyNotificationReceiver.cancelById(context, id)
        PetDailyNotificationReceiver.scheduleTest(context, id, title, body, delayMs)
        call.resolve(JSObject().put("scheduled", true))
    }

    @PluginMethod
    fun cancelOneShotNotification(call: PluginCall) {
        val id = call.getInt("id", 8201) ?: 8201
        PetDailyNotificationReceiver.cancelById(context, id)
        call.resolve(JSObject().put("cancelled", true))
    }

    @PluginMethod
    fun getCurrentLocation(call: PluginCall) {
        if (!PetLocationHelper.hasAnyLocationPermission(context) &&
            getPermissionState("location") != PermissionState.GRANTED
        ) {
            requestPermissionForAlias("location", call, "locationPermissionCallback")
            return
        }
        PetLocationHelper.resolveCurrentLocation(context, call)
    }

    @PermissionCallback
    private fun locationPermissionCallback(call: PluginCall) {
        if (PetLocationHelper.hasAnyLocationPermission(context)) {
            PetLocationHelper.resolveCurrentLocation(context, call)
        } else {
            call.reject("尚未允許定位權限")
        }
    }

    @PluginMethod
    fun exportImageFile(call: PluginCall) {
        try {
            val res = PetExportHelper.exportImageFile(
                context = context,
                activity = activity,
                rawName = call.getString("filename"),
                rawBase64 = call.getString("base64") ?: "",
                shouldShare = call.getBoolean("share", true) ?: true
            )
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("儲存明信片失敗：${e.message}")
        }
    }

    @PluginMethod
    fun exportTextFile(call: PluginCall) {
        try {
            val res = PetExportHelper.exportTextFile(
                context = context,
                activity = activity,
                rawName = call.getString("filename"),
                content = call.getString("content") ?: "",
                rawMimeType = call.getString("mimeType"),
                shouldShare = call.getBoolean("share", true) ?: true
            )
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("匯出備份失敗：${e.message}")
        }
    }

    @PluginMethod
    fun speakTts(call: PluginCall) {
        val text = call.getString("text") ?: ""
        val rate = call.getFloat("rate", 1.04f) ?: 1.04f
        val pitch = call.getFloat("pitch", 1.10f) ?: 1.10f
        val ok = getOrCreateTts().speak(text, rate, pitch)
        call.resolve(JSObject().put("ok", ok))
    }

    @PluginMethod
    fun stopTts(call: PluginCall) {
        ttsHelper?.stop()
        call.resolve(JSObject().put("stopped", true))
    }

    @PluginMethod
    fun openNavigation(call: PluginCall) {
        val destination = (call.getString("destination") ?: "").trim()
        val lat = call.getDouble("lat")
        val lon = call.getDouble("lon")
        val modeRaw = (call.getString("mode") ?: "driving").lowercase()
        val startCopilotOverlay = call.getBoolean("startCopilotOverlay", false) ?: false

        if (destination.isEmpty() && (lat == null || lon == null)) {
            call.reject("缺少導航目的地")
            return
        }

        val mapsMode = when (modeRaw) {
            "walking", "w" -> "w"
            "two_wheeler", "motorcycle", "l" -> "l"
            else -> "d"
        }

        val queryTarget = if (lat != null && lon != null) {
            "$lat,$lon"
        } else {
            Uri.encode(destination)
        }

        var copilotStarted = false
        if (startCopilotOverlay && Settings.canDrawOverlays(context) && !PetOverlayService.isRunning) {
            try {
                val overlayIntent = Intent(context, PetOverlayService::class.java).apply {
                    action = PetOverlayService.ACTION_START
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(overlayIntent)
                } else {
                    context.startService(overlayIntent)
                }
                copilotStarted = true
            } catch (_: Exception) {
                // Non-fatal: still launch navigation even if overlay couldn't start
            }
        }

        // 1. Try Google Maps turn-by-turn navigation intent directly
        try {
            val navUri = Uri.parse("google.navigation:q=$queryTarget&mode=$mapsMode")
            val mapsIntent = Intent(Intent.ACTION_VIEW, navUri).apply {
                setPackage("com.google.android.apps.maps")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (mapsIntent.resolveActivity(context.packageManager) != null) {
                context.startActivity(mapsIntent)
                call.resolve(
                    JSObject()
                        .put("launched", true)
                        .put("via", "native_maps")
                        .put("copilotStarted", copilotStarted)
                )
                return
            }
        } catch (_: Exception) {
            // Fall through to generic geo intent
        }

        // 2. Fallback to standard geo: URI for any installed map app
        try {
            val geoUri = if (lat != null && lon != null) {
                val label = if (destination.isNotEmpty()) "(${Uri.encode(destination)})" else ""
                Uri.parse("geo:$lat,$lon?q=$lat,$lon$label")
            } else {
                Uri.parse("geo:0,0?q=${Uri.encode(destination)}")
            }
            val geoIntent = Intent(Intent.ACTION_VIEW, geoUri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(geoIntent)
            call.resolve(
                JSObject()
                    .put("launched", true)
                    .put("via", "native_geo")
                    .put("copilotStarted", copilotStarted)
            )
            return
        } catch (_: Exception) {
            // Fall through to browser Google Maps directions URL
        }

        // 3. Final fallback: browser Google Maps directions
        try {
            val webMode = when (mapsMode) {
                "w" -> "walking"
                "l" -> "two-wheeler"
                else -> "driving"
            }
            val webUrl =
                "https://www.google.com/maps/dir/?api=1&destination=$queryTarget&travelmode=$webMode"
            val webIntent = Intent(Intent.ACTION_VIEW, Uri.parse(webUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(webIntent)
            call.resolve(
                JSObject()
                    .put("launched", true)
                    .put("via", "web")
                    .put("copilotStarted", copilotStarted)
            )
        } catch (e: Exception) {
            call.reject("無法開啟地圖導航：${e.message}")
        }
    }

    @PluginMethod
    fun fetchPublicText(call: PluginCall) {
        val rawUrl = (call.getString("url") ?: "").trim()
        val allowed = rawUrl.startsWith("https://news.google.com/rss/")
        if (!allowed) {
            call.reject("不支援的公開資料來源")
            return
        }
        Thread {
            try {
                val conn = java.net.URL(rawUrl).openConnection() as java.net.HttpURLConnection
                conn.requestMethod = "GET"
                conn.connectTimeout = 6000
                conn.readTimeout = 7000
                conn.setRequestProperty("User-Agent", "AiboPet/0.4")
                val code = conn.responseCode
                val body = if (code in 200..299) {
                    conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                } else {
                    ""
                }
                conn.disconnect()
                call.resolve(
                    JSObject()
                        .put("ok", code in 200..299)
                        .put("status", code)
                        .put("text", body.take(24_000))
                )
            } catch (e: Exception) {
                call.resolve(
                    JSObject()
                        .put("ok", false)
                        .put("status", 0)
                        .put("text", "")
                )
            }
        }.start()
    }

    @PluginMethod
    fun startSleepSensor(call: PluginCall) {
        try {
            val intent = Intent(context, PetSleepSensorService::class.java).apply {
                action = PetSleepSensorService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            call.resolve(JSObject().put("running", true))
        } catch (e: Exception) {
            call.resolve(JSObject().put("running", false).put("error", e.message ?: ""))
        }
    }

    @PluginMethod
    fun stopSleepSensor(call: PluginCall) {
        try {
            val intent = Intent(context, PetSleepSensorService::class.java).apply {
                action = PetSleepSensorService.ACTION_STOP
            }
            context.startService(intent)
        } catch (_: Exception) {
            // ignore
        }
        val stored = PetSleepSensorService.readStoredEpochs(context)
        val arr = com.getcapacitor.JSArray()
        for (v in stored) arr.put(v)
        call.resolve(
            JSObject()
                .put("running", false)
                .put("epochs", arr)
                .put("startedAt", PetSleepSensorService.readStartedAt(context))
                .put("sensorName", PetSleepSensorService.readSensorName(context))
        )
    }

    @PluginMethod
    fun getSleepSensorStatus(call: PluginCall) {
        val stored = PetSleepSensorService.readStoredEpochs(context)
        val arr = com.getcapacitor.JSArray()
        for (v in stored) arr.put(v)
        call.resolve(
            JSObject()
                .put("running", PetSleepSensorService.isRunning)
                .put("epochCount", maxOf(PetSleepSensorService.currentEpochCount, stored.size))
                .put("latestLevel", PetSleepSensorService.latestMovementLevel)
                .put("epochs", arr)
                .put("sensorName", PetSleepSensorService.readSensorName(context))
        )
    }

    override fun handleOnDestroy() {
        ttsHelper?.shutdown()
        ttsHelper = null
        super.handleOnDestroy()
    }

    private fun millisUntilHour(targetHour: Int, targetMinute: Int): Long {
        val now = LocalDateTime.now()
        var target = now.withHour(targetHour).withMinute(targetMinute).withSecond(0)
        if (!target.isAfter(now)) {
            target = target.plusDays(1)
        }
        return Duration.between(now, target).toMillis().coerceAtLeast(60_000L)
    }
}
