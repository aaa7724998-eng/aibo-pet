package com.aibopet.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale

@CapacitorPlugin(name = "PetUpdater")
class PetUpdaterPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    companion object {
        private const val DEFAULT_META_URL =
            "https://github.com/aaa7724998-eng/aibo-pet/releases/download/latest-apk/latest-version.json"
        private const val DEFAULT_APK_URL =
            "https://github.com/aaa7724998-eng/aibo-pet/releases/download/latest-apk/aibo-pet.apk"
        private val ALLOWED_HOSTS = setOf(
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "raw.githubusercontent.com",
        )
    }

    private fun validateTrustedUpdateUrl(urlStr: String) {
        val parsed = URL(urlStr)
        if (!parsed.protocol.equals("https", ignoreCase = true)) {
            throw Exception("僅允許透過 HTTPS 下載官方更新")
        }
        val host = parsed.host.lowercase(Locale.US)
        if (host !in ALLOWED_HOSTS) {
            throw Exception("拒絕不受信任的更新網域：$host")
        }
    }

    private fun readInstalledVersion(): Pair<Long, String> {
        val pm = context.packageManager
        val info = pm.getPackageInfo(context.packageName, 0)
        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
        val name = info.versionName ?: "1.0.0"
        return Pair(code, name)
    }

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        val (code, name) = readInstalledVersion()
        call.resolve(
            JSObject()
                .put("versionCode", code)
                .put("versionName", name)
        )
    }

    @PluginMethod
    fun checkForUpdate(call: PluginCall) {
        val metaUrl = call.getString("metaUrl") ?: DEFAULT_META_URL
        scope.launch {
            try {
                validateTrustedUpdateUrl(metaUrl)
                val (curCode, curName) = readInstalledVersion()
                val text = httpGetTextFollowingRedirects("$metaUrl?t=${System.currentTimeMillis()}")
                val json = JSONObject(text)
                val latestCode = json.optLong("versionCode", curCode)
                val latestName = json.optString("versionName", curName)
                val apkUrl = json.optString("apkUrl", DEFAULT_APK_URL).ifBlank { DEFAULT_APK_URL }
                val sha256 = json.optString("sha256", "").trim().lowercase(Locale.US)
                val notes = json.optString("notes", "")
                val publishedAt = json.optString("publishedAt", "")

                validateTrustedUpdateUrl(apkUrl)

                call.resolve(
                    JSObject()
                        .put("hasUpdate", latestCode > curCode)
                        .put("currentVersionCode", curCode)
                        .put("currentVersionName", curName)
                        .put("latestVersionCode", latestCode)
                        .put("latestVersionName", latestName)
                        .put("apkUrl", apkUrl)
                        .put("sha256", sha256)
                        .put("notes", notes)
                        .put("publishedAt", publishedAt)
                )
            } catch (e: Exception) {
                call.reject("檢查更新失敗：${e.message}")
            }
        }
    }

    @PluginMethod
    fun downloadAndInstall(call: PluginCall) {
        val apkUrl = call.getString("apkUrl")?.takeIf { it.isNotBlank() } ?: DEFAULT_APK_URL
        val expectedSha256 = call.getString("expectedSha256")?.trim()?.lowercase(Locale.US) ?: ""

        try {
            validateTrustedUpdateUrl(apkUrl)
        } catch (e: Exception) {
            call.reject("下載更新失敗：${e.message}")
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                call.resolve(JSObject().put("needsInstallPermission", true).put("started", false))
            } catch (e: Exception) {
                call.reject("無法開啟安裝權限設定：${e.message}")
            }
            return
        }

        scope.launch {
            try {
                val outFile = File(context.cacheDir, "aibo-pet-update.apk")
                if (outFile.exists()) outFile.delete()

                val conn = openFollowingRedirects(apkUrl)
                val totalBytes = conn.contentLengthLong
                var downloaded = 0L
                var lastPct = -1
                val digest = MessageDigest.getInstance("SHA-256")

                try {
                    BufferedInputStream(conn.inputStream).use { input ->
                        FileOutputStream(outFile).use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read == -1) break
                                output.write(buf, 0, read)
                                digest.update(buf, 0, read)
                                downloaded += read
                                val pct = if (totalBytes > 0) {
                                    ((downloaded * 100) / totalBytes).toInt().coerceIn(0, 100)
                                } else {
                                    -1
                                }
                                if (pct != lastPct) {
                                    lastPct = pct
                                    val ev = JSObject()
                                        .put("percent", pct)
                                        .put("downloadedMb", String.format(Locale.US, "%.1f", downloaded / 1048576.0))
                                        .put(
                                            "totalMb",
                                            if (totalBytes > 0) String.format(Locale.US, "%.1f", totalBytes / 1048576.0) else ""
                                        )
                                    notifyListeners("downloadProgress", ev)
                                }
                            }
                        }
                    }
                } finally {
                    conn.disconnect()
                }

                if (expectedSha256.isNotEmpty()) {
                    val actualSha256 = digest.digest().joinToString("") { b ->
                        String.format(Locale.US, "%02x", b)
                    }
                    if (!actualSha256.equals(expectedSha256, ignoreCase = true)) {
                        outFile.delete()
                        throw Exception("APK 完整性校驗失敗（SHA-256 不符），已取消安裝")
                    }
                }

                val apkUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    outFile
                )

                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(installIntent)
                call.resolve(JSObject().put("needsInstallPermission", false).put("started", true))
            } catch (e: Exception) {
                call.reject("下載更新失敗：${e.message}")
            }
        }
    }

    private fun openFollowingRedirects(urlStr: String, maxRedirects: Int = 6): HttpURLConnection {
        var currentUrl = urlStr
        repeat(maxRedirects) {
            validateTrustedUpdateUrl(currentUrl)
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15000
                readTimeout = 30000
                setRequestProperty("User-Agent", "AiboPet-Updater/1.0")
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw Exception("重新導向網址為空")
                currentUrl = URL(URL(currentUrl), loc).toString()
            } else if (code in 200..299) {
                return conn
            } else {
                conn.disconnect()
                throw Exception("HTTP $code")
            }
        }
        throw Exception("重新導向次數過多")
    }

    private fun httpGetTextFollowingRedirects(urlStr: String): String {
        val conn = openFollowingRedirects(urlStr)
        return try {
            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }
}
