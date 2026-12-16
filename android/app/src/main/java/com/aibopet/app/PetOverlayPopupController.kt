package com.aibopet.app

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.LinearLayout
import android.widget.TextView

class PetOverlayPopupController(
    private val context: Context,
    private val windowManager: WindowManager,
    private val handler: Handler,
    private val callbacks: Callbacks,
) {
    interface Callbacks {
        fun onOpenChat()
        fun onGiveSnack()
        fun onToggleMode()
        fun onCycleSize()
        fun onToggleAlpha()
        fun onTogglePeek()
        fun onStopOverlay()
        fun onRefreshRequested()
        fun onPositionPopup(card: View, lp: WindowManager.LayoutParams)
    }

    var isAttached: Boolean = false
        private set

    private var popupRoot: LinearLayout? = null
    private var popupLp: WindowManager.LayoutParams? = null
    private var popupTitleView: TextView? = null
    private var popupStageView: TextView? = null
    private var bubbleTextView: TextView? = null
    private var actionsPanel: LinearLayout? = null
    private var modeBtn: TextView? = null
    private var sizeBtn: TextView? = null
    private var alphaBtn: TextView? = null
    private var peekBtn: TextView? = null

    private val hidePopupRunnable = Runnable { hide() }

    private fun dp(value: Int): Int = PetOverlayWindowHelper.dp(context, value)

    @SuppressLint("ClickableViewAccessibility")
    fun build() {
        val cardW = dp(242)

        val card = LinearLayout(context).apply {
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
                    hide()
                    true
                } else {
                    false
                }
            }
        }

        val headerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                bottomMargin = dp(6)
            }
        }

        val titleChip = TextView(context).apply {
            text = "🐾 Aibo"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#3D322B"))
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val stageBadge = TextView(context).apply {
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
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                marginEnd = dp(6)
            }
        }

        val dismissBtn = TextView(context).apply {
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
            setOnClickListener { hide() }
        }

        headerRow.addView(titleChip)
        headerRow.addView(stageBadge)
        headerRow.addView(dismissBtn)

        val speechView = TextView(context).apply {
            setTextColor(Color.parseColor("#3D322B"))
            textSize = 13f
            setLineSpacing(dp(3).toFloat(), 1f)
            maxLines = 4
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        val panel = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(9)
            }
            visibility = View.GONE
        }

        val divider = View(context).apply {
            setBackgroundColor(Color.parseColor("#F0E4DA"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(1),
            ).apply {
                bottomMargin = dp(8)
            }
        }
        panel.addView(divider)

        val row1 = makeGridRow(bottomGapDp = 6)
        row1.addView(
            makeButton("💬 開啟聊天", "#D97862", "#FFFFFF", textSp = 12f, padDp = 8, radiusDp = 14, marginEndDp = 6) {
                hide()
                callbacks.onOpenChat()
            },
        )
        row1.addView(
            makeButton("🍪 給小點心", "#E9A978", "#FFFFFF", textSp = 12f, padDp = 8, radiusDp = 14) {
                callbacks.onGiveSnack()
            },
        )
        panel.addView(row1)

        val row2 = makeGridRow(bottomGapDp = 6)
        val toggleModeBtn = makeButton("🫧 省電圓球", "#8C7568", "#FFFFFF", textSp = 12f, padDp = 8, radiusDp = 14, marginEndDp = 6) {
            callbacks.onToggleMode()
        }
        val cycleSizeBtn = makeButton("📏 大小 M", "#B68D78", "#FFFFFF", textSp = 12f, padDp = 8, radiusDp = 14) {
            callbacks.onCycleSize()
        }
        modeBtn = toggleModeBtn
        sizeBtn = cycleSizeBtn
        row2.addView(toggleModeBtn)
        row2.addView(cycleSizeBtn)
        panel.addView(row2)

        val row3 = makeGridRow(bottomGapDp = 0)
        val toggleAlphaBtn = makeButton("👁️ 微透", "#F6EFE9", "#6E5A4F", textSp = 11f, padDp = 6, radiusDp = 11, marginEndDp = 5) {
            callbacks.onToggleAlpha()
        }
        val togglePeekBtn = makeButton("📌 貼邊", "#F6EFE9", "#6E5A4F", textSp = 11f, padDp = 6, radiusDp = 11, marginEndDp = 5) {
            callbacks.onTogglePeek()
        }
        val stopPetBtn = makeButton("✖ 收起", "#FDE8E4", "#C24A38", textSp = 11f, padDp = 6, radiusDp = 11) {
            callbacks.onStopOverlay()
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
            PetOverlayWindowHelper.overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
        }

        popupRoot = card
        popupLp = lp
        popupTitleView = titleChip
        popupStageView = stageBadge
        bubbleTextView = speechView
        actionsPanel = panel
        callbacks.onRefreshRequested()
    }

    fun refreshControls(
        petName: String,
        bondLevel: Int,
        live2dMode: Boolean,
        sizePreset: String,
        alphaPercent: Int,
        isDockedPeek: Boolean,
    ) {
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

    fun show(text: String, showActions: Boolean, autoHideMs: Long) {
        handler.post {
            val card = popupRoot ?: return@post
            val lp = popupLp ?: return@post
            callbacks.onRefreshRequested()
            bubbleTextView?.text = text
            actionsPanel?.visibility = if (showActions) View.VISIBLE else View.GONE

            callbacks.onPositionPopup(card, lp)

            if (!isAttached) {
                card.alpha = 0f
                card.scaleX = 0.92f
                card.scaleY = 0.92f
                try {
                    windowManager.addView(card, lp)
                    isAttached = true
                    card.animate()
                        .alpha(1f)
                        .scaleX(1f)
                        .scaleY(1f)
                        .setDuration(150L)
                        .setInterpolator(DecelerateInterpolator())
                        .start()
                } catch (_: Exception) {
                    isAttached = false
                }
            } else {
                safeUpdateLayout(card, lp)
            }

            handler.removeCallbacks(hidePopupRunnable)
            handler.postDelayed(hidePopupRunnable, autoHideMs)
        }
    }

    fun reposition() {
        val card = popupRoot ?: return
        val lp = popupLp ?: return
        if (!isAttached) return
        callbacks.onPositionPopup(card, lp)
        safeUpdateLayout(card, lp)
    }

    fun hide() {
        handler.removeCallbacks(hidePopupRunnable)
        val card = popupRoot ?: return
        if (!isAttached) return
        try {
            windowManager.removeView(card)
        } catch (_: Exception) {
            // ignore
        }
        isAttached = false
    }

    fun destroy() {
        hide()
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
    }

    private fun makeGridRow(bottomGapDp: Int): LinearLayout {
        return LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                bottomMargin = dp(bottomGapDp)
            }
        }
    }

    private fun makeButton(
        label: String,
        bgHex: String,
        textHex: String,
        textSp: Float,
        padDp: Int,
        radiusDp: Int,
        marginEndDp: Int = 0,
        onClick: () -> Unit,
    ): TextView {
        return TextView(context).apply {
            text = label
            textSize = textSp
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(textHex))
            gravity = Gravity.CENTER
            maxLines = 1
            val p = dp(padDp)
            setPadding(p, p, p, p)
            background = GradientDrawable().apply {
                setColor(Color.parseColor(bgHex))
                cornerRadius = dp(radiusDp).toFloat()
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

    private fun safeUpdateLayout(view: View, lp: WindowManager.LayoutParams) {
        try {
            windowManager.updateViewLayout(view, lp)
        } catch (_: Exception) {
            // ignore
        }
    }
}
