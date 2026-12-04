package com.aibopet.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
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
import java.io.File
import java.nio.charset.StandardCharsets
import java.time.Duration
import java.time.LocalDateTime
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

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

    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false
    private var pendingTtsSpeech: Triple<String, Float, Float>? = null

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

        if (PetOverlayService.isRunning) {
            try {
                val intent = Intent(context, PetOverlayService::class.java).apply {
                    action = PetOverlayService.ACTION_UPDATE_PREFS
                }
                context.startService(intent)
            } catch (_: Exception) {
                // ignore
            }
        }

        val res = JSObject()
        res.put("overlayMode", prefs.getString(PetOverlayService.PREF_OVERLAY_MODE, "live2d") ?: "live2d")
        res.put("overlaySize", prefs.getString(PetOverlayService.PREF_OVERLAY_SIZE, "medium") ?: "medium")
        res.put("overlayAlpha", prefs.getInt(PetOverlayService.PREF_OVERLAY_ALPHA, 100))
        call.resolve(res)
    }

    @PluginMethod
    fun syncConfig(call: PluginCall) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString("petName", call.getString("petName", "Aibo") ?: "Aibo")
            .putString("ownerName", call.getString("ownerName", "你") ?: "你")
            .putString("bondStage", call.getString("bondStage", "shy") ?: "shy")
            .putInt("bondLevel", call.getInt("bondLevel", 1) ?: 1)
            .putString("provider", call.getString("provider", "gemini") ?: "gemini")
            .putString("apiKey", call.getString("apiKey", "") ?: "")
            .putString("model", call.getString("model", "gemini-2.5-flash-lite") ?: "gemini-2.5-flash-lite")
            .putString("baseUrl", call.getString("baseUrl", "https://generativelanguage.googleapis.com") ?: "https://generativelanguage.googleapis.com")
            .putString("weatherHint", call.getString("weatherHint", "") ?: "")
            .putString("sleepHint", call.getString("sleepHint", "") ?: "")
            .apply()

        if (PetOverlayService.isRunning) {
            try {
                val intent = Intent(context, PetOverlayService::class.java).apply {
                    action = PetOverlayService.ACTION_UPDATE_PREFS
                }
                context.startService(intent)
            } catch (_: Exception) {
                // ignore
            }
        }

        call.resolve(JSObject().put("synced", true))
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

    private fun hasAnyLocationPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @PluginMethod
    fun getCurrentLocation(call: PluginCall) {
        if (!hasAnyLocationPermission() && getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPermissionCallback")
            return
        }
        resolveCurrentLocation(call)
    }

    @PermissionCallback
    private fun locationPermissionCallback(call: PluginCall) {
        if (hasAnyLocationPermission()) {
            resolveCurrentLocation(call)
        } else {
            call.reject("尚未允許定位權限")
        }
    }

    @SuppressLint("MissingPermission")
    private fun resolveCurrentLocation(call: PluginCall) {
        try {
            val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
            val providers = listOf(
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.PASSIVE_PROVIDER
            )
            var bestLast: Location? = null
            for (p in providers) {
                try {
                    val loc = lm.getLastKnownLocation(p) ?: continue
                    if (bestLast == null || loc.time > bestLast.time) {
                        bestLast = loc
                    }
                } catch (_: Exception) {
                    // ignore unavailable provider
                }
            }

            val now = System.currentTimeMillis()
            if (bestLast != null && (now - bestLast.time) < 15 * 60 * 1000L && bestLast.accuracy <= 1000f) {
                call.resolve(
                    JSObject()
                        .put("lat", bestLast.latitude)
                        .put("lon", bestLast.longitude)
                        .put("accuracy", bestLast.accuracy.toDouble())
                )
                return
            }

            val activeProvider = when {
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                else -> null
            }

            if (activeProvider == null) {
                if (bestLast != null) {
                    call.resolve(
                        JSObject()
                            .put("lat", bestLast.latitude)
                            .put("lon", bestLast.longitude)
                            .put("accuracy", bestLast.accuracy.toDouble())
                    )
                } else {
                    call.reject("裝置尚未開啟定位服務")
                }
                return
            }

            val settled = AtomicBoolean(false)
            val mainHandler = Handler(Looper.getMainLooper())

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val cancelSignal = CancellationSignal()
                mainHandler.postDelayed({
                    if (settled.compareAndSet(false, true)) {
                        cancelSignal.cancel()
                        if (bestLast != null) {
                            call.resolve(
                                JSObject()
                                    .put("lat", bestLast.latitude)
                                    .put("lon", bestLast.longitude)
                                    .put("accuracy", bestLast.accuracy.toDouble())
                            )
                        } else {
                            call.reject("取得 GPS 定位逾時")
                        }
                    }
                }, 8000L)

                lm.getCurrentLocation(activeProvider, cancelSignal, context.mainExecutor) { loc ->
                    if (settled.compareAndSet(false, true)) {
                        val picked = loc ?: bestLast
                        if (picked != null) {
                            call.resolve(
                                JSObject()
                                    .put("lat", picked.latitude)
                                    .put("lon", picked.longitude)
                                    .put("accuracy", picked.accuracy.toDouble())
                            )
                        } else {
                            call.reject("暫時無法取得定位")
                        }
                    }
                }
            } else {
                val listener = object : LocationListener {
                    override fun onLocationChanged(loc: Location) {
                        if (settled.compareAndSet(false, true)) {
                            call.resolve(
                                JSObject()
                                    .put("lat", loc.latitude)
                                    .put("lon", loc.longitude)
                                    .put("accuracy", loc.accuracy.toDouble())
                            )
                        }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
                }
                mainHandler.postDelayed({
                    if (settled.compareAndSet(false, true)) {
                        try {
                            lm.removeUpdates(listener)
                        } catch (_: Exception) {}
                        if (bestLast != null) {
                            call.resolve(
                                JSObject()
                                    .put("lat", bestLast.latitude)
                                    .put("lon", bestLast.longitude)
                                    .put("accuracy", bestLast.accuracy.toDouble())
                            )
                        } else {
                            call.reject("取得 GPS 定位逾時")
                        }
                    }
                }, 8000L)
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(activeProvider, listener, Looper.getMainLooper())
            }
        } catch (e: Exception) {
            call.reject("定位失敗：${e.message}")
        }
    }

    @PluginMethod
    fun exportImageFile(call: PluginCall) {
        val rawName = (call.getString("filename") ?: "aibo-postcard.jpg").trim()
        val safeName = rawName.replace(Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fff]"), "_")
            .ifBlank { "aibo-postcard.jpg" }
        val base64 = (call.getString("base64") ?: "").substringAfter("base64,").trim()
        val shouldShare = call.getBoolean("share", true) ?: true
        if (base64.isEmpty()) {
            call.reject("圖片內容為空")
            return
        }
        try {
            val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
            var savedLabel = ""
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                    put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/AiboPet")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { out ->
                        out.write(bytes)
                        out.flush()
                    }
                    values.clear()
                    values.put(MediaStore.Images.Media.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                    savedLabel = "相簿 / Pictures / AiboPet / $safeName"
                }
            } else {
                val dir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)
                if (dir != null) {
                    if (!dir.exists()) dir.mkdirs()
                    val outFile = File(dir, safeName)
                    outFile.writeBytes(bytes)
                    savedLabel = outFile.absolutePath
                }
            }

            var didShare = false
            if (shouldShare) {
                val exportDir = File(context.cacheDir, "exports")
                if (!exportDir.exists()) exportDir.mkdirs()
                val shareFile = File(exportDir, safeName)
                shareFile.writeBytes(bytes)
                val shareUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    shareFile
                )
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "image/jpeg"
                    putExtra(Intent.EXTRA_STREAM, shareUri)
                    clipData = ClipData.newRawUri(safeName, shareUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(shareIntent, "儲存或分享明信片").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val hostActivity = activity
                if (hostActivity != null) hostActivity.startActivity(chooser) else context.startActivity(chooser)
                didShare = true
            }

            call.resolve(
                JSObject()
                    .put("savedPath", savedLabel.ifBlank { safeName })
                    .put("shared", didShare)
            )
        } catch (e: Exception) {
            call.reject("儲存明信片失敗：${e.message}")
        }
    }

    @PluginMethod
    fun exportTextFile(call: PluginCall) {
        val rawName = (call.getString("filename") ?: "aibo-pet-backup.json").trim()
        val safeName = rawName.replace(Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fff]"), "_")
            .ifBlank { "aibo-pet-backup.json" }
        val content = call.getString("content") ?: ""
        val mimeType = (call.getString("mimeType") ?: "application/json")
            .substringBefore(';')
            .trim()
            .ifBlank { "application/json" }
        val shouldShare = call.getBoolean("share", true) ?: true

        try {
            val bytes = content.toByteArray(StandardCharsets.UTF_8)
            var savedLabel = ""

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS + "/AiboPet"
                    )
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { out ->
                        out.write(bytes)
                        out.flush()
                    }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                    savedLabel = "下載 / AiboPet / $safeName"
                }
            } else {
                val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                if (dir != null) {
                    if (!dir.exists()) dir.mkdirs()
                    val outFile = File(dir, safeName)
                    outFile.writeBytes(bytes)
                    savedLabel = outFile.absolutePath
                }
            }

            var didShare = false
            if (shouldShare) {
                val exportDir = File(context.cacheDir, "exports")
                if (!exportDir.exists()) exportDir.mkdirs()
                val shareFile = File(exportDir, safeName)
                shareFile.writeBytes(bytes)
                val shareUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    shareFile
                )
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = mimeType
                    putExtra(Intent.EXTRA_STREAM, shareUri)
                    putExtra(Intent.EXTRA_SUBJECT, safeName)
                    clipData = ClipData.newRawUri(safeName, shareUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(shareIntent, "儲存或分享 $safeName").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val hostActivity = activity
                if (hostActivity != null) {
                    hostActivity.startActivity(chooser)
                } else {
                    context.startActivity(chooser)
                }
                didShare = true
            }

            call.resolve(
                JSObject()
                    .put("savedPath", savedLabel.ifBlank { safeName })
                    .put("shared", didShare)
            )
        } catch (e: Exception) {
            call.reject("匯出備份失敗：${e.message}")
        }
    }

    private fun ensureTts() {
        if (tts != null) return
        try {
            val engine = TextToSpeech(context.applicationContext) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    val instance = tts ?: return@TextToSpeech
                    val candidates = listOf(
                        Locale.TAIWAN,
                        Locale.TRADITIONAL_CHINESE,
                        Locale.CHINESE
                    )
                    for (loc in candidates) {
                        val res = instance.setLanguage(loc)
                        if (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED) {
                            break
                        }
                    }
                    instance.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {
                            notifyListeners("ttsState", JSObject().put("speaking", true))
                        }

                        override fun onDone(utteranceId: String?) {
                            notifyListeners("ttsState", JSObject().put("speaking", false))
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            notifyListeners("ttsState", JSObject().put("speaking", false))
                        }

                        override fun onError(utteranceId: String?, errorCode: Int) {
                            notifyListeners("ttsState", JSObject().put("speaking", false))
                        }
                    })
                    ttsReady = true
                    val queued = pendingTtsSpeech
                    pendingTtsSpeech = null
                    if (queued != null) {
                        performSpeak(instance, queued.first, queued.second, queued.third)
                    }
                } else {
                    ttsReady = false
                    pendingTtsSpeech = null
                    notifyListeners("ttsState", JSObject().put("speaking", false))
                }
            }
            tts = engine
        } catch (_: Exception) {
            ttsReady = false
            pendingTtsSpeech = null
        }
    }

    private fun performSpeak(engine: TextToSpeech, text: String, rate: Float, pitch: Float) {
        try {
            engine.setSpeechRate(rate.coerceIn(0.75f, 1.5f))
            engine.setPitch(pitch.coerceIn(0.75f, 1.5f))
            val utteranceId = "aibo_pet_tts_${System.currentTimeMillis()}"
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        } catch (_: Exception) {
            notifyListeners("ttsState", JSObject().put("speaking", false))
        }
    }

    @PluginMethod
    fun speakTts(call: PluginCall) {
        val text = (call.getString("text") ?: "").trim()
        if (text.isEmpty()) {
            call.resolve(JSObject().put("ok", false))
            return
        }
        val rate = call.getFloat("rate", 1.04f) ?: 1.04f
        val pitch = call.getFloat("pitch", 1.10f) ?: 1.10f

        if (!ttsReady) {
            pendingTtsSpeech = Triple(text, rate, pitch)
        }
        ensureTts()
        val instance = tts
        if (instance == null) {
            pendingTtsSpeech = null
            call.resolve(JSObject().put("ok", false))
            return
        }
        if (ttsReady) {
            pendingTtsSpeech = null
            performSpeak(instance, text, rate, pitch)
        }
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun stopTts(call: PluginCall) {
        pendingTtsSpeech = null
        try {
            tts?.stop()
        } catch (_: Exception) {
            // ignore
        }
        notifyListeners("ttsState", JSObject().put("speaking", false))
        call.resolve(JSObject().put("stopped", true))
    }

    override fun handleOnDestroy() {
        pendingTtsSpeech = null
        ttsReady = false
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Exception) {
            // ignore
        }
        tts = null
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
