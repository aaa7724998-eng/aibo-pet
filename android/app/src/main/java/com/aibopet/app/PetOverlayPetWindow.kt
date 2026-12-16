package com.aibopet.app

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Handler
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import kotlin.math.abs

class PetOverlayPetWindow(
    private val context: Context,
    private val windowManager: WindowManager,
    private val handler: Handler,
    private val callbacks: Callbacks,
) {
    interface Callbacks {
        fun onStartDrag()
        fun onTap()
        fun onLongPress()
        fun onDockUpdated(dockedOnRight: Boolean, isDockedPeek: Boolean)
        fun onAttachFailed()
    }

    private var petRoot: FrameLayout? = null
    private var live2dWebView: WebView? = null
    private var compactAvatar: ImageView? = null
    private var petLp: WindowManager.LayoutParams? = null
    private var snapAnimator: ValueAnimator? = null

    private var currentLive2dMode: Boolean = true
    private var currentSizePreset: String = "medium"
    private var currentAlphaPercent: Int = 100

    val currentX: Int?
        get() = petLp?.x

    val currentY: Int?
        get() = petLp?.y

    @SuppressLint("ClickableViewAccessibility")
    fun attach(
        live2dMode: Boolean,
        sizePreset: String,
        alphaPercent: Int,
        dockedOnRight: Boolean,
        isDockedPeek: Boolean,
    ) {
        currentLive2dMode = live2dMode
        currentSizePreset = sizePreset
        currentAlphaPercent = alphaPercent

        val (petW, petH) = PetOverlayWindowHelper.petDimensionsPx(context, live2dMode, sizePreset)
        val slot = FrameLayout(context).apply {
            clipChildren = false
            clipToPadding = false
        }

        val webView = PetOverlayLive2dHelper.createLive2dWebView(context) {
            notifySide(currentLive2dMode, dockedOnRight)
        }.apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
        }
        val avatar = PetOverlayLive2dHelper.createCompactAvatar(context)
        val touchLayer = View(context).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(Color.TRANSPARENT)
        }

        slot.addView(webView)
        slot.addView(avatar)
        slot.addView(touchLayer)

        val screenW = context.resources.displayMetrics.widthPixels
        val screenH = context.resources.displayMetrics.heightPixels
        val lp = WindowManager.LayoutParams(
            petW,
            petH,
            PetOverlayWindowHelper.overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = screenW - petW - PetOverlayWindowHelper.dp(context, 6)
            y = PetOverlayWindowHelper.clampY(context, (screenH * 0.44f).toInt(), petH)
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
            callbacks.onLongPress()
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
                    if ((abs(dx) > 12 || abs(dy) > 12) && !moved) {
                        moved = true
                        handler.removeCallbacks(longPressRunnable)
                        callbacks.onStartDrag()
                    }
                    val (_, curH) = PetOverlayWindowHelper.petDimensionsPx(
                        context,
                        currentLive2dMode,
                        currentSizePreset,
                    )
                    lp.x = initialX + dx
                    lp.y = PetOverlayWindowHelper.clampY(context, initialY + dy, curH)
                    safeUpdateLayout(slot, lp)
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    handler.removeCallbacks(longPressRunnable)
                    slot.animate().scaleX(1f).scaleY(1f).setDuration(140).start()
                    slot.alpha = currentAlphaPercent / 100f

                    if (!moved && !longPressed && event.action == MotionEvent.ACTION_UP) {
                        v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                        callbacks.onTap()
                    } else if (moved) {
                        val curScreenW = context.resources.displayMetrics.widthPixels
                        val (curW, _) = PetOverlayWindowHelper.petDimensionsPx(
                            context,
                            currentLive2dMode,
                            currentSizePreset,
                        )
                        val nextRight = (lp.x + curW / 2) >= curScreenW / 2
                        val nextPeek = lp.x < -curW * 0.25f || lp.x > curScreenW - curW * 0.75f
                        callbacks.onDockUpdated(nextRight, nextPeek)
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
        applyVisualState(
            live2dMode = live2dMode,
            sizePreset = sizePreset,
            alphaPercent = alphaPercent,
            dockedOnRight = dockedOnRight,
            isDockedPeek = isDockedPeek,
            reposition = false,
        )

        try {
            windowManager.addView(slot, lp)
        } catch (_: Exception) {
            callbacks.onAttachFailed()
        }
    }

    fun applyVisualState(
        live2dMode: Boolean,
        sizePreset: String,
        alphaPercent: Int,
        dockedOnRight: Boolean,
        isDockedPeek: Boolean,
        reposition: Boolean,
    ) {
        currentLive2dMode = live2dMode
        currentSizePreset = sizePreset
        currentAlphaPercent = alphaPercent

        val slot = petRoot ?: return
        val lp = petLp ?: return
        val (petW, petH) = PetOverlayWindowHelper.petDimensionsPx(context, live2dMode, sizePreset)

        lp.width = petW
        lp.height = petH
        slot.alpha = alphaPercent / 100f

        if (live2dMode) {
            live2dWebView?.visibility = View.VISIBLE
            compactAvatar?.visibility = View.GONE
            setPaused(live2dMode, false)
        } else {
            live2dWebView?.visibility = View.GONE
            compactAvatar?.visibility = View.VISIBLE
            setPaused(live2dMode, true)
        }

        if (reposition) {
            lp.y = PetOverlayWindowHelper.clampY(context, lp.y, petH)
            lp.x = PetOverlayWindowHelper.targetSnapX(context, petW, dockedOnRight, isDockedPeek)
            safeUpdateLayout(slot, lp)
        }
    }

    fun setAlphaPercent(alphaPercent: Int) {
        currentAlphaPercent = alphaPercent
        petRoot?.alpha = alphaPercent / 100f
    }

    fun snapToEdge(
        live2dMode: Boolean,
        sizePreset: String,
        dockedOnRight: Boolean,
        isDockedPeek: Boolean,
        animate: Boolean,
    ) {
        val slot = petRoot ?: return
        val lp = petLp ?: return
        val (petW, petH) = PetOverlayWindowHelper.petDimensionsPx(context, live2dMode, sizePreset)
        val endX = PetOverlayWindowHelper.targetSnapX(context, petW, dockedOnRight, isDockedPeek)
        lp.y = PetOverlayWindowHelper.clampY(context, lp.y, petH)

        snapAnimator?.cancel()
        if (!animate) {
            lp.x = endX
            safeUpdateLayout(slot, lp)
            return
        }

        snapAnimator = ValueAnimator.ofInt(lp.x, endX).apply {
            duration = 230L
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                lp.x = anim.animatedValue as Int
                safeUpdateLayout(slot, lp)
            }
            start()
        }
    }

    fun notifySide(live2dMode: Boolean, dockedOnRight: Boolean) {
        if (!live2dMode) return
        PetOverlayLive2dHelper.notifySide(handler, live2dWebView, dockedOnRight)
    }

    fun triggerReaction(live2dMode: Boolean, kind: String) {
        if (!live2dMode) return
        PetOverlayLive2dHelper.triggerReaction(handler, live2dWebView, kind)
    }

    fun setPaused(live2dMode: Boolean, paused: Boolean) {
        PetOverlayLive2dHelper.setPaused(handler, live2dWebView, live2dMode, paused)
    }

    fun destroy() {
        snapAnimator?.cancel()
        snapAnimator = null
        PetOverlayLive2dHelper.destroyWebView(live2dWebView)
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
    }

    private fun safeUpdateLayout(view: View, lp: WindowManager.LayoutParams) {
        try {
            windowManager.updateViewLayout(view, lp)
        } catch (_: Exception) {
            // ignore
        }
    }
}
