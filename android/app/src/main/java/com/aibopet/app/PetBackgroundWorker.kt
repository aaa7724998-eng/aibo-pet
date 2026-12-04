package com.aibopet.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Duration
import java.time.Instant
import java.time.LocalTime

class PetBackgroundWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    companion object {
        const val PREFS_NAME = "aibo_pet_bg_prefs"
        const val CHANNEL_ID = "aibo_pet_ai_push_channel"
    }

    override suspend fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val petName = prefs.getString("petName", "Aibo") ?: "Aibo"
        val ownerName = prefs.getString("ownerName", "你") ?: "你"
        val bondStage = prefs.getString("bondStage", "shy") ?: "shy"
        val provider = prefs.getString("provider", "gemini") ?: "gemini"
        val apiKey = prefs.getString("apiKey", "")?.trim() ?: ""
        val model = prefs.getString("model", "gemini-2.5-flash-lite") ?: "gemini-2.5-flash-lite"
        val baseUrl = prefs.getString("baseUrl", "https://generativelanguage.googleapis.com")
            ?: "https://generativelanguage.googleapis.com"
        val weatherHint = prefs.getString("weatherHint", "") ?: ""
        val cachedSleepHint = prefs.getString("sleepHint", "") ?: ""
        val slot = inputData.getString("slot") ?: detectSlot()
        val isTest = inputData.getBoolean("isTest", false)

        // Time-window guard: if Android Doze / OEM battery saver deferred WorkManager for hours,
        // silently skip posting so a morning check-in never pops up in late afternoon.
        if (!isTest) {
            val hour = LocalTime.now().hour
            val allowed = when (slot) {
                "morning" -> hour in 7..10
                "night" -> hour in 21..23
                else -> hour in 8..22
            }
            if (!allowed) {
                return Result.success()
            }
        }

        val liveSleepHint = readLatestSleepSafe() ?: cachedSleepHint

        val aiText = if (apiKey.isNotEmpty()) {
            callAiForPush(
                provider = provider,
                apiKey = apiKey,
                model = model,
                baseUrl = baseUrl,
                petName = petName,
                ownerName = ownerName,
                bondStage = bondStage,
                sleepHint = liveSleepHint,
                weatherHint = weatherHint,
                slot = slot,
            )
        } else {
            null
        }

        val finalMessage = aiText?.takeIf { it.isNotBlank() } ?: buildFallbackMessage(
            ownerName = ownerName,
            bondStage = bondStage,
            sleepHint = liveSleepHint,
            slot = slot,
        )

        prefs.edit()
            .putString("lastAiPushText", finalMessage)
            .putLong("lastAiPushAt", System.currentTimeMillis())
            .apply()

        val title = when (slot) {
            "morning" -> "☀️ $petName 醒了"
            "night" -> "🌙 $petName 靠過來了"
            else -> "🐾 $petName 輕輕戳了你"
        }

        postNotification(title, finalMessage)

        if (PetOverlayService.isRunning) {
            val bubbleIntent = Intent(applicationContext, PetOverlayService::class.java).apply {
                action = PetOverlayService.ACTION_SHOW_BUBBLE
                putExtra(PetOverlayService.EXTRA_BUBBLE_TEXT, finalMessage)
            }
            try {
                applicationContext.startService(bubbleIntent)
            } catch (_: Exception) {
                // ignore if background start restricted
            }
        }

        return Result.success()
    }

    private fun detectSlot(): String {
        val h = LocalTime.now().hour
        return when {
            h in 5..11 -> "morning"
            h >= 21 || h < 4 -> "night"
            else -> "day"
        }
    }

    private suspend fun readLatestSleepSafe(): String? {
        return try {
            if (HealthConnectClient.getSdkStatus(applicationContext) != HealthConnectClient.SDK_AVAILABLE) {
                return null
            }
            val client = HealthConnectClient.getOrCreate(applicationContext)
            val now = Instant.now()
            val start = now.minus(Duration.ofHours(36))
            val res = client.readRecords(
                ReadRecordsRequest(
                    recordType = SleepSessionRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(start, now),
                )
            )
            val latest = res.records.maxByOrNull { it.endTime } ?: return null
            val mins = Duration.between(latest.startTime, latest.endTime).toMinutes().coerceAtLeast(1)
            val h = mins / 60
            val m = mins % 60
            "對方昨晚睡了 ${h}小時${m}分"
        } catch (_: Exception) {
            null
        }
    }

    private fun stageToneDesc(bondStage: String): String {
        return when (bondStage) {
            "warming", "curious" -> "有點好奇、慢慢放鬆、偶爾試探"
            "cozy" -> "熟起來、自然撒嬌、會輕輕惦記對方"
            "close" -> "很親近黏人、帶一點小傲嬌嘴硬心軟"
            else -> "剛來到新環境、害羞怕生、講話簡短輕聲"
        }
    }

    private fun callAiForPush(
        provider: String,
        apiKey: String,
        model: String,
        baseUrl: String,
        petName: String,
        ownerName: String,
        bondStage: String,
        sleepHint: String,
        weatherHint: String,
        slot: String,
    ): String? {
        val timeDesc = when (slot) {
            "morning" -> "剛醒的早安訊息"
            "night" -> "睡前輕聲關心"
            else -> "白天忽然想找對方說的一小句話"
        }
        val extra = buildString {
            if (sleepHint.isNotBlank()) append("（$sleepHint）")
            if (weatherHint.isNotBlank()) append("（天氣：$weatherHint）")
        }
        val prompt =
            "你是養在對方手機裡的小寵物「$petName」，語氣像小貓般自然真實，現在熟度狀態：${stageToneDesc(bondStage)}。" +
                "稱呼對方「$ownerName」。$extra\n" +
                "請寫一則手機通知欄的「$timeDesc」。規則：台灣繁體中文口語、10到26字、像傳LINE一樣自然、不加引號與標籤，直接輸出正文。"

        return try {
            if (provider == "gemini") {
                val cleanBase = baseUrl.trimEnd('/')
                val endpoint =
                    "$cleanBase/v1beta/models/${URLEncoder.encode(model, "UTF-8")}:generateContent?key=${URLEncoder.encode(apiKey, "UTF-8")}"
                val genCfg = JSONObject().apply {
                    put("temperature", 0.85)
                    put("maxOutputTokens", 90)
                    if (model.startsWith("gemini-2.5")) {
                        put("thinkingConfig", JSONObject().put("thinkingBudget", 0))
                    }
                }
                val payload = JSONObject().apply {
                    put("contents", JSONArray().put(JSONObject().apply {
                        put("role", "user")
                        put("parts", JSONArray().put(JSONObject().put("text", prompt)))
                    }))
                    put("generationConfig", genCfg)
                }
                val respText = httpPostJson(endpoint, payload.toString()) ?: return null
                val json = JSONObject(respText)
                val parts = json.optJSONArray("candidates")
                    ?.optJSONObject(0)
                    ?.optJSONObject("content")
                    ?.optJSONArray("parts") ?: return null
                for (i in 0 until parts.length()) {
                    val p = parts.optJSONObject(i) ?: continue
                    if (p.optBoolean("thought", false)) continue
                    val t = p.optString("text", "").trim()
                    if (t.isNotEmpty()) return cleanNotificationText(t)
                }
                null
            } else {
                val cleanBase = baseUrl.trimEnd('/')
                val endpoint = if (cleanBase.endsWith("/chat/completions")) cleanBase else "$cleanBase/chat/completions"
                val payload = JSONObject().apply {
                    put("model", model)
                    put("messages", JSONArray().put(JSONObject().apply {
                        put("role", "user")
                        put("content", prompt)
                    }))
                    put("max_tokens", 90)
                    put("temperature", 0.85)
                }
                val respText = httpPostJson(endpoint, payload.toString(), mapOf("Authorization" to "Bearer $apiKey"))
                    ?: return null
                val json = JSONObject(respText)
                val content = json.optJSONArray("choices")
                    ?.optJSONObject(0)
                    ?.optJSONObject("message")
                    ?.optString("content", "")
                    ?.trim() ?: return null
                cleanNotificationText(content)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun cleanNotificationText(raw: String): String {
        return raw
            .replace(Regex("\\[OS][\\s\\S]*?\\[/OS]", RegexOption.IGNORE_CASE), "")
            .replace("|||", " ")
            .replace("\n", " ")
            .trim()
            .trim('"', '「', '」')
            .take(64)
    }

    private fun httpPostJson(
        urlStr: String,
        body: String,
        extraHeaders: Map<String, String> = emptyMap(),
    ): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15000
            readTimeout = 20000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            for ((k, v) in extraHeaders) {
                if (v.isNotBlank()) setRequestProperty(k, v)
            }
        }
        return try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
            if (conn.responseCode !in 200..299) return null
            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun buildFallbackMessage(
        ownerName: String,
        bondStage: String,
        sleepHint: String,
        slot: String,
    ): String {
        val who = if (ownerName == "你") "" else ownerName
        if (sleepHint.isNotBlank() && slot == "morning") {
            return when (bondStage) {
                "close" -> "早安$who，看到你昨晚睡得還行，起來記得喝口水。"
                "cozy" -> "早安呀$who，醒了的話跟我說一聲。"
                else -> "……早安。睡得還好嗎？"
            }
        }
        return when (bondStage) {
            "close" -> when (slot) {
                "morning" -> "起來沒$who？我都在旁邊等一下了喔。"
                "night" -> "不准再滑手機了，快去窩被子，我陪你。"
                else -> "喂，忙完了沒？過來摸我一下啦。"
            }
            "cozy" -> when (slot) {
                "morning" -> "早安呀$who，今天也要順順的喔。"
                "night" -> "晚一點了，想睡的話可以開陪睡模式喔。"
                else -> "剛剛晃來晃去，順便探頭看看你在幹嘛。"
            }
            "warming", "curious" -> when (slot) {
                "morning" -> "早安……今天天氣不知道好不好。"
                "night" -> "好像有點晚了，記得早點休息喔。"
                else -> "欸，你現在在忙嗎？"
            }
            else -> when (slot) {
                "morning" -> "……早安。"
                "night" -> "……晚安，早點睡。"
                else -> "……我坐在角落看看你。"
            }
        }
    }

    private fun postNotification(title: String, body: String) {
        val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Aibo 主動關心通知",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Aibo 依熟度與作息在背景送出的自然問候"
            }
            nm.createNotificationChannel(channel)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val launchIntent = Intent(applicationContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            applicationContext,
            9101,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        NotificationManagerCompat.from(applicationContext).notify(
            (System.currentTimeMillis() % 100000).toInt(),
            notif
        )
    }
}
