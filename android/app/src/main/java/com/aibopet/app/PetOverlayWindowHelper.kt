package com.aibopet.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.TypedValue
import android.view.View
import android.view.WindowManager
import androidx.core.app.NotificationCompat

object PetOverlayWindowHelper {

    fun dp(context: Context, value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()
    }

    fun statusBarHeightPx(context: Context): Int {
        val resId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
        return if (resId > 0) context.resources.getDimensionPixelSize(resId) else dp(context, 32)
    }

    fun navBarHeightPx(context: Context): Int {
        val resId = context.resources.getIdentifier("navigation_bar_height", "dimen", "android")
        return if (resId > 0) context.resources.getDimensionPixelSize(resId) else dp(context, 36)
    }

    fun overlayWindowType(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
    }

    fun petDimensionsPx(
        context: Context,
        live2dMode: Boolean,
        sizePreset: String,
    ): Pair<Int, Int> {
        if (!live2dMode) {
            val orb = dp(context, 58)
            return orb to orb
        }
        return when (sizePreset) {
            "small" -> dp(context, 92) to dp(context, 112)
            "large" -> dp(context, 148) to dp(context, 180)
            else -> dp(context, 120) to dp(context, 146)
        }
    }

    fun computeClampedY(
        rawY: Int,
        screenH: Int,
        statusH: Int,
        navH: Int,
        petH: Int,
        topPad: Int,
        bottomPad: Int,
    ): Int {
        val minY = statusH + topPad
        val maxY = (screenH - navH - petH - bottomPad).coerceAtLeast(minY)
        return rawY.coerceIn(minY, maxY)
    }

    fun computeSnapX(
        screenW: Int,
        petW: Int,
        margin: Int,
        dockedOnRight: Boolean,
        isDockedPeek: Boolean,
    ): Int {
        return if (isDockedPeek) {
            val tuckOffset = (petW * 0.44f).toInt()
            if (dockedOnRight) screenW - petW + tuckOffset else -tuckOffset
        } else {
            if (dockedOnRight) screenW - petW - margin else margin
        }
    }

    fun clampY(context: Context, rawY: Int, petH: Int): Int {
        val screenH = context.resources.displayMetrics.heightPixels
        return computeClampedY(
            rawY = rawY,
            screenH = screenH,
            statusH = statusBarHeightPx(context),
            navH = navBarHeightPx(context),
            petH = petH,
            topPad = dp(context, 8),
            bottomPad = dp(context, 12),
        )
    }

    fun targetSnapX(
        context: Context,
        petW: Int,
        dockedOnRight: Boolean,
        isDockedPeek: Boolean,
    ): Int {
        val screenW = context.resources.displayMetrics.widthPixels
        return computeSnapX(
            screenW = screenW,
            petW = petW,
            margin = dp(context, 4),
            dockedOnRight = dockedOnRight,
            isDockedPeek = isDockedPeek,
        )
    }

    fun positionPopupParams(
        context: Context,
        card: View,
        lp: WindowManager.LayoutParams,
        petX: Int?,
        petY: Int?,
        petW: Int,
        petH: Int,
        dockedOnRight: Boolean,
    ) {
        val screenW = context.resources.displayMetrics.widthPixels
        val screenH = context.resources.displayMetrics.heightPixels
        val statusH = statusBarHeightPx(context)
        val navH = navBarHeightPx(context)

        val popupW = lp.width.takeIf { it > 0 } ?: dp(context, 242)
        card.measure(
            View.MeasureSpec.makeMeasureSpec(popupW, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        val popupH = card.measuredHeight.coerceAtLeast(dp(context, 64))

        val resolvedPetX = petX ?: (screenW - petW - dp(context, 6))
        val resolvedPetY = petY ?: (screenH / 2)

        val edgeMargin = dp(context, 10)
        val rawX = if (dockedOnRight) resolvedPetX + petW - popupW else resolvedPetX
        lp.x = rawX.coerceIn(edgeMargin, (screenW - popupW - edgeMargin).coerceAtLeast(edgeMargin))

        val gap = dp(context, 8)
        val aboveY = resolvedPetY - popupH - gap
        val minTopY = statusH + dp(context, 10)
        val maxBottomY = (screenH - navH - popupH - dp(context, 12)).coerceAtLeast(minTopY)

        lp.y = if (aboveY >= minTopY) {
            aboveY
        } else {
            (resolvedPetY + petH + gap).coerceIn(minTopY, maxBottomY)
        }
    }

    fun buildForegroundNotification(context: Context, channelId: String): Notification {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                channelId,
                "Aibo 桌面小寵物",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "維持 Aibo 桌面懸浮陪伴常駐"
            }
            nm.createNotificationChannel(ch)
        }

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPi = PendingIntent.getActivity(
            context,
            891,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val stopIntent = Intent(context, PetOverlayService::class.java).apply {
            action = PetOverlayService.ACTION_STOP
        }
        val stopPi = PendingIntent.getService(
            context,
            892,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("🐾 Aibo 正在桌面上陪你")
            .setContentText("點一下回到聊天室，或點收起暫時隱藏")
            .setOngoing(true)
            .setContentIntent(openPi)
            .addAction(0, "收起小寵物", stopPi)
            .build()
    }
}
