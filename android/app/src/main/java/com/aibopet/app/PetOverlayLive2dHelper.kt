package com.aibopet.app

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.view.View
import android.view.ViewOutlineProvider
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.webkit.WebViewAssetLoader

object PetOverlayLive2dHelper {

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    fun createLive2dWebView(
        context: Context,
        onPageFinished: () -> Unit,
    ): WebView {
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
            .build()

        return WebView(context).apply {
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
                    request: WebResourceRequest,
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    onPageFinished()
                }
            }

            loadUrl("https://appassets.androidplatform.net/assets/public/overlay-pet.html")
        }
    }

    fun createCompactAvatar(context: Context): ImageView {
        val pad = PetOverlayWindowHelper.dp(context, 3)
        return ImageView(context).apply {
            setImageResource(R.mipmap.ic_launcher_round)
            scaleType = ImageView.ScaleType.CENTER_CROP
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
            setPadding(pad, pad, pad, pad)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#FAF6F0"))
                setStroke(PetOverlayWindowHelper.dp(context, 3), Color.parseColor("#D97862"))
            }
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setOval(0, 0, view.width, view.height)
                }
            }
            clipToOutline = true
            elevation = PetOverlayWindowHelper.dp(context, 8).toFloat()
        }
    }

    fun notifySide(handler: Handler, webView: WebView?, dockedOnRight: Boolean) {
        val side = if (dockedOnRight) "right" else "left"
        handler.post {
            try {
                webView?.evaluateJavascript("window.setPetSide && window.setPetSide('$side')", null)
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    fun triggerReaction(handler: Handler, webView: WebView?, kind: String) {
        handler.post {
            try {
                webView?.evaluateJavascript(
                    "window.triggerPetReaction && window.triggerPetReaction('$kind')",
                    null,
                )
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    fun setPaused(handler: Handler, webView: WebView?, live2dMode: Boolean, paused: Boolean) {
        handler.post {
            try {
                if (paused) {
                    webView?.evaluateJavascript("window.setPetPaused && window.setPetPaused(true)", null)
                    webView?.onPause()
                } else if (live2dMode) {
                    webView?.onResume()
                    webView?.evaluateJavascript("window.setPetPaused && window.setPetPaused(false)", null)
                }
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    fun destroyWebView(webView: WebView?) {
        webView?.let { wv ->
            try {
                wv.onPause()
                wv.destroy()
            } catch (_: Exception) {
                // ignore
            }
        }
    }
}
