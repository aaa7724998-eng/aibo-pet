package com.aibopet.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset

@CapacitorPlugin(name = "PetHealthConnect")
class PetHealthConnectPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var permissionLauncher: ActivityResultLauncher<Set<String>>? = null
    private var pendingPermCall: PluginCall? = null

    private val sleepPermissions = setOf(
        HealthPermission.getReadPermission(SleepSessionRecord::class),
        HealthPermission.getWritePermission(SleepSessionRecord::class),
    )

    override fun load() {
        super.load()
        try {
            val contract = PermissionController.createRequestPermissionResultContract()
            permissionLauncher = bridge.activity.registerForActivityResult(contract) { granted ->
                val call = pendingPermCall
                pendingPermCall = null
                if (call != null) {
                    val readOk = granted.contains(HealthPermission.getReadPermission(SleepSessionRecord::class))
                    val writeOk = granted.contains(HealthPermission.getWritePermission(SleepSessionRecord::class))
                    val res = JSObject()
                    res.put("granted", readOk)
                    res.put("readGranted", readOk)
                    res.put("writeGranted", writeOk)
                    call.resolve(res)
                }
            }
        } catch (_: Exception) {
            permissionLauncher = null
        }
    }

    @PluginMethod
    fun checkStatus(call: PluginCall) {
        val status = HealthConnectClient.getSdkStatus(context)
        val res = JSObject()
        when (status) {
            HealthConnectClient.SDK_AVAILABLE -> {
                res.put("available", true)
                res.put("status", "available")
                scope.launch {
                    try {
                        val client = HealthConnectClient.getOrCreate(context)
                        val granted = client.permissionController.getGrantedPermissions()
                        val readOk = granted.contains(HealthPermission.getReadPermission(SleepSessionRecord::class))
                        val writeOk = granted.contains(HealthPermission.getWritePermission(SleepSessionRecord::class))
                        res.put("granted", readOk)
                        res.put("readGranted", readOk)
                        res.put("writeGranted", writeOk)
                    } catch (_: Exception) {
                        res.put("granted", false)
                        res.put("readGranted", false)
                        res.put("writeGranted", false)
                    }
                    call.resolve(res)
                }
            }
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> {
                res.put("available", false)
                res.put("status", "update_required")
                res.put("granted", false)
                res.put("writeGranted", false)
                call.resolve(res)
            }
            else -> {
                res.put("available", false)
                res.put("status", "unavailable")
                res.put("granted", false)
                res.put("writeGranted", false)
                call.resolve(res)
            }
        }
    }

    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        val status = HealthConnectClient.getSdkStatus(context)
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("此裝置尚未安裝或啟用 Android 健康連線 (Health Connect)。")
            return
        }
        val launcher = permissionLauncher
        if (launcher == null) {
            call.reject("無法啟動健康連線授權視窗。")
            return
        }
        pendingPermCall = call
        bridge.activity.runOnUiThread {
            try {
                launcher.launch(sleepPermissions)
            } catch (e: Exception) {
                pendingPermCall = null
                call.reject("開啟授權失敗：${e.message}")
            }
        }
    }

    @PluginMethod
    fun openHealthConnectSettings(call: PluginCall) {
        try {
            val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                "android.health.connect.action.HEALTH_HOME_SETTINGS"
            } else {
                "androidx.health.ACTION_HEALTH_CONNECT_SETTINGS"
            }
            val intent = Intent(action).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (_: Exception) {
            try {
                val marketIntent = Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("market://details?id=com.google.android.apps.healthdata")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(marketIntent)
                call.resolve(JSObject().put("opened", true))
            } catch (e: Exception) {
                call.reject("無法開啟健康連線設定：${e.message}")
            }
        }
    }

    @PluginMethod
    fun readSleepSessions(call: PluginCall) {
        val days = call.getInt("days", 7)?.coerceIn(1, 30) ?: 7
        val status = HealthConnectClient.getSdkStatus(context)
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect 不可用")
            return
        }

        scope.launch {
            try {
                val client = HealthConnectClient.getOrCreate(context)
                val now = Instant.now()
                val start = now.minus(Duration.ofDays(days.toLong()))

                val response = client.readRecords(
                    ReadRecordsRequest(
                        recordType = SleepSessionRecord::class,
                        timeRangeFilter = TimeRangeFilter.between(start, now),
                    )
                )

                val arr = JSArray()
                for (rec in response.records.sortedByDescending { it.endTime }) {
                    val totalMin = Duration.between(rec.startTime, rec.endTime).toMinutes().coerceAtLeast(1)
                    var deepMin = 0L
                    var remMin = 0L
                    var lightMin = 0L
                    var awakeMin = 0L

                    for (stage in rec.stages) {
                        val dur = Duration.between(stage.startTime, stage.endTime).toMinutes().coerceAtLeast(0)
                        when (stage.stage) {
                            SleepSessionRecord.STAGE_TYPE_DEEP -> deepMin += dur
                            SleepSessionRecord.STAGE_TYPE_REM -> remMin += dur
                            SleepSessionRecord.STAGE_TYPE_LIGHT,
                            SleepSessionRecord.STAGE_TYPE_SLEEPING -> lightMin += dur
                            SleepSessionRecord.STAGE_TYPE_AWAKE,
                            SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                            SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> awakeMin += dur
                        }
                    }

                    val item = JSObject()
                    item.put("id", rec.metadata.id)
                    item.put("startTimeMs", rec.startTime.toEpochMilli())
                    item.put("endTimeMs", rec.endTime.toEpochMilli())
                    item.put("durationMin", totalMin)
                    item.put("deepMin", deepMin)
                    item.put("remMin", remMin)
                    item.put("lightMin", lightMin)
                    item.put("awakeMin", awakeMin)
                    item.put("stagesCount", rec.stages.size)
                    item.put("source", rec.metadata.dataOrigin.packageName)
                    item.put("title", rec.title ?: "")
                    arr.put(item)
                }

                call.resolve(JSObject().put("sessions", arr))
            } catch (e: Exception) {
                call.reject("讀取睡眠資料失敗：${e.message}")
            }
        }
    }

    @PluginMethod
    fun writeSleepSession(call: PluginCall) {
        val startMs = call.getLong("startTimeMs")
        val endMs = call.getLong("endTimeMs")
        val notes = call.getString("notes") ?: "與 Aibo 一起入睡"

        if (startMs == null || endMs == null || endMs <= startMs) {
            call.reject("無效的睡眠時間區間")
            return
        }

        val status = HealthConnectClient.getSdkStatus(context)
        if (status != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect 不可用")
            return
        }

        scope.launch {
            try {
                val client = HealthConnectClient.getOrCreate(context)
                val startInstant = Instant.ofEpochMilli(startMs)
                val endInstant = Instant.ofEpochMilli(endMs)
                val zone: ZoneOffset = ZoneId.systemDefault().rules.getOffset(startInstant)
                val endZone: ZoneOffset = ZoneId.systemDefault().rules.getOffset(endInstant)

                val record = SleepSessionRecord(
                    startTime = startInstant,
                    startZoneOffset = zone,
                    endTime = endInstant,
                    endZoneOffset = endZone,
                    title = "Aibo 睡眠陪伴",
                    notes = notes,
                    stages = listOf(
                        SleepSessionRecord.Stage(
                            startTime = startInstant,
                            endTime = endInstant,
                            stage = SleepSessionRecord.STAGE_TYPE_SLEEPING,
                        )
                    ),
                    metadata = Metadata.manualEntry(),
                )

                client.insertRecords(listOf(record))
                call.resolve(JSObject().put("written", true))
            } catch (e: Exception) {
                call.reject("寫入健康系統失敗：${e.message}")
            }
        }
    }
}
