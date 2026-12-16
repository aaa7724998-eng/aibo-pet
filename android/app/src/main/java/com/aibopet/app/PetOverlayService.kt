package com.aibopet.app

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import androidx.core.content.ContextCompat

class PetOverlayService :
    Service(),
    PetOverlayPopupController.Callbacks,
    PetOverlayPetWindow.Callbacks {

    companion object {
        @Volatile
        var isRunning: Boolean = false

        const val ACTION_START = "com.aibopet.app.OVERLAY_START"
        const val ACTION_STOP = "com.aibopet.app.OVERLAY_STOP"
        const val ACTION_SHOW_BUBBLE = "com.aibopet.app.OVERLAY_BUBBLE"
        const val ACTION_UPDATE_PREFS = "com.aibopet.app.OVERLAY_UPDATE_PREFS"
        const val EXTRA_BUBBLE_TEXT = "bubble_text"
        const val EXTRA_REPOSITION = "reposition"

        const val PREF_OVERLAY_MODE = "overlayMode"      // "live2d" | "orb"
        const val PREF_OVERLAY_SIZE = "overlaySize"      // "small" | "medium" | "large"
        const val PREF_OVERLAY_ALPHA = "overlayAlpha"    // 100 | 72
        const val PREF_PENDING_SNACKS = "pendingOverlaySnacks"
        const val PREF_PENDING_PETS = "pendingOverlayPetCount"

        private const val FG_CHANNEL_ID = "aibo_pet_overlay_channel"
        private const val FG_NOTIF_ID = 8901
    }

    private lateinit var windowManager: WindowManager
    private lateinit var popupController: PetOverlayPopupController
    private lateinit var petWindow: PetOverlayPetWindow

    private var live2dMode: Boolean = true
    private var sizePreset: String = "medium"
    private var alphaPercent: Int = 100
    private var dockedOnRight: Boolean = true
    private var isDockedPeek: Boolean = false

    private val handler = Handler(Looper.getMainLooper())

    private val ambientQuipRunnable = object : Runnable {
        override fun run() {
            if (!isRunning) return
            if (!isDockedPeek) {
                popupController.show(pickAmbientQuip(), showActions = false, autoHideMs = 5200)
                triggerLive2d("poke")
            }
            handler.postDelayed(this, 20 * 60 * 1000L)
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> petWindow.setPaused(live2dMode, true)
                Intent.ACTION_SCREEN_ON -> petWindow.setPaused(live2dMode, false)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        popupController = PetOverlayPopupController(this, windowManager, handler, this)
        petWindow = PetOverlayPetWindow(this, windowManager, handler, this)
        loadOverlayPrefs()
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SHOW_BUBBLE -> {
                val txt = intent.getStringExtra(EXTRA_BUBBLE_TEXT)
                if (isRunning && !txt.isNullOrBlank()) {
                    if (isDockedPeek) {
                        isDockedPeek = false
                        snapPetToEdge(animate = true)
                    }
                    popupController.show(txt, showActions = true, autoHideMs = 8000)
                    triggerLive2d("poke")
                }
                return START_STICKY
            }
            ACTION_UPDATE_PREFS -> {
                loadOverlayPrefs()
                if (isRunning) {
                    if (intent.getBooleanExtra(EXTRA_REPOSITION, true)) {
                        applyPetVisualState(reposition = true)
                    }
                    refreshPopupControls()
                }
                return START_STICKY
            }
        }

        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }

        loadOverlayPrefs()
        startAsForeground()

        if (!isRunning) {
            isRunning = true
            petWindow.attach(live2dMode, sizePreset, alphaPercent, dockedOnRight, isDockedPeek)
            popupController.build()
            handler.postDelayed({
                if (isRunning) {
                    val intro = PetOverlayCopy.introMessage(currentBondStage())
                    popupController.show(intro, showActions = false, autoHideMs = 4500)
                }
            }, 350L)
            handler.postDelayed(ambientQuipRunnable, 16 * 60 * 1000L)
        } else {
            applyPetVisualState(reposition = true)
            refreshPopupControls()
        }

        return START_STICKY
    }

    override fun onOpenChat() {
        val i = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        startActivity(i)
    }

    override fun onGiveSnack() {
        triggerLive2d("snack")
        recordPendingOverlayAction(snackDelta = 1, petDelta = 0)
        val snackReply = PetOverlayCopy.snackReaction(currentBondStage())
        popupController.show(snackReply, showActions = false, autoHideMs = 4200)
    }

    override fun onToggleMode() {
        live2dMode = !live2dMode
        saveOverlayPrefs()
        applyPetVisualState(reposition = true)
        refreshPopupControls()
        val msg = if (live2dMode) "切回動態小寵物囉 ✨" else "縮成省電小圓球待著 🫧"
        popupController.show(msg, showActions = false, autoHideMs = 2600)
    }

    override fun onCycleSize() {
        sizePreset = when (sizePreset) {
            "small" -> "medium"
            "medium" -> "large"
            else -> "small"
        }
        if (!live2dMode) live2dMode = true
        saveOverlayPrefs()
        applyPetVisualState(reposition = true)
        refreshPopupControls()
        popupController.reposition()
    }

    override fun onToggleAlpha() {
        alphaPercent = if (alphaPercent >= 95) 72 else 100
        saveOverlayPrefs()
        petWindow.setAlphaPercent(alphaPercent)
        refreshPopupControls()
    }

    override fun onTogglePeek() {
        isDockedPeek = !isDockedPeek
        popupController.hide()
        snapPetToEdge(animate = true)
    }

    override fun onStopOverlay() {
        stopSelf()
    }

    override fun onRefreshRequested() {
        refreshPopupControls()
    }

    override fun onPositionPopup(card: View, lp: WindowManager.LayoutParams) {
        val (petW, petH) = PetOverlayWindowHelper.petDimensionsPx(this, live2dMode, sizePreset)
        PetOverlayWindowHelper.positionPopupParams(
            context = this,
            card = card,
            lp = lp,
            petX = petWindow.currentX,
            petY = petWindow.currentY,
            petW = petW,
            petH = petH,
            dockedOnRight = dockedOnRight,
        )
    }

    override fun onStartDrag() {
        isDockedPeek = false
        popupController.hide()
    }

    override fun onTap() {
        if (isDockedPeek) {
            isDockedPeek = false
            snapPetToEdge(animate = true)
            triggerLive2d("poke")
            popupController.show("探頭回來了～找我有事嗎？", showActions = true, autoHideMs = 7000)
        } else if (popupController.isAttached) {
            popupController.hide()
        } else {
            triggerLive2d("poke")
            popupController.show(pickAmbientQuip(), showActions = true, autoHideMs = 8500)
        }
    }

    override fun onLongPress() {
        if (isDockedPeek) {
            isDockedPeek = false
            snapPetToEdge(animate = true)
        }
        triggerLive2d("pet")
        recordPendingOverlayAction(snackDelta = 0, petDelta = 1)
        popupController.show(PetOverlayCopy.petReaction(currentBondStage()), showActions = false, autoHideMs = 4200)
    }

    override fun onDockUpdated(dockedOnRight: Boolean, isDockedPeek: Boolean) {
        this.dockedOnRight = dockedOnRight
        this.isDockedPeek = isDockedPeek
        snapPetToEdge(animate = true)
        petWindow.notifySide(live2dMode, dockedOnRight)
    }

    override fun onAttachFailed() {
        stopSelf()
    }

    private fun currentBondStage(): BondStage {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        return PetStageRules.normalizeStage(prefs.getString("bondStage", "shy"))
    }

    private fun loadOverlayPrefs() {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        live2dMode = (prefs.getString(PREF_OVERLAY_MODE, "live2d") ?: "live2d") != "orb"
        sizePreset = prefs.getString(PREF_OVERLAY_SIZE, "medium") ?: "medium"
        if (sizePreset !in listOf("small", "medium", "large")) sizePreset = "medium"
        alphaPercent = prefs.getInt(PREF_OVERLAY_ALPHA, 100).coerceIn(55, 100)
    }

    private fun saveOverlayPrefs() {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(PREF_OVERLAY_MODE, if (live2dMode) "live2d" else "orb")
            .putString(PREF_OVERLAY_SIZE, sizePreset)
            .putInt(PREF_OVERLAY_ALPHA, alphaPercent)
            .apply()
    }

    private fun recordPendingOverlayAction(snackDelta: Int, petDelta: Int) {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val nextSnacks = prefs.getInt(PREF_PENDING_SNACKS, 0) + snackDelta
        val nextPets = prefs.getInt(PREF_PENDING_PETS, 0) + petDelta
        prefs.edit()
            .putInt(PREF_PENDING_SNACKS, nextSnacks)
            .putInt(PREF_PENDING_PETS, nextPets)
            .apply()
        refreshPopupControls()
    }

    private fun startAsForeground() {
        val notif = PetOverlayWindowHelper.buildForegroundNotification(this, FG_CHANNEL_ID)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(FG_NOTIF_ID, notif)
        }
    }

    private fun refreshPopupControls() {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val petName = prefs.getString("petName", "Aibo") ?: "Aibo"
        val bondLevel = prefs.getInt("bondLevel", 1)
        popupController.refreshControls(petName, bondLevel, live2dMode, sizePreset, alphaPercent, isDockedPeek)
    }

    private fun applyPetVisualState(reposition: Boolean) {
        petWindow.applyVisualState(live2dMode, sizePreset, alphaPercent, dockedOnRight, isDockedPeek, reposition)
        if (reposition && popupController.isAttached) popupController.reposition()
    }

    private fun snapPetToEdge(animate: Boolean) {
        petWindow.snapToEdge(live2dMode, sizePreset, dockedOnRight, isDockedPeek, animate)
    }

    private fun triggerLive2d(kind: String) {
        petWindow.triggerReaction(live2dMode, kind)
    }

    private fun pickAmbientQuip(): String {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val stage = PetStageRules.normalizeStage(prefs.getString("bondStage", "shy"))
        val weatherHint = prefs.getString("weatherHint", "") ?: ""
        val lastPush = prefs.getString("lastAiPushText", "") ?: ""

        return PetOverlayCopy.ambientQuipPool(
            stage = stage,
            weatherHint = weatherHint,
            lastPush = lastPush,
        ).random()
    }

    override fun onDestroy() {
        isRunning = false
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Exception) {
            // ignore
        }
        handler.removeCallbacksAndMessages(null)
        if (::popupController.isInitialized) popupController.destroy()
        if (::petWindow.isInitialized) petWindow.destroy()
        super.onDestroy()
    }
}
