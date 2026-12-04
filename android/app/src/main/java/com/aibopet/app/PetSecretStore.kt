package com.aibopet.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encrypts sensitive user API keys using AndroidKeyStore AES-256-GCM before persisting them into
 * SharedPreferences. Automatically migrates any legacy plaintext `apiKey` entry and removes it.
 */
object PetSecretStore {
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "aibo_pet_api_key_aes_gcm_v1"
    private const val PREF_KEY_ENC = "apiKeyEncV1"
    private const val PREF_KEY_LEGACY_PLAIN = "apiKey"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val GCM_TAG_BITS = 128

    fun saveApiKey(context: Context, apiKey: String) {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val trimmed = apiKey.trim()
        if (trimmed.isEmpty()) {
            prefs.edit()
                .remove(PREF_KEY_ENC)
                .remove(PREF_KEY_LEGACY_PLAIN)
                .apply()
            return
        }

        val encrypted = encrypt(trimmed)
        if (encrypted != null) {
            prefs.edit()
                .putString(PREF_KEY_ENC, encrypted)
                .remove(PREF_KEY_LEGACY_PLAIN)
                .apply()
        } else {
            // Fallback only if Keystore is unavailable on an unusual OEM ROM
            prefs.edit()
                .putString(PREF_KEY_LEGACY_PLAIN, trimmed)
                .remove(PREF_KEY_ENC)
                .apply()
        }
    }

    fun loadApiKey(context: Context): String {
        val prefs = context.getSharedPreferences(PetBackgroundWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val enc = prefs.getString(PREF_KEY_ENC, null)
        if (!enc.isNullOrBlank()) {
            val decrypted = decrypt(enc)
            if (!decrypted.isNullOrBlank()) return decrypted.trim()
        }

        // Seamless one-time migration from legacy plaintext entry
        val legacy = prefs.getString(PREF_KEY_LEGACY_PLAIN, "")?.trim() ?: ""
        if (legacy.isNotEmpty()) {
            val migrated = encrypt(legacy)
            if (migrated != null) {
                prefs.edit()
                    .putString(PREF_KEY_ENC, migrated)
                    .remove(PREF_KEY_LEGACY_PLAIN)
                    .apply()
            }
        }
        return legacy
    }

    private fun getOrCreateKey(): SecretKey? {
        return try {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
            if (existing != null) return existing

            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()

            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
            gen.init(spec)
            gen.generateKey()
        } catch (_: Exception) {
            null
        }
    }

    private fun encrypt(plaintext: String): String? {
        return try {
            val key = getOrCreateKey() ?: return null
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val iv = cipher.iv
            val ciphertext = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
            val ivB64 = Base64.encodeToString(iv, Base64.NO_WRAP)
            val ctB64 = Base64.encodeToString(ciphertext, Base64.NO_WRAP)
            "$ivB64:$ctB64"
        } catch (_: Exception) {
            null
        }
    }

    private fun decrypt(payload: String): String? {
        return try {
            val parts = payload.split(':')
            if (parts.size != 2) return null
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
            val key = getOrCreateKey() ?: return null
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }
}
