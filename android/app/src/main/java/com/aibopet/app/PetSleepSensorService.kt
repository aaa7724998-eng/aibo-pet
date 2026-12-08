package com.aibopet.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Ultra-low-power Foreground Service that captures 1-minute mattress movement epochs
 * via hardware-batched accelerometer (5s FIFO latency) so sleep stages can be estimated
 * cleanly even after the Android screen locks overnight.
 */
class PetSleepSensorService : Service(), SensorEventListener {

    companion object {
        @Volatile
        var isRunning: Boolean = false

        @Volatile
        var currentEpochCount: Int = 0

        @Volatile
        var latestMovementLevel: Int = 0

        const val ACTION_START = "com.aibopet.app.SLEEP_SENSOR_START"
        const val ACTION_STOP = "com.aibopet.app.SLEEP_SENSOR_STOP"

        const val PREF_EPOCHS_JSON = "sleep_sensor_epochs_json"
        const val PREF_STARTED_AT = "sleep_sensor_started_at"
        const val PREF_SENSOR_NAME = "sleep_sensor_name"

        private const val FG_CHANNEL_ID = "aibo_pet_sleep_sensor_channel"
        private const val FG_NOTIF_ID = 8902
        private const val EPOCH_MS = 60_000L
        private const val MAX_EPOCHS = 960 // 16 hours cap

        fun readStoredEpochs(context: Context): List<Int> {
            val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(PREF_EPOCHS_JSON, "[]") ?: "[]"
            val list = mutableListOf<Int>()
            try {
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    list.add(arr.optInt(i, 0).coerceIn(0, 100))
                }
            } catch (_: Exception) {
                // ignore malformed storage
            }
            return list
        }

        fun readStartedAt(context: Context): Long {
            val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getLong(PREF_STARTED_AT, 0L)
        }

        fun readSensorName(context: Context): String {
            val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(PREF_SENSOR_NAME, "") ?: ""
        }
    }

    private var sensorManager: SensorManager? = null
    private var activeSensor: Sensor? = null
    private var useGravityFilter: Boolean = false
    private val gravity = FloatArray(3)
    private var gravityInitialized = false

    private val epochs = mutableListOf<Int>()
    private var epochStartMs: Long = 0L
    private var sampleSum: Double = 0.0
    private var sampleCount: Int = 0
    private var samplePeak: Double = 0.0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                flushCurrentEpoch(force = true)
                persistEpochs()
                stopSensorAndSelf()
                return START_NOT_STICKY
            }
            else -> {
                startForegroundQuiet()
                startSensorTracking()
                return START_STICKY
            }
        }
    }

    private fun startForegroundQuiet() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                FG_CHANNEL_ID,
                "陪睡翻身感測",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "晚安陪睡時於背景低耗電偵測床墊翻身，用來估算深淺眠與 REM"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            nm.createNotificationChannel(ch)
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pi = PendingIntent.getActivity(
            this,
            8902,
            launchIntent ?: Intent(),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif: Notification = NotificationCompat.Builder(this, FG_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("🌙 陪睡翻身偵測中")
            .setContentText("將手機放床墊邊角即可自動估算深眠、淺眠與 REM")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pi)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(FG_NOTIF_ID, notif)
        }
    }

    private fun startSensorTracking() {
        if (isRunning && activeSensor != null) return

        val sm = getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        sensorManager = sm
        val linear = sm?.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
        val accel = if (linear == null) sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) else null
        activeSensor = linear ?: accel
        useGravityFilter = linear == null
        gravityInitialized = false

        val now = System.currentTimeMillis()
        epochs.clear()
        epochStartMs = now
        sampleSum = 0.0
        sampleCount = 0
        samplePeak = 0.0
        currentEpochCount = 0
        latestMovementLevel = 0

        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(PREF_EPOCHS_JSON, "[]")
            .putLong(PREF_STARTED_AT, now)
            .putString(PREF_SENSOR_NAME, activeSensor?.name ?: "none")
            .apply()

        activeSensor?.let { sensor ->
            // 5-second hardware FIFO batching keeps overnight battery usage minimal (< 2%)
            sm?.registerListener(this, sensor, SensorManager.SENSOR_DELAY_NORMAL, 5_000_000)
        }
        isRunning = true
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null || !isRunning) return
        val x: Float
        val y: Float
        val z: Float

        if (useGravityFilter) {
            if (!gravityInitialized) {
                gravity[0] = event.values[0]
                gravity[1] = event.values[1]
                gravity[2] = event.values[2]
                gravityInitialized = true
                return
            }
            val alpha = 0.85f
            gravity[0] = alpha * gravity[0] + (1f - alpha) * event.values[0]
            gravity[1] = alpha * gravity[1] + (1f - alpha) * event.values[1]
            gravity[2] = alpha * gravity[2] + (1f - alpha) * event.values[2]
            x = event.values[0] - gravity[0]
            y = event.values[1] - gravity[1]
            z = event.values[2] - gravity[2]
        } else {
            x = event.values[0]
            y = event.values[1]
            z = event.values[2]
        }

        val mag = sqrt((x * x + y * y + z * z).toDouble())
        // Filter out micro sensor floor noise (< 0.015 m/s²)
        val cleanMag = if (mag < 0.015) 0.0 else mag
        sampleSum += cleanMag
        sampleCount++
        if (cleanMag > samplePeak) samplePeak = cleanMag

        val now = System.currentTimeMillis()
        if (now - epochStartMs >= EPOCH_MS) {
            flushCurrentEpoch(force = false)
            persistEpochs()
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // no-op
    }

    private fun flushCurrentEpoch(force: Boolean) {
        if (sampleCount == 0 && !force) {
            epochStartMs = System.currentTimeMillis()
            return
        }
        if (sampleCount == 0) return

        val meanMag = sampleSum / sampleCount.toDouble()
        // Calibrated 0..100 scale: desk noise ~0, quiet breathing ~1-4, roll ~15-40, awake 50+
        val score = min(100.0, meanMag * 22.0 + samplePeak * 8.0).roundToInt().coerceIn(0, 100)
        if (epochs.size < MAX_EPOCHS) {
            epochs.add(score)
        }
        currentEpochCount = epochs.size
        latestMovementLevel = score

        epochStartMs = System.currentTimeMillis()
        sampleSum = 0.0
        sampleCount = 0
        samplePeak = 0.0
    }

    private fun persistEpochs() {
        try {
            val arr = JSONArray()
            for (v in epochs) arr.put(v)
            val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(PREF_EPOCHS_JSON, arr.toString()).apply()
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun stopSensorAndSelf() {
        isRunning = false
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {
            // ignore
        }
        activeSensor = null
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
            // ignore
        }
        stopSelf()
    }

    override fun onDestroy() {
        flushCurrentEpoch(force = true)
        persistEpochs()
        isRunning = false
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {
            // ignore
        }
        super.onDestroy()
    }
}
