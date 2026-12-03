package com.aibopet.app

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.Outline
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import kotlin.math.abs

class PetOverlayService : Service() {

    companion object {
        @Volatile
        var isRunning: Boolean = false

        const val ACTION_START = "com.aibopet.app.OVERLAY_START"
        const val ACTION_STOP = "com.aibopet.app.OVERLAY_STOP"
        const val ACTION_SHOW_BUBBLE = "com.aibopet.app.OVERLAY_BUBBLE"
        const val ACTION_UPDATE_PREFS = "com.aibopet.app.OVERLAY_UPDATE_PREFS"
        const val EXTRA_BUBBLE_TEXT = "bubble_text"

        const val PREF_OVERLAY_MODE = "overlayMode"      // "live2d" | "orb"
        const val PREF_OVERLAY_SIZE = "overlaySize"      // "small" | "medium" | "large"
        const val PREF_OVERLAY_ALPHA = "overlayAlpha"    // 100 | 72
        const val PREF_PENDING_SNACKS = "pendingOverlaySnacks"
        const val PREF_PENDING_PETS = "pendingOverlayPetCount"

        private const val FG_CHANNEL_ID = "aibo_pet_overlay_channel"
        private const val FG_NOTIF_ID = 8901
    }

    private lateinit var windowManager: WindowManager

    private var petRoot: FrameLayout? = null
    private var live2dWebView: WebView? = null
    private var compactAvatar: ImageView? = null
    private var petLp: WindowManager.LayoutParams? = null
    private var snapAnimator: ValueAnimator? = null

    private var popupRoot: LinearLayout? = null
    private var popupLp: WindowManager.LayoutParams? = null
    private var popupAttached: Boolean = false
    private var popupTitleView: TextView? = null
    private var popupStageView: TextView? = null
    private var bubbleTextView: TextView? = null
    private var actionsPanel: LinearLayout? = null
    private var modeBtn: TextView? = null
    private var sizeBtn: TextView? = null
    private var alphaBtn: TextView? = null
    private var peekBtn: TextView? = null

    private var live2dMode: Boolean = true
    private var sizePreset: String = "medium"
    private var alphaPercent: Int = 100
    private var dockedOnRight: Boolean = true
    private var isDockedPeek: Boolean = false

    private val handler = Handler(Looper.getMainLooper())
    private val hidePopupRunnable = Runnable { hidePopup() }

    private val ambientQuipRunnable = object : Runnable {
        override fun run() {
            if (!isRunning) return
            if (!isDockedPeek) {
                showPopup(pickAmbientQuip(), showActions = false, autoHideMs = 5200)
                triggerLive2d("poke")
            }
            handler.postDelayed(this, 20 * 60 * 1000L)
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> pauseLive2d(true)
                Intent.ACTION_SCREEN_ON -> pauseLive2d(false)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        loadOverlayPrefs()
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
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
                    showPopup(txt, showActions = true, autoHideMs = 8000)
                    triggerLive2d("poke")
                }
                return START_STICKY
            }
            ACTION_UPDATE_PREFS -> {
                loadOverlayPrefs()
                if (isRunning) {
                    applyPetVisualState(reposition = true)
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
            attachPetWindow()
            buildPopupView()
            handler.postDelayed({
                if (isRunning) {
                    val intro = when (currentBondStage()) {
                        "close" -> "我出來陪你囉 ✨ 輕點開選單、長按摸頭，拖到邊邊可以半躲起來。"
                        "cozy" -> "我在螢幕旁邊待著囉 🐾 輕點開選單，長按可以摸我。"
                        else -> "……我就乖乖待在角落。輕點我一下可以叫出選單。"
                    }
                    showPopup(intro, showActions = false, autoHideMs = 4500)
                }
            }, 350L)
            handler.postDelayed(ambientQuipRunnable, 16 * 60 * 1000L)
        } else {
            applyPetVisualState(reposition = true)
            refreshPopupControls()
        }

        return START_STICKY
    }

