package com.aibopet.app

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/**
 * Encapsulates native Android TextToSpeech initialization, queueing, speech playback, and cleanup.
 */
class PetTtsHelper(
    private val context: Context,
    private val onSpeakingStateChanged: (Boolean) -> Unit,
) {
    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false
    private var pendingSpeech: Triple<String, Float, Float>? = null

    private fun ensureInitialized() {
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
                            onSpeakingStateChanged(true)
                        }

                        override fun onDone(utteranceId: String?) {
                            onSpeakingStateChanged(false)
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            onSpeakingStateChanged(false)
                        }

                        override fun onError(utteranceId: String?, errorCode: Int) {
                            onSpeakingStateChanged(false)
                        }
                    })
                    ttsReady = true
                    val queued = pendingSpeech
                    pendingSpeech = null
                    if (queued != null) {
                        performSpeak(instance, queued.first, queued.second, queued.third)
                    }
                } else {
                    ttsReady = false
                    pendingSpeech = null
                    onSpeakingStateChanged(false)
                }
            }
            tts = engine
        } catch (_: Exception) {
            ttsReady = false
            pendingSpeech = null
        }
    }

    private fun performSpeak(engine: TextToSpeech, text: String, rate: Float, pitch: Float) {
        try {
            engine.setSpeechRate(rate.coerceIn(0.75f, 1.5f))
            engine.setPitch(pitch.coerceIn(0.75f, 1.5f))
            val utteranceId = "aibo_pet_tts_${System.currentTimeMillis()}"
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        } catch (_: Exception) {
            onSpeakingStateChanged(false)
        }
    }

    fun speak(text: String, rate: Float, pitch: Float): Boolean {
        val clean = text.trim()
        if (clean.isEmpty()) return false
        if (!ttsReady) {
            pendingSpeech = Triple(clean, rate, pitch)
        }
        ensureInitialized()
        val instance = tts
        if (instance == null) {
            pendingSpeech = null
            return false
        }
        if (ttsReady) {
            pendingSpeech = null
            performSpeak(instance, clean, rate, pitch)
        }
        return true
    }

    fun stop() {
        pendingSpeech = null
        try {
            tts?.stop()
        } catch (_: Exception) {
            // ignore
        }
        onSpeakingStateChanged(false)
    }

    fun shutdown() {
        pendingSpeech = null
        ttsReady = false
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Exception) {
            // ignore
        }
        tts = null
    }
}
