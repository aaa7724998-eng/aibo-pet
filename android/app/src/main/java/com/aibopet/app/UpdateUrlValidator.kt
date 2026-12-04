package com.aibopet.app

import java.net.URL
import java.util.Locale

/**
 * Pure JVM validator for official in-app APK updater URLs and SHA-256 digests.
 * Enforces HTTPS, host allowlist, repository path pinning on GitHub, and fail-closed SHA-256 format.
 */
object UpdateUrlValidator {
    const val REPO_PATH_PREFIX = "/aaa7724998-eng/aibo-pet/"

    private val ALLOWED_HOSTS = setOf(
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "raw.githubusercontent.com",
    )

    private val SHA256_HEX_REGEX = Regex("^[0-9a-f]{64}$")

    fun validateTrustedUpdateUrl(urlStr: String) {
        val parsed = URL(urlStr)
        if (!parsed.protocol.equals("https", ignoreCase = true)) {
            throw IllegalArgumentException("僅允許透過 HTTPS 下載官方更新")
        }
        val host = parsed.host.lowercase(Locale.US)
        if (host !in ALLOWED_HOSTS) {
            throw IllegalArgumentException("拒絕不受信任的更新網域：$host")
        }
        if ((host == "github.com" || host == "raw.githubusercontent.com") &&
            !parsed.path.startsWith(REPO_PATH_PREFIX)
        ) {
            throw IllegalArgumentException("拒絕非官方專案路徑的更新來源：${parsed.path}")
        }
    }

    fun requireValidSha256(raw: String?): String {
        val normalized = (raw ?: "").trim().lowercase(Locale.US)
        if (!SHA256_HEX_REGEX.matches(normalized)) {
            throw IllegalArgumentException("缺少或無效的 APK SHA-256 校驗碼，已基於安全原則拒絕安裝")
        }
        return normalized
    }
}