    private fun currentBondStage(): String {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString("bondStage", "shy") ?: "shy"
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

    private fun currentPetDimensionsPx(): Pair<Int, Int> {
        if (!live2dMode) {
            val orb = dp(58)
            return orb to orb
        }
        return when (sizePreset) {
            "small" -> dp(92) to dp(112)
            "large" -> dp(148) to dp(180)
            else -> dp(120) to dp(146)
        }
    }

    private fun statusBarHeightPx(): Int {
        val resId = resources.getIdentifier("status_bar_height", "dimen", "android")
        return if (resId > 0) resources.getDimensionPixelSize(resId) else dp(32)
    }

    private fun navBarHeightPx(): Int {
        val resId = resources.getIdentifier("navigation_bar_height", "dimen", "android")
        return if (resId > 0) resources.getDimensionPixelSize(resId) else dp(36)
    }

    private fun overlayWindowType(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
    }

    private fun startAsForeground() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                FG_CHANNEL_ID,
                "Aibo 桌面小寵物",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "維持 Aibo 桌面懸浮陪伴常駐"
            }
            nm.createNotificationChannel(ch)
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPi = PendingIntent.getActivity(
            this, 891, openIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, PetOverlayService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPi = PendingIntent.getService(
            this, 892, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif: Notification = NotificationCompat.Builder(this, FG_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("🐾 Aibo 正在桌面上陪你")
            .setContentText("點一下回到聊天室，或點收起暫時隱藏")
            .setOngoing(true)
            .setContentIntent(openPi)
            .addAction(0, "收起小寵物", stopPi)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(FG_NOTIF_ID, notif)
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun createLive2dWebView(): WebView {
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        return WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    notifyLive2dSide()
                }
            }

            loadUrl("https://appassets.androidplatform.net/assets/public/overlay-pet.html")
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun attachPetWindow() {
        val (petW, petH) = currentPetDimensionsPx()

        val slot = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
        }

        val webView = createLive2dWebView().apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val avatar = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher_round)
            scaleType = ImageView.ScaleType.CENTER_CROP
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setPadding(dp(3), dp(3), dp(3), dp(3))
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#FAF6F0"))
                setStroke(dp(3), Color.parseColor("#D97862"))
            }
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setOval(0, 0, view.width, view.height)
                }
            }
            clipToOutline = true
            elevation = dp(8).toFloat()
        }

        val touchLayer = View(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.TRANSPARENT)
        }

        slot.addView(webView)
        slot.addView(avatar)
        slot.addView(touchLayer)

        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels

        val lp = WindowManager.LayoutParams(
            petW,
            petH,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = screenW - petW - dp(6)
            y = clampY((screenH * 0.44f).toInt(), petH)
        }

        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var moved = false
        var longPressed = false

        val longPressRunnable = Runnable {
            longPressed = true
            slot.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            if (isDockedPeek) {
                isDockedPeek = false
                snapPetToEdge(animate = true)
            }
            triggerLive2d("pet")
            recordPendingOverlayAction(snackDelta = 0, petDelta = 1)
            val petReply = when (currentBondStage()) {
                "close" -> "唔……突然摸頭幹嘛啦，手暖暖的（偷偷蹭一下）"
                "cozy" -> "呼嚕……再摸一下下就好喔 💗"
                "warming", "curious" -> "啊……輕輕的還可以。"
                else -> "……唔、有點癢，但是不討厭。"
            }
            showPopup(petReply, showActions = false, autoHideMs = 4200)
        }

        touchLayer.setOnTouchListener { v, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    snapAnimator?.cancel()
                    initialX = lp.x
                    initialY = lp.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    moved = false
                    longPressed = false
                    handler.postDelayed(longPressRunnable, 440L)
                    slot.alpha = 1.0f
                    slot.animate().scaleX(0.93f).scaleY(0.93f).setDuration(85).start()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - initialTouchX).toInt()
                    val dy = (event.rawY - initialTouchY).toInt()
                    if (abs(dx) > 12 || abs(dy) > 12) {
                        if (!moved) {
                            moved = true
                            isDockedPeek = false
                            handler.removeCallbacks(longPressRunnable)
                            hidePopup()
                        }
                    }
                    val (_, curH) = currentPetDimensionsPx()
                    lp.x = initialX + dx
                    lp.y = clampY(initialY + dy, curH)
                    safeUpdateLayout(slot, lp)
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    handler.removeCallbacks(longPressRunnable)
                    slot.animate().scaleX(1f).scaleY(1f).setDuration(140).start()
                    slot.alpha = alphaPercent / 100f

                    if (!moved && !longPressed && event.action == MotionEvent.ACTION_UP) {
                        v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                        if (isDockedPeek) {
                            isDockedPeek = false
                            snapPetToEdge(animate = true)
                            triggerLive2d("poke")
                            showPopup("探頭回來了～找我有事嗎？", showActions = true, autoHideMs = 7000)
                        } else if (popupAttached) {
                            hidePopup()
                        } else {
                            triggerLive2d("poke")
                            showPopup(pickAmbientQuip(), showActions = true, autoHideMs = 8500)
                        }
                    } else if (moved) {
                        val curScreenW = resources.displayMetrics.widthPixels
                        val (curW, _) = currentPetDimensionsPx()
                        dockedOnRight = (lp.x + curW / 2) >= curScreenW / 2
                        val overLeft = lp.x < -curW * 0.25f
                        val overRight = lp.x > curScreenW - curW * 0.75f
                        isDockedPeek = overLeft || overRight
                        snapPetToEdge(animate = true)
                        notifyLive2dSide()
                    }
                    true
                }
                else -> false
            }
        }

        petRoot = slot
        live2dWebView = webView
        compactAvatar = avatar
        petLp = lp

        applyPetVisualState(reposition = false)

        try {
            windowManager.addView(slot, lp)
        } catch (_: Exception) {
            stopSelf()
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun buildPopupView() {
        val cardW = dp(242)

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(13), dp(11), dp(13), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FFFDF9"))
                cornerRadius = dp(22).toFloat()
                setStroke(dp(2), Color.parseColor("#E8CFC2"))
            }
            elevation = dp(12).toFloat()
            setOnTouchListener { _, event ->
                if (event.action == MotionEvent.ACTION_OUTSIDE) {
                    hidePopup()
                    true
                } else {
                    false
                }
            }
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(6)
            }
        }

        val titleChip = TextView(this).apply {
            text = "🐾 Aibo"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#3D322B"))
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val stageBadge = TextView(this).apply {
            text = "Lv.1"
            textSize = 10.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#B5533E"))
            setPadding(dp(8), dp(2), dp(8), dp(2))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FCEAE3"))
                cornerRadius = dp(10).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dp(6)
            }
        }

        val dismissBtn = TextView(this).apply {
            text = "✕"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#7D6B60"))
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#F1E7DE"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(22), dp(22))
            setOnClickListener { hidePopup() }
        }

        headerRow.addView(titleChip)
        headerRow.addView(stageBadge)
        headerRow.addView(dismissBtn)

        val speechView = TextView(this).apply {
            setTextColor(Color.parseColor("#3D322B"))
            textSize = 13f
            setLineSpacing(dp(3).toFloat(), 1f)
            maxLines = 4
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(9)
            }
            visibility = View.GONE
        }

        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor("#F0E4DA"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(1)
            ).apply {
                bottomMargin = dp(8)
            }
        }
        panel.addView(divider)

        val row1 = makeGridRow(bottomGapDp = 6)
        row1.addView(makeActionButton("💬 開啟聊天", "#D97862", "#FFFFFF", marginEndDp = 6) {
            hidePopup()
            openMainApp()
        })
        row1.addView(makeActionButton("🍪 給小點心", "#E9A978", "#FFFFFF") {
            triggerLive2d("feed")
            recordPendingOverlayAction(snackDelta = 1, petDelta = 0)
            val snackReply = when (currentBondStage()) {
                "close" -> "嚼嚼……算你懂事！回房間記得再陪我聊一下 🍪"
                "cozy" -> "啊姆～好好吃喔，已偷偷記下小點心 +1 🍪"
                else -> "……給我吃的嗎？謝謝，小口吃掉了 🍪"
            }
            showPopup(snackReply, showActions = false, autoHideMs = 4200)
        })
        panel.addView(row1)

        val row2 = makeGridRow(bottomGapDp = 6)
        val toggleModeBtn = makeActionButton("🫧 省電圓球", "#8C7568", "#FFFFFF", marginEndDp = 6) {
            live2dMode = !live2dMode
            saveOverlayPrefs()
            applyPetVisualState(reposition = true)
            refreshPopupControls()
            val msg = if (live2dMode) "切回動態小寵物囉 ✨" else "縮成省電小圓球待著 🫧"
            showPopup(msg, showActions = false, autoHideMs = 2600)
        }
        val cycleSizeBtn = makeActionButton("📏 大小 M", "#B68D78", "#FFFFFF") {
            sizePreset = when (sizePreset) {
                "small" -> "medium"
                "medium" -> "large"
                else -> "small"
            }
            if (!live2dMode) live2dMode = true
            saveOverlayPrefs()
            applyPetVisualState(reposition = true)
            refreshPopupControls()
            repositionPopup()
        }
        modeBtn = toggleModeBtn
        sizeBtn = cycleSizeBtn
        row2.addView(toggleModeBtn)
        row2.addView(cycleSizeBtn)
        panel.addView(row2)

        val row3 = makeGridRow(bottomGapDp = 0)
        val toggleAlphaBtn = makeUtilityButton("👁️ 微透", "#F6EFE9", "#6E5A4F", marginEndDp = 5) {
            alphaPercent = if (alphaPercent >= 95) 72 else 100
            saveOverlayPrefs()
            petRoot?.alpha = alphaPercent / 100f
            refreshPopupControls()
        }
        val togglePeekBtn = makeUtilityButton("📌 貼邊", "#F6EFE9", "#6E5A4F", marginEndDp = 5) {
            isDockedPeek = !isDockedPeek
            hidePopup()
            snapPetToEdge(animate = true)
        }
        val stopPetBtn = makeUtilityButton("✖ 收起", "#FDE8E4", "#C24A38") {
            stopSelf()
        }
        alphaBtn = toggleAlphaBtn
        peekBtn = togglePeekBtn
        row3.addView(toggleAlphaBtn)
        row3.addView(togglePeekBtn)
        row3.addView(stopPetBtn)
        panel.addView(row3)

        card.addView(headerRow)
        card.addView(speechView)
        card.addView(panel)

        val lp = WindowManager.LayoutParams(
            cardW,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
        }

        popupRoot = card
        popupLp = lp
        popupTitleView = titleChip
        popupStageView = stageBadge
        bubbleTextView = speechView
        actionsPanel = panel

        refreshPopupControls()
    }

    private fun makeGridRow(bottomGapDp: Int): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(bottomGapDp)
            }
        }
    }

    private fun makeActionButton(
        label: String,
        bgHex: String,
        textHex: String,
        marginEndDp: Int = 0,
        onClick: () -> Unit
    ): TextView {
        return TextView(this).apply {
            text = label
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(textHex))
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding(dp(8), dp(8), dp(8), dp(8))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(bgHex))
                cornerRadius = dp(14).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(marginEndDp)
            }
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                onClick()
            }
        }
    }

    private fun makeUtilityButton(
        label: String,
        bgHex: String,
        textHex: String,
        marginEndDp: Int = 0,
        onClick: () -> Unit
    ): TextView {
        return TextView(this).apply {
            text = label
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(textHex))
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(bgHex))
                cornerRadius = dp(11).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(marginEndDp)
            }
            setOnClickListener {
                performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                onClick()
            }
        }
    }

    private fun refreshPopupControls() {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val petName = prefs.getString("petName", "Aibo") ?: "Aibo"
        val bondLevel = prefs.getInt("bondLevel", 1)

        popupTitleView?.text = "🐾 $petName"
        popupStageView?.text = "Lv.$bondLevel"
        modeBtn?.text = if (live2dMode) "🫧 省電圓球" else "✨ 動態立繪"
        val sizeTag = when (sizePreset) {
            "small" -> "S"
            "large" -> "L"
            else -> "M"
        }
        sizeBtn?.text = "📏 大小 $sizeTag"
        alphaBtn?.text = if (alphaPercent >= 95) "👁️ 微透" else "👁️ 清晰"
        peekBtn?.text = if (isDockedPeek) "📌 展開" else "📌 貼邊"
    }

    private fun applyPetVisualState(reposition: Boolean) {
        val slot = petRoot ?: return
        val lp = petLp ?: return
        val (petW, petH) = currentPetDimensionsPx()

        lp.width = petW
        lp.height = petH
        slot.alpha = alphaPercent / 100f

        if (live2dMode) {
            live2dWebView?.visibility = View.VISIBLE
            compactAvatar?.visibility = View.GONE
            pauseLive2d(false)
        } else {
            live2dWebView?.visibility = View.GONE
            compactAvatar?.visibility = View.VISIBLE
            pauseLive2d(true)
        }

        if (reposition) {
            lp.y = clampY(lp.y, petH)
            lp.x = targetSnapX(petW)
            safeUpdateLayout(slot, lp)
            if (popupAttached) repositionPopup()
        }
    }

    private fun clampY(rawY: Int, petH: Int): Int {
        val screenH = resources.displayMetrics.heightPixels
        val minY = statusBarHeightPx() + dp(8)
        val maxY = (screenH - navBarHeightPx() - petH - dp(12)).coerceAtLeast(minY)
        return rawY.coerceIn(minY, maxY)
    }

    private fun targetSnapX(petW: Int): Int {
        val screenW = resources.displayMetrics.widthPixels
        val margin = dp(4)
        return if (isDockedPeek) {
            val tuckOffset = (petW * 0.44f).toInt()
            if (dockedOnRight) screenW - petW + tuckOffset else -tuckOffset
        } else {
            if (dockedOnRight) screenW - petW - margin else margin
        }
    }

    private fun snapPetToEdge(animate: Boolean) {
        val slot = petRoot ?: return
        val lp = petLp ?: return
        val (petW, petH) = currentPetDimensionsPx()
        val endX = targetSnapX(petW)
        lp.y = clampY(lp.y, petH)

        snapAnimator?.cancel()
        if (!animate) {
            lp.x = endX
            safeUpdateLayout(slot, lp)
            return
        }

        val startX = lp.x
        snapAnimator = ValueAnimator.ofInt(startX, endX).apply {
            duration = 230L
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                lp.x = anim.animatedValue as Int
                safeUpdateLayout(slot, lp)
            }
            start()
        }
    }

    private fun showPopup(text: String, showActions: Boolean, autoHideMs: Long) {
        handler.post {
            val card = popupRoot ?: return@post
            val lp = popupLp ?: return@post
            refreshPopupControls()
            bubbleTextView?.text = text
            actionsPanel?.visibility = if (showActions) View.VISIBLE else View.GONE

            positionPopupParams(card, lp)

            if (!popupAttached) {
                card.alpha = 0f
                card.scaleX = 0.92f
                card.scaleY = 0.92f
                try {
                    windowManager.addView(card, lp)
                    popupAttached = true
                    card.animate()
                        .alpha(1f)
                        .scaleX(1f)
                        .scaleY(1f)
                        .setDuration(150L)
                        .setInterpolator(DecelerateInterpolator())
                        .start()
                } catch (_: Exception) {
                    popupAttached = false
                }
            } else {
                safeUpdateLayout(card, lp)
            }

            handler.removeCallbacks(hidePopupRunnable)
            handler.postDelayed(hidePopupRunnable, autoHideMs)
        }
    }

    private fun repositionPopup() {
        val card = popupRoot ?: return
        val lp = popupLp ?: return
        if (!popupAttached) return
        positionPopupParams(card, lp)
        safeUpdateLayout(card, lp)
    }

    private fun positionPopupParams(card: View, lp: WindowManager.LayoutParams) {
        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels
        val statusH = statusBarHeightPx()
        val navH = navBarHeightPx()

        val popupW = lp.width.takeIf { it > 0 } ?: dp(242)
        card.measure(
            View.MeasureSpec.makeMeasureSpec(popupW, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val popupH = card.measuredHeight.coerceAtLeast(dp(64))

        val pLp = petLp
        val (petW, petH) = currentPetDimensionsPx()
        val petX = pLp?.x ?: (screenW - petW - dp(6))
        val petY = pLp?.y ?: (screenH / 2)

        val edgeMargin = dp(10)
        val rawX = if (dockedOnRight) {
            petX + petW - popupW
        } else {
            petX
        }
        lp.x = rawX.coerceIn(edgeMargin, (screenW - popupW - edgeMargin).coerceAtLeast(edgeMargin))

        val gap = dp(8)
        val aboveY = petY - popupH - gap
        val minTopY = statusH + dp(10)
        val maxBottomY = (screenH - navH - popupH - dp(12)).coerceAtLeast(minTopY)

        lp.y = if (aboveY >= minTopY) {
            aboveY
        } else {
            (petY + petH + gap).coerceIn(minTopY, maxBottomY)
        }
    }

    private fun hidePopup() {
        handler.removeCallbacks(hidePopupRunnable)
        val card = popupRoot ?: return
        if (!popupAttached) return
        try {
            windowManager.removeView(card)
        } catch (_: Exception) {
            // ignore
        }
        popupAttached = false
    }

    private fun safeUpdateLayout(view: View, lp: WindowManager.LayoutParams) {
        try {
            windowManager.updateViewLayout(view, lp)
        } catch (_: Exception) {
            // ignore
        }
    }

    private fun notifyLive2dSide() {
        if (!live2dMode) return
        val side = if (dockedOnRight) "right" else "left"
        handler.post {
            try {
                live2dWebView?.evaluateJavascript("window.setPetSide && window.setPetSide('$side')", null)
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun triggerLive2d(kind: String) {
        if (!live2dMode) return
        handler.post {
            try {
                live2dWebView?.evaluateJavascript(
                    "window.triggerPetReaction && window.triggerPetReaction('$kind')",
                    null
                )
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun pauseLive2d(paused: Boolean) {
        handler.post {
            try {
                if (paused) {
                    live2dWebView?.evaluateJavascript("window.setPetPaused && window.setPetPaused(true)", null)
                    live2dWebView?.onPause()
                } else if (live2dMode) {
                    live2dWebView?.onResume()
                    live2dWebView?.evaluateJavascript("window.setPetPaused && window.setPetPaused(false)", null)
                }
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun pickAmbientQuip(): String {
        val prefs = getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val stage = prefs.getString("bondStage", "shy") ?: "shy"
        val weatherHint = prefs.getString("weatherHint", "") ?: ""
        val lastPush = prefs.getString("lastAiPushText", "") ?: ""

        val pool = when (stage) {
            "close" -> mutableListOf(
                "盯——又在滑別的 App 了對吧？",
                "長按我可以摸頭……才不是故意提醒你的。",
                "忙完了記得點「開啟聊天」回房間找我喔。",
                "偷偷蹲在螢幕旁邊陪你，不會吵你的。"
            )
            "cozy" -> mutableListOf(
                "我在旁邊乖乖待著喔，有空再找我說話～",
                "喝口水休息一下吧，眼睛會酸喔。",
                "點一下小點心我可以先偷吃一口 🍪",
                "如果擋到字了，可以把我拖到螢幕邊邊半藏起來。"
            )
            "warming", "curious" -> mutableListOf(
                "欸，你在看什麼呀？",
                "這裡的螢幕好亮喔……我靠邊邊一點。",
                "長按可以摸摸我喔。",
                "有空的話可以回房間聊兩句。"
            )
            else -> mutableListOf(
                "……我就安靜待在這裡。",
                "……點我一下可以開選單。",
                "……別太累了喔。"
            )
        }

        if (weatherHint.isNotBlank()) {
            if (weatherHint.contains("雨")) {
                pool.add("外面好像在下雨（$weatherHint），出門記得帶傘喔 ☂️")
            } else {
                pool.add("剛剛偷看了一下天氣：$weatherHint")
            }
        }
        if (lastPush.isNotBlank()) pool.add(lastPush)
        return pool.random()
    }

    private fun openMainApp() {
        val i = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        startActivity(i)
    }

    override fun onDestroy() {
        isRunning = false
        snapAnimator?.cancel()
        snapAnimator = null
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Exception) {
            // ignore
        }
        handler.removeCallbacksAndMessages(null)
        hidePopup()
        live2dWebView?.let { wv ->
            try {
                wv.onPause()
                wv.destroy()
            } catch (_: Exception) {
                // ignore
            }
        }
        petRoot?.let {
            try {
                windowManager.removeView(it)
            } catch (_: Exception) {
                // ignore
            }
        }
        live2dWebView = null
        compactAvatar = null
        petRoot = null
        petLp = null
        popupRoot = null
        popupLp = null
        popupTitleView = null
        popupStageView = null
        bubbleTextView = null
        actionsPanel = null
        modeBtn = null
        sizeBtn = null
        alphaBtn = null
        peekBtn = null
        super.onDestroy()
    }
}
